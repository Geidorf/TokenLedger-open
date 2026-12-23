import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  CONTRACT_LOCATIONS, CONTRACT_NAMES, TERM_DIGESTS, containsSensitiveTerm, countTree, diffRange, normalizeSensitiveLine,
  patchPath, ratchetResult, redact, run as runMode, sensitiveRuns, validateBaseline,
} from './check-sensitive-terms.mjs';
import { mentionsByLine } from './sensitive-mentions.mjs';

// 名单本身不能以明文出现在仓库里，所以用一个无关的替身词验证匹配规则。
const word = 'zebrafish';
const digests = new Set([createHash('sha256').update(word).digest('hex')]);
const lengths = [word.length];
const script = fileURLToPath(new URL('./check-sensitive-terms.mjs', import.meta.url));
const hit = (text) => containsSensitiveTerm(text, digests, lengths);

test('the term list holds only lowercase sha256 digests', () => {
  assert.ok(TERM_DIGESTS.length > 0);
  for (const term of TERM_DIGESTS) {
    assert.match(term.sha256, /^[0-9a-f]{64}$/u);
    assert.ok(Number.isInteger(term.length) && term.length > 0);
  }
});

test('matches the term however it is joined or cased', () => {
  for (const text of [
    'zebrafish',
    'ZebraFish import',
    'ZebrafishImportCard.tsx',
    'commands::zebrafish_import',
    'docs/contracts/zebrafish-sync-v1.md',
    '从zebrafish导入',
    'ZEBRAFISH',
  ]) {
    assert.equal(hit(text), true, text);
  }
});

test('leaves unrelated text alone', () => {
  for (const text of ['zebra fish', 'zebrafis', '斑马鱼', '', undefined]) {
    assert.equal(hit(text), false, String(text));
  }
});

test('diffs from the merge base, so a branch behind main is not blamed for main', () => {
  assert.equal(diffRange('origin/main..abc123'), 'origin/main...abc123');
  assert.equal(diffRange('origin/main...abc123'), 'origin/main...abc123');
});

test('treats indentation-only moves as the same existing line', () => {
  assert.equal(normalizeSensitiveLine('    const label = "zebrafish";'), 'const label = "zebrafish";');
  assert.equal(normalizeSensitiveLine('const label = "zebrafish";'), 'const label = "zebrafish";');
});

test('collects only the runs that hit the term list', () => {
  assert.deepEqual(sensitiveRuns('use zebrafish_import and plain text', digests, lengths), ['zebrafish']);
  assert.deepEqual(sensitiveRuns('plain text', digests, lengths), []);
});

test('reads the new path from a patch header, quoted or not', () => {
  assert.equal(patchPath('b/docs/a.md'), 'docs/a.md');
  assert.equal(patchPath('b/文档/说明.md'), '文档/说明.md');
  assert.equal(patchPath('"b/docs/a\\tb.md"'), 'docs/a\\tb.md');
  assert.equal(patchPath('b/docs/a b.md\t'), 'docs/a b.md');
  assert.equal(patchPath('a/docs/a.md', 'a/'), 'docs/a.md');
  assert.equal(patchPath('/dev/null'), null);
});

test('redacts the term out of reported paths', () => {
  assert.equal(
    redact('src/ZebrafishImportCard.tsx:12', digests, lengths),
    'src/***.tsx:12',
  );
  assert.equal(redact('docs/plain.md:3', digests, lengths), 'docs/plain.md:3');
});

test('moving mentions between files leaves the ratchet green', () => {
  const baseline = { total: 5 };
  assert.deepEqual(ratchetResult(new Map([['a.md', 3], ['b.md', 2]]), baseline), { violations: [] });
  assert.deepEqual(ratchetResult(new Map([['new/a.md', 1], ['c.md', 4]]), baseline), { violations: [] });
});

test('an added mention fails, points to --range and lists the files with most hits', () => {
  const { violations: [summary, files, ...rest], warning } = ratchetResult(new Map([['a.md', 1], ['b.md', 5]]), { total: 5 });
  assert.equal(warning, undefined);
  assert.match(summary, /总数从 5 升到 6，多了 1 处/u);
  assert.match(summary, /--range origin\/main\.\.HEAD/u);
  // `--range` 放行的多一处调用不能走进死胡同：说明可以改高基线，并给出要改成的数。
  assert.match(summary, /sensitive-terms-baseline\.json 的 total 改成 6，并在提交消息里写明原因/u);
  assert.equal(files, '命中最多的文件：b.md（5）、a.md（1）');
  assert.deepEqual(rest, []);
});

test('a removed mention only warns, so two shrinking PRs cannot break main', () => {
  const { violations, warning } = ratchetResult(new Map([['a.md', 1]]), { total: 5 });
  assert.deepEqual(violations, []);
  assert.match(warning, /存量从 5 降到 1.*total 改成 1/u);
});

test('a malformed baseline fails instead of silently passing', () => {
  assert.deepEqual(validateBaseline({ total: 1 }), []);
  assert.deepEqual(validateBaseline({ total: 0 }), []);
  for (const broken of [null, [], {}, { total: -1 }, { total: 1.5 }, { total: '3' }, { 'a.md': 3 }, { total: 3, 'a.md': 3 }]) {
    assert.equal(validateBaseline(broken).length, 1, JSON.stringify(broken));
    assert.equal(ratchetResult(new Map(), broken).violations.length, 1, JSON.stringify(broken));
  }
});

test('sorts mentions into code names, whole literals and free text', () => {
  const kinds = (source, file) => [...mentionsByLine(source, file, hit)]
    .flatMap(([line, items]) => items.map(({ kind, value }) => `${line}:${kind}:${value}`));
  assert.deepEqual(kinds([
    'const zebrafishReader = open("zebrafish-v1"); // read zebrafish',
    '/* first',
    '   zebrafish */ zebrafish();',
    "let life: &'a str = r#\"a \"zebrafish\" b\"#;",
    'let text = "line one',
    'zebrafish line two";',
  ].join('\n'), 'a.rs'), [
    '1:code:zebrafishReader', '1:string:zebrafish-v1', '1:prose:zebrafish',
    '3:prose:zebrafish', '3:code:zebrafish', '4:string:a "zebrafish" b', '6:string:zebrafish line two',
  ]);
  assert.deepEqual(kinds([
    'const view = <p>Works with zebrafish now</p>;',
    '<b>zebrafish</b>',
    '从 zebrafish 导入',
    'items.map((item) => zebrafish(item))',
    '<p>it\'s fine</p>; zebrafish = `x ${y}`;',
  ].join('\n'), 'a.tsx'), ['1:prose:zebrafish', '2:prose:zebrafish', '3:prose:zebrafish', '4:code:zebrafish', '5:string:s fine</p>; zebrafish = `x ${y}`;']);
  assert.deepEqual(kinds("-- zebrafish\nselect zebrafish_id from t where x = 'zebrafish'", 'a.sql'),
    ['1:prose:zebrafish', '2:code:zebrafish_id', '2:string:zebrafish']);
  assert.deepEqual(kinds('| `zebrafish-v1.json` | see zebrafish |', 'a.md'), ['1:prose:zebrafish-v1.json', '1:prose:zebrafish']);
});

/** 名单词不能写进测试，所以从仓库现有存量里现取；存量清零后返回空。 */
const names = new Map();
for (const file of countTree().keys()) {
  const text = fs.readFileSync(file, 'utf8');
  for (const [name] of `${file}\n${text}`.matchAll(/[A-Za-z0-9_.-]*[A-Za-z0-9_]/gu)) {
    if (!names.has(name)) names.set(name, sensitiveRuns(name)[0]);
  }
}
const mention = [...names.values()].find(Boolean);
const contracts = CONTRACT_NAMES.map(({ sha256 }) => [...names.keys()].find((name) => createHash('sha256').update(name).digest('hex') === sha256));

test('every registered contract name and location is still in use and explained', () => {
  for (const [index, name] of contracts.entries()) {
    assert.ok(name, `第 ${index + 1} 个契约名称已经没人用，删掉登记`);
    assert.ok(names.get(name), `第 ${index + 1} 个契约名称不含名单词，不需要登记`);
    assert.ok(CONTRACT_NAMES[index].reason);
  }
  for (const { path: location, reason } of CONTRACT_LOCATIONS) assert.ok(fs.existsSync(location) && reason, location);
});

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sensitive-terms-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

/** 在同一个临时仓库里提交 `before`，改成 `after` 再提交，按需跑两种模式。值为 null 表示删除文件。 */
function compare(before, after, event = 'pull_request') {
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  const commit = (files) => {
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(root, name);
      if (text === null) { fs.rmSync(file); continue; }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    }
    git('add', '-A', '--', '.');
    git('commit', '-q', '--allow-empty', '-m', 'step');
  };
  const report = (status, output, violations) => {
    assert.ok(!output.toLowerCase().includes(mention), '日志不得回显命中的词');
    return { status, output, places: violations.filter((line) => !line.startsWith('提交消息')) };
  };
  const cli = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: '', GITHUB_EVENT_NAME: event } });
    return report(status, `${stdout}${stderr}`, [...stderr.matchAll(/^ {2}(.+)$/gmu)].map((match) => match[1]));
  };
  const inProcess = (...args) => {
    const previous = process.cwd();
    const previousEvent = process.env.GITHUB_EVENT_NAME;
    process.chdir(root);
    // 判据按事件区分 PR 与推送；样本自己指定，不随跑测试的那条流水线变。
    process.env.GITHUB_EVENT_NAME = event;
    try {
      const violations = runMode(args);
      return report(violations.length > 0 ? 1 : 0, violations.join('\n'), violations);
    } finally {
      process.chdir(previous);
      if (previousEvent === undefined) delete process.env.GITHUB_EVENT_NAME;
      else process.env.GITHUB_EVENT_NAME = previousEvent;
    }
  };
  if (!fs.existsSync(path.join(root, '.git'))) git('init', '-q');
  for (const entry of fs.readdirSync(root)) if (entry !== '.git') fs.rmSync(path.join(root, entry), { recursive: true });
  const total = Object.values(before).join('\n').split('\n').filter((line) => sensitiveRuns(line).length > 0).length;
  commit({ ...before, 'baseline.json': JSON.stringify({ total }) });
  commit(after);
  return { ratchet: () => cli('--tree-ratchet', 'baseline.json'), range: inProcess('--range', 'HEAD~1..HEAD'), rangeCli: () => cli('--range', 'HEAD~1..HEAD') };
}
const filler = Array.from({ length: 8 }, (_, index) => `line ${index}`).join('\n');
const skip = mention ? false : '仓库里已经没有存量可以借来做样本';

test('an unchanged move passes both modes', { skip }, () => {
  const { ratchet: runRatchet, range } = compare(
    { 'a.md': `intro\n  uses ${mention} here\n`, 'src/b.ts': 'export {};\n' },
    { 'a.md': 'intro\n', 'docs/c.md': `title\nuses ${mention}   here\n` },
  );
  const ratchet = runRatchet();
  assert.equal(ratchet.status, 0, ratchet.output);
  assert.equal(range.status, 0, range.output);
});

test('an equal-count rewrite passes the total but fails the range', { skip }, () => {
  const { ratchet: runRatchet, range, rangeCli } = compare(
    { 'a.md': `intro\nuses ${mention} here\n`, 'b.md': 'intro\n' },
    { 'a.md': 'intro\n', 'b.md': `intro\nanother sentence about ${mention}\n` },
  );
  const ratchet = runRatchet();
  assert.equal(ratchet.status, 0, ratchet.output);
  assert.deepEqual(range.places, ['b.md:2']);
  const { status, places } = rangeCli();
  assert.equal(status, 1);
  assert.deepEqual(places, ['b.md:2']);
});

test('each removed line excuses one added line only', { skip }, () => {
  const line = `uses ${mention} here`;
  assert.deepEqual(compare({ 'a.md': `${line}\n` }, { 'a.md': `x\n`, 'b.md': `${line}\n${line}\n` }).range.places.length, 1);
});

test('rewording an existing comment, document or interface text fails even in the same file', { skip }, () => {
  const { range } = compare(
    { 'a.md': `uses ${mention} here\n`, 'b.ts': `// reads ${mention}\nexport const x = 1;\n`, 'c.tsx': `export const c = <p>With ${mention}</p>;\nconst label = 'Open ${mention}';\n` },
    { 'a.md': `now uses ${mention} here\n`, 'b.ts': `// also reads ${mention}\nexport const x = 1;\n`, 'c.tsx': `export const c = <p>See ${mention}</p>;\nconst label = 'Close ${mention}';\n` },
  );
  assert.deepEqual(range.places, ['a.md:1', 'b.ts:1', 'c.tsx:1', 'c.tsx:2']);
});

test('refactoring code around an existing name passes, a name new to the file does not', { skip }, () => {
  const before = { 'a.ts': `${filler}\nfunction ${mention}_read() { return '${mention}-v1'; }\n`, 'b.ts': 'export const b = 1;\n' };
  const same = compare(before, { 'a.ts': `${filler}\nexport async function ${mention}_read(limit) { return ['${mention}-v1', limit]; }\nvoid ${mention}_read(1);\n` });
  assert.equal(same.range.status, 0, same.range.output);
  // 总数多了一行，由棘轮拦。
  const ratchet = same.ratchet();
  assert.equal(ratchet.status, 1);
  assert.match(ratchet.output, /总数从 1 升到 2，多了 1 处/u);

  const split = compare(before, { 'a.ts': `${filler}\n`, 'c.ts': `export function ${mention}_read(limit) { return '${mention}-v1' + limit; }\n` });
  assert.equal(split.range.status, 0, split.range.output);

  const fresh = compare(before, { 'b.ts': `export const b = ${mention}_write();\n` });
  assert.deepEqual(fresh.range.places, ['b.ts:1']);
  const renamed = compare(before, { 'a.ts': `${filler}\nfunction ${mention}_load() { return '${mention}-v2'; }\n` });
  assert.deepEqual(renamed.range.places, ['a.ts:9']);
});

test('contract names pass in code and at registered locations, not in comments or other documents', { skip }, () => {
  const name = contracts[0];
  const { range } = compare({ 'a.ts': 'export {};\n' }, {
    'a.ts': `export const key = '${name}';\n// ${name}\n`,
    'docs/contracts/x.md': `| \`${name}\` |\n| \`${name}\` like ${mention} |\n`,
    'docs/other.md': `\`${name}\`\n`,
  });
  assert.deepEqual(range.places, ['a.ts:2', 'docs/contracts/x.md:2', 'docs/other.md:1']);
});

test('a new path with the term fails, moving the file to another folder passes', { skip }, () => {
  const before = { [`old/${mention}.txt`]: `${filler}\n` };
  assert.equal(compare(before, { [`old/${mention}.txt`]: null, [`new/${mention}.txt`]: `${filler}\n` }).range.status, 0);
  const renamed = compare(before, { [`old/${mention}.txt`]: null, [`old/${mention}-2.txt`]: `${filler}\n` });
  assert.deepEqual(renamed.range.places, ['文件路径 old/***-2.txt']);
});

test('removing a mention warns with exit code 0', { skip }, () => {
  const { ratchet: runRatchet, range } = compare({ 'a.md': `${mention}\n${mention}\n` }, { 'a.md': `${mention}\n` });
  const ratchet = runRatchet();
  assert.equal(ratchet.status, 0);
  assert.match(ratchet.output, /提醒：存量从 2 降到 1/u);
  assert.equal(range.status, 0, range.output);
});

test('a cleanup that keeps the old total fails the range, so the next change cannot add it back', { skip }, () => {
  const baselinePath = 'docs/architecture/sensitive-terms-baseline.json';
  const total = (value) => JSON.stringify({ total: value });
  const before = { 'a.md': `${mention}\n${mention}\n`, [baselinePath]: total(2) };
  const loose = compare(before, { 'a.md': `${mention}\n` });
  assert.equal(loose.range.status, 1);
  assert.match(loose.range.output, /净减少 1 处.*请改成 1/u);
  // 推送到 main 时改动已经合并，同一份样本不再追究。
  assert.equal(compare(before, { 'a.md': `${mention}\n` }, 'push').range.status, 0);
  assert.equal(compare(before, { 'a.md': `${mention}\n`, [baselinePath]: total(1) }).range.status, 0);
  // 前一个 PR 合并留下的差额，不算到没有减少存量的人头上。
  assert.equal(compare({ ...before, [baselinePath]: total(3) }, { 'b.md': 'x\n' }).range.status, 0);
});
