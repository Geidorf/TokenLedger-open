#!/usr/bin/env node
// 扫描构建产物，确认不含发布前禁止外泄的字符串。
//
// 用途：安装包由 include_str! 把 cloud.defaults.json 编译进二进制，
// 凭据与内网地址会随产物一起分发。本脚本在上传前做最后一道核验。
//
// 用法：node scripts/verify-release-artifact-clean.mjs [--require-list] <file> [...]
// 退出码：0 = 全部干净；1 = 命中禁止字符串或无法检查（禁止上传）；2 = 用法错误，或本机清单缺失（--require-list）、无法解析。
//
// 能扫的产物：未打包的程序（tokenledger.exe、.app 里的可执行文件）、APK 与 ZIP（逐项解开再扫）。
// MSI、NSIS 安装包与 DMG 的内容是压缩的，本脚本不解包，遇到时判为「无法检查」而不是放行；
// 发布前改扫打包前的程序：Windows 扫 src-tauri/target/release/tokenledger.exe，macOS 扫 .app 的 ZIP。
//
// 维护者自己的标识（生产 project_ref、邮箱、用户名、个人路径、内网地址等）不写进仓库，
// 否则这份清单本身就是泄露。它们放在本机清单里，按顺序取第一个存在的来源：
//   1. 环境变量 TOKENLEDGER_FORBIDDEN_JSON：清单 JSON 原文（CI 从 secret 注入）
//   2. 环境变量 TOKENLEDGER_FORBIDDEN_FILE：清单文件路径
//   3. ~/.config/tokenledger/release-forbidden.json
// 清单格式：[{ "value": "要拦截的原文", "label": "命中时显示的名称" }]，按原文不区分大小写匹配；
// 产物按 latin1 与 UTF-16LE 读取，value 应为 ASCII。没有清单时只跑下方通用规则并给出警告，
// 上传前的正式核验请加 --require-list。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

// 通用规则：不含任何具体身份，对任何人的产物都适用。
export const GENERIC_RULES = [
  { pattern: /sb_publishable_[A-Za-z0-9_-]{30,}/u, label: 'Supabase publishable key' },
  { pattern: /sb_secret_[A-Za-z0-9_-]{30,}/u, label: 'Supabase secret key' },
  // 反斜杠在正则字面量里写两个表示一个字面反斜杠；路径可能以**单反斜杠**（直接拼接的字节）
  // 或**双反斜杠**（JSON 里转义过的文本，例如被 include_str! 编进二进制的配置）出现，
  // 所以这里允许 1–2 个。原先只匹配双反斜杠，单反斜杠的泄露整类漏扫（T? 见 ADR-ARCH-067）。
  { pattern: /C:\\{1,2}Users\\{1,2}(?!Administrator\\{0,2})[A-Za-z0-9._-]+/iu,
    label: '本机用户路径' },
];

export const DEFAULT_LIST_FILE = path.join(os.homedir(), '.config', 'tokenledger', 'release-forbidden.json');

// 读本机清单。没有任何来源时返回 null；来源存在但内容不合法时抛错，避免静默降级。
export function loadLocalList(env = process.env, defaultFile = DEFAULT_LIST_FILE) {
  let raw;
  let source;
  if (env.TOKENLEDGER_FORBIDDEN_JSON) {
    raw = env.TOKENLEDGER_FORBIDDEN_JSON;
    source = '环境变量 TOKENLEDGER_FORBIDDEN_JSON';
  } else if (env.TOKENLEDGER_FORBIDDEN_FILE) {
    if (!fs.existsSync(env.TOKENLEDGER_FORBIDDEN_FILE)) {
      throw new Error('TOKENLEDGER_FORBIDDEN_FILE 指向的文件不存在');
    }
    raw = fs.readFileSync(env.TOKENLEDGER_FORBIDDEN_FILE, 'utf8');
    source = '环境变量 TOKENLEDGER_FORBIDDEN_FILE 指向的文件';
  } else if (fs.existsSync(defaultFile)) {
    raw = fs.readFileSync(defaultFile, 'utf8');
    source = '~/.config/tokenledger/release-forbidden.json';
  } else {
    return null;
  }
  const list = JSON.parse(raw);
  if (!Array.isArray(list) || list.some((item) => typeof item?.value !== 'string' || item.value === '')) {
    throw new Error('清单必须是 [{ "value": "...", "label": "..." }] 数组，value 不能为空');
  }
  const rules = list.map((item) => ({ value: item.value.toLowerCase(), label: item.label || '本机清单条目' }));
  return { source, rules };
}

// 明确标注为占位符的公开构建配置：不含任何真实租户，公开版需要贡献者自建
// Supabase 项目后重新编译，因此允许出现在产物里。真实 key 绝不能进白名单。
export const ALLOWED_PLACEHOLDERS = [
  'sb_publishable_placeholder0000000000000000000000000000',
  'placeholder-project-ref.supabase.co',
];

// 产品源码里的固定兜底路径，不是构建机上的用户目录：
//   - src-tauri/src/scanner/helpers.rs:10：USERPROFILE 缺失时的 `C:\Users\default`
//   - src-tauri/src/scanner/helpers.rs:14：HOME 缺失时的 `/home/default`
// 只精确移除这两个字面量；不放宽「本机用户路径」规则本身，runneradmin 等构建机用户路径
// 仍必须命中并阻止上传。Rust 会把相邻字符串字面量紧挨着排进二进制（实测常量后紧跟
// 无关的 `XDG_DATA_HOME...` 字面量），所以按字面拆分移除，不能加「后面必须是分隔符」的断言。
export const ALLOWED_PRODUCT_FALLBACKS = [
  'C:\\Users\\default',
  '/home/default',
];

function scrubAllowedProductFallbacks(text) {
  return ALLOWED_PRODUCT_FALLBACKS.reduce((acc, literal) => acc.split(literal).join(''), text);
}


// MSI、NSIS 与 DMG 的内容在压缩层里，按字节直接扫会「看起来干净」。认出这些格式并判为无法检查。
export function opaqueFormat(buf) {
  if (buf.length >= 8 && buf.readUInt32BE(0) === 0xd0cf11e0 && buf.readUInt32BE(4) === 0xa1b11ae1) return 'MSI 安装包';
  if (buf.length >= 512 && buf.toString('latin1', buf.length - 512, buf.length - 508) === 'koly') return 'DMG 磁盘镜像';
  if (buf[0] === 0x4d && buf[1] === 0x5a && buf.includes('NullsoftInst')) return 'NSIS 安装包';
  return null;
}

// APK 与 ZIP 逐项解开（stored / deflate），连同条目名一起扫。解不开的条目让整个文件判为无法检查。
export function readZipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66000; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return { problem: '找不到 ZIP 目录' };
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || off === 0xffffffff) return { problem: 'ZIP64 压缩包' };

  const parts = [];
  let unreadable = 0;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) return { problem: 'ZIP 目录损坏' };
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    parts.push(Buffer.from(`${buf.toString('utf8', off + 46, off + 46 + nameLen)}\n`, 'utf8'));
    const dataStart = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28);
    const raw = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) {
      parts.push(raw);
    } else if (method === 8) {
      try {
        parts.push(zlib.inflateRawSync(raw));
      } catch {
        unreadable += 1;
      }
    } else {
      unreadable += 1;
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  if (unreadable > 0) return { problem: `ZIP 里有 ${unreadable} 项解不开` };
  return { bytes: Buffer.concat(parts) };
}

// 同一段字节按 latin1 与两种对齐的 UTF-16LE 各读一遍：Windows 资源与 Android 二进制 XML 常用 UTF-16 存字符串。
export function readScannable(file) {
  const buf = fs.readFileSync(file);
  const opaque = opaqueFormat(buf);
  if (opaque) return { problem: `${opaque}的内容是压缩的，本脚本看不到里面` };
  let bytes = buf;
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    const zip = readZipEntries(buf);
    if (zip.problem) return { problem: zip.problem };
    bytes = zip.bytes;
  }
  return { text: [bytes.toString('latin1'), bytes.toString('utf16le'), bytes.subarray(1).toString('utf16le')].join('\n') };
}

/**
 * 扫描一批产物。返回 `{ failed, lines }`：`lines` 是原样可打印的日志，
 * `failed` 为真表示「命中禁止字符串或无法检查」。
 *
 * 抽成函数是为了可测：发布前的最后一道核验不该只有"跑得动"这一种保证。
 */
export function evaluateArtifacts(files, { requireList = false, env = process.env, defaultListFile = DEFAULT_LIST_FILE, warn = console.warn } = {}) {
  const lines = [];
  const log = (line) => lines.push(line);
  let failed = false;

  let local;
  try {
    local = loadLocalList(env, defaultListFile);
  } catch (error) {
    return { failed: true, unclear: true, lines: [`✗ 本机清单无法读取：${error.message}`] };
  }
  if (local) {
    log(`已加载本机清单（${local.rules.length} 条，来源：${local.source}）`);
  } else if (requireList) {
    return {
      failed: true,
      unclear: true,
      lines: ['✗ 未找到本机清单；--require-list 要求先按脚本开头的说明准备清单。'],
    };
  } else {
    warn('⚠ 未找到本机清单，只做了通用检查；上传前的正式核验请加 --require-list。');
  }

  for (const file of files) {
    if (!fs.existsSync(file)) {
      log(`✗ ${path.basename(file)}：文件不存在`);
      failed = true;
      continue;
    }
    const size = fs.statSync(file).size;
    const { text, problem } = readScannable(file);
    if (problem) {
      log(`✗ ${path.basename(file)}（${size} bytes）：无法检查，${problem}；请改扫打包前的程序`);
      failed = true;
      continue;
    }
    const withoutPlaceholders = ALLOWED_PLACEHOLDERS.reduce((acc, placeholder) => acc.split(placeholder).join(''), text);
    const scrubbed = scrubAllowedProductFallbacks(withoutPlaceholders);
    const hits = GENERIC_RULES.filter((rule) => rule.pattern.test(scrubbed)).map((rule) => rule.label);
    if (local) {
      const lowered = scrubbed.toLowerCase();
      hits.push(...local.rules.filter((rule) => lowered.includes(rule.value)).map((rule) => rule.label));
    }
    if (hits.length > 0) {
      log(`✗ ${path.basename(file)}（${size} bytes）：命中 ${hits.join('、')}`);
      failed = true;
    } else {
      log(`✓ ${path.basename(file)}（${size} bytes）：未命中任何禁止字符串`);
    }
  }
  return { failed, lines };
}

function main(argv) {
  const args = argv;
  const requireList = args.includes('--require-list');
  const files = args.filter((arg) => arg !== '--require-list');
  if (files.length === 0) {
    console.error('用法：node scripts/verify-release-artifact-clean.mjs [--require-list] <file> [...]');
    process.exit(2);
  }
  const result = evaluateArtifacts(files, { requireList });
  for (const line of result.lines) {
    if (line.startsWith('✗')) console.error(line);
    else console.log(line);
  }
  if (result.unclear) process.exit(2);
  if (result.failed) {
    console.error('\n有产物命中发布前禁止外泄的字符串或无法检查，禁止上传。');
    process.exit(1);
  }
  console.log('\n全部产物通过清洁检查。');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
