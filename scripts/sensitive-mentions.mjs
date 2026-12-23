// 把一个文件里的名单词提及拆成「代码标识、字符串、自由文字」三类，供 check-sensitive-terms.mjs
// 判断新增行是正常重构还是新写的一句话。纯 Node、不依赖 TypeScript：CI 的 docs 分组不装依赖。
//
// 拿不准的一律归到自由文字或字符串：这两类放行条件更严，误判只会多报，不会漏报。

import path from 'node:path';

const HASH_COMMENT = new Set(['.py', '.sh']);
const SLASH_COMMENT = new Set(['.rs', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.kt', '.kts', '.java', '.css']);

export const isCodeFile = (file) => {
  const extension = path.extname(file);
  return SLASH_COMMENT.has(extension) || HASH_COMMENT.has(extension) || extension === '.sql';
};

const words = (text) => new Set(text.split(' '));

/** 隔空格挨着标识符也仍是代码的单词；挨着其他单词就当成一句话。 */
const CODE_BEFORE = words('const let var val fn fun function def class struct enum type interface trait impl mod use pub import export return '
  + 'void delete await async static mut ref move match if else elif case in as is new typeof instanceof while when throw yield dyn unsafe extern '
  + 'object data private public protected internal override suspend readonly get set extends implements');
const CODE_AFTER = words('from as in is if else and or instanceof extends implements where');
const SQL_BEFORE = words('select from where join on and or not table column constraint function into update add references by with as in set index policy trigger view exists');
const SQL_AFTER = words('from as in is and or not where asc desc using then on text jsonb boolean integer bigint');

/** 逐行切成 `{ line, kind: 'code' | 'string' | 'comment', text }`；跨行的字符串与注释每行一段。 */
export function splitSource(source, file) {
  const extension = path.extname(file);
  const lineComment = HASH_COMMENT.has(extension) ? '#' : extension === '.sql' ? '--' : extension === '.css' ? null : '//';
  const segments = [];
  let line = 1;
  let kind = 'code';
  let close = '';
  let start = 0;
  let index = 0;
  const flush = (end) => {
    if (end > start) segments.push({ line, kind, text: source.slice(start, end) });
    start = end;
  };
  const enter = (nextKind, opener, closer) => {
    flush(index);
    index += opener.length;
    start = index;
    kind = nextKind;
    close = closer;
  };
  while (index < source.length) {
    const char = source[index];
    if (char === '\n') {
      flush(index);
      index += 1;
      start = index;
      line += 1;
      const spansLines = close === '*/' || close === '`' || close.length > 1 || (close === '"' && extension === '.rs')
        || (close === "'" && extension === '.sql');
      if (kind !== 'code' && !spansLines) { kind = 'code'; close = ''; }
      continue;
    }
    if (kind !== 'code') {
      if (kind === 'string' && char === '\\' && extension !== '.sql' && !close.endsWith('#')) {
        index += source[index + 1] === '\n' ? 1 : 2;
      } else if (close && source.startsWith(close, index)) {
        flush(index);
        index += close.length;
        start = index;
        kind = 'code';
        close = '';
      } else index += 1;
      continue;
    }
    if (lineComment && source.startsWith(lineComment, index)) { enter('comment', lineComment, ''); continue; }
    if (!HASH_COMMENT.has(extension) && source.startsWith('/*', index)) { enter('comment', '/*', '*/'); continue; }
    const raw = extension === '.rs' && char === 'r' && /^r(#*)"/u.exec(source.slice(index, index + 8));
    if (raw && !/\w/u.test(source[index - 1] ?? '')) { enter('string', raw[0], `"${raw[1]}`); continue; }
    if (source.startsWith('"""', index) && extension !== '.rs') { enter('string', '"""', '"""'); continue; }
    if (char === '"' || (char === '`' && /^\.[cm]?[jt]sx?$/u.test(extension))) { enter('string', char, char); continue; }
    // Rust 的 `'a` 多半是生命周期，只有完整的字符字面量才算字符串。
    if (char === "'" && (extension !== '.rs' || /^'(?:\\.|[^\\'])'/u.test(source.slice(index, index + 4)))) { enter('string', char, char); continue; }
    index += 1;
  }
  flush(source.length);
  return segments;
}

/** 代码段里的一个标识符是不是夹在一句话里（JSX 正文就长这样）。 */
function readsAsProse(text, start, end, file) {
  const before = text.slice(0, start);
  const after = text.slice(end);
  if (/[\u3400-\u9fff]\s*$/u.test(before) || /^\s*[\u3400-\u9fff]/u.test(after)) return true;
  const previous = /([A-Za-z_]\w*)[ \t]+$/u.exec(before)?.[1];
  const next = /^[ \t]+([A-Za-z_]\w*)/u.exec(after)?.[1];
  const sql = file.endsWith('.sql');
  if (previous && !(sql ? SQL_BEFORE : CODE_BEFORE).has(previous.toLowerCase())) return true;
  if (next && !(sql ? SQL_AFTER : CODE_AFTER).has(next.toLowerCase())) return true;
  if (!/\.[jt]sx$/u.test(file)) return false;
  return /[^\s=-]>\s*$/u.test(before) || /^\s*<\//u.test(after) || (!before.trim() && !after.trim());
}

/**
 * 每一行的提及。`prose` 表示注释、文档或界面正文；`code` 的值是整个标识符，`string` 的值是整段字面量。
 *
 * @param {(text: string) => boolean} hits 是否含名单词
 * @returns {Map<number, { kind: 'code' | 'string' | 'prose', value: string }[]>}
 */
export function mentionsByLine(source, file, hits) {
  const mentions = new Map();
  const add = (line, kind, value) => mentions.set(line, [...(mentions.get(line) ?? []), { kind, value }]);
  if (!isCodeFile(file)) {
    source.split('\n').forEach((text, index) => {
      for (const [name] of text.matchAll(/[A-Za-z0-9_.-]*[A-Za-z0-9_]/gu)) if (hits(name)) add(index + 1, 'prose', name);
    });
    return mentions;
  }
  for (const { line, kind, text } of splitSource(source, file)) {
    if (!hits(text)) continue;
    if (kind === 'string') add(line, 'string', text.trim());
    else {
      for (const match of text.matchAll(/[A-Za-z0-9_$]+/gu)) {
        if (!hits(match[0])) continue;
        const prose = kind === 'comment' || readsAsProse(text, match.index, match.index + match[0].length, file);
        add(line, prose ? 'prose' : 'code', match[0]);
      }
    }
  }
  return mentions;
}
