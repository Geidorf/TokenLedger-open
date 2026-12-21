// `verify-release-artifact-clean.mjs` 的判据测试。
//
// 这是发布前的最后一道核验：安装包会把 cloud.defaults.json 编译进二进制，凭据与内网地址会随产物
// 一起分发。该脚本此前没有任何测试——改坏一次只会表现为「扫描不再命中」，而发布照常进行。
//
// 测试全部用注入的清单路径与临时文件，不读取开发者本机的 ~/.config 清单。

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

import {
  ALLOWED_PLACEHOLDERS,
  evaluateArtifacts,
  loadLocalList,
  opaqueFormat,
  readZipEntries,
} from './verify-release-artifact-clean.mjs';

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenledger-release-scan-'));
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function writeArtifact(dir, name, content) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return file;
}

/** 造一个最小 ZIP。`method` 8 表示 deflate，0 表示 stored。 */
function buildZip(entries, { method = 0 } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, rawContent] of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const content = Buffer.isBuffer(rawContent) ? rawContent : Buffer.from(rawContent, 'utf8');
    const payload = method === 8 ? zlib.deflateRawSync(content) : content;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, payload);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + payload.length;
  }
  const centralStart = offset;
  const centralBytes = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBytes.length, 12);
  eocd.writeUInt32LE(centralStart, 16);
  return Buffer.concat([...locals, centralBytes, eocd]);
}

test('未找到本机清单时返回 null，而不是静默当成"没有禁止项"', () => {
  const { dir, cleanup } = tempDir();
  try {
    assert.equal(loadLocalList({}, path.join(dir, 'missing.json')), null);
  } finally {
    cleanup();
  }
});

test('清单 JSON 合法时逐条小写化（匹配是不区分大小写的）', () => {
  const list = loadLocalList(
    { TOKENLEDGER_FORBIDDEN_JSON: JSON.stringify([{ value: 'Internal-Host', label: '内网地址' }]) },
    'never-used',
  );
  assert.equal(list.rules.length, 1);
  assert.equal(list.rules[0].value, 'internal-host');
  assert.equal(list.rules[0].label, '内网地址');
});

test('清单结构不合法时抛错，避免"读到了但没用上"', () => {
  assert.throws(() => loadLocalList({ TOKENLEDGER_FORBIDDEN_JSON: '{"value":"x"}' }, 'never-used'), /清单必须是/);
  assert.throws(() => loadLocalList({ TOKENLEDGER_FORBIDDEN_JSON: '[{"value":""}]' }, 'never-used'), /清单必须是/);
  assert.throws(
    () => loadLocalList({ TOKENLEDGER_FORBIDDEN_FILE: path.join(os.tmpdir(), 'no-such-list.json') }, 'never-used'),
    /指向的文件不存在/,
  );
});

test('通用规则命中真实凭据；白名单里的占位符不算', () => {
  const { dir, cleanup } = tempDir();
  try {
    const dirty = writeArtifact(dir, 'app.bin', 'prefix sb_secret_abcdefghijklmnopqrstuvwxyz012345 suffix');
    const clean = writeArtifact(dir, 'placeholder.bin', `token ${ALLOWED_PLACEHOLDERS[0]} here`);

    const dirtyResult = evaluateArtifacts([dirty], { env: {}, defaultListFile: path.join(dir, 'none.json'), warn: () => {} });
    assert.equal(dirtyResult.failed, true);
    assert.match(dirtyResult.lines.join('\n'), /Supabase secret key/);

    const cleanResult = evaluateArtifacts([clean], { env: {}, defaultListFile: path.join(dir, 'none.json'), warn: () => {} });
    assert.equal(cleanResult.failed, false);
  } finally {
    cleanup();
  }
});

test('本机用户路径规则认得盘符路径，但放过 Administrator 占位', () => {
  const { dir, cleanup } = tempDir();
  try {
    // 单反斜杠（直接拼接的字节）与双反斜杠（JSON 文本里转义过的）都要命中：
    // 此前只匹配双反斜杠，单反斜杠的泄露整类漏扫（ADR-ARCH-067）。
    const leaked = writeArtifact(dir, 'leak.bin', 'C:\\Users\\alice\\projects\\tokenledger');
    const escaped = writeArtifact(dir, 'escaped.bin', 'C:\\\\Users\\\\alice\\\\projects');
    const placeholder = writeArtifact(dir, 'admin.bin', 'C:\\Users\\Administrator\\app');
    const clean = writeArtifact(dir, 'plain.bin', 'no paths here');

    const run = (file) => evaluateArtifacts([file], { env: {}, defaultListFile: path.join(dir, 'none.json'), warn: () => {} });
    assert.equal(run(leaked).failed, true);
    assert.match(run(leaked).lines.join('\n'), /本机用户路径/);
    assert.equal(run(escaped).failed, true, 'JSON 转义过的双反斜杠路径也要命中');
    assert.equal(run(placeholder).failed, false);
    assert.equal(run(clean).failed, false);
  } finally {
    cleanup();
  }
});

test('只精确放行产品兜底常量 C:\\Users\\default 与 /home/default，不放宽用户路径规则', () => {
  const { dir, cleanup } = tempDir();
  try {
    // 二进制里 Rust 会把相邻字面量紧挨着排列（实测 `C:\\Users\\default` 后紧跟 `XDG_DATA_HOME...`），
    // 所以白名单必须覆盖这种相邻形态；该常量来自 helpers.rs:10，不是本机用户目录。
    const winFallback = writeArtifact(dir, 'win-fallback.bin', 'C:\\Users\\defaultXDG_DATA_HOME.local');
    const nixFallback = writeArtifact(dir, 'nix-fallback.bin', 'prefix /home/default suffix');
    const runner = writeArtifact(dir, 'runner.bin', 'C:\\Users\\runneradmin\\.cargo\\registry\\src\\x.rs');

    const run = (file, env = {}) => evaluateArtifacts([file], {
      env,
      defaultListFile: path.join(dir, 'none.json'),
      warn: () => {},
    });
    assert.equal(run(winFallback).failed, false);
    assert.equal(
      run(nixFallback, { TOKENLEDGER_FORBIDDEN_JSON: JSON.stringify([{ value: '/home/default', label: '兜底路径' }]) }).failed,
      false,
    );
    assert.equal(run(runner).failed, true, 'runneradmin 等构建机用户路径不得放行');
  } finally {
    cleanup();
  }
});

test('压缩格式被判为"无法检查"，绝不放行', () => {
  const msi = Buffer.alloc(64);
  msi.writeUInt32BE(0xd0cf11e0, 0);
  msi.writeUInt32BE(0xa1b11ae1, 4);
  assert.equal(opaqueFormat(msi), 'MSI 安装包');

  const dmg = Buffer.alloc(1024);
  dmg.write('koly', dmg.length - 512, 'latin1');
  assert.equal(opaqueFormat(dmg), 'DMG 磁盘镜像');

  const nsis = Buffer.concat([Buffer.from('MZ', 'latin1'), Buffer.from('NullsoftInst', 'latin1')]);
  assert.equal(opaqueFormat(nsis), 'NSIS 安装包');

  assert.equal(opaqueFormat(Buffer.from('plain executable bytes')), null);
});

test('ZIP 逐项解开后再扫：stored 与 deflate 都能命中', () => {
  for (const method of [0, 8]) {
    const zip = buildZip([['cloud.defaults.json', '{"key":"sb_secret_abcdefghijklmnopqrstuvwxyz012345"}']], { method });
    const result = readZipEntries(zip);
    assert.equal(result.problem, undefined, `method=${method} 不该解不开`);
    assert.match(result.bytes.toString('utf8'), /sb_secret_/);
  }
});

test('ZIP 解不开时报"无法检查"，而不是当作干净', () => {
  const truncated = buildZip([['a.txt', 'x']]).subarray(0, 20);
  assert.match(readZipEntries(truncated).problem ?? '', /找不到 ZIP 目录|ZIP 目录损坏/);

  const { dir, cleanup } = tempDir();
  try {
    const broken = writeArtifact(dir, 'broken.apk', truncated);
    const result = evaluateArtifacts([broken], { env: {}, defaultListFile: path.join(dir, 'none.json'), warn: () => {} });
    assert.equal(result.failed, true);
    assert.match(result.lines.join('\n'), /无法检查/);
  } finally {
    cleanup();
  }
});

test('--require-list 没有清单时判为失败并给出退出码 2 的语义', () => {
  const { dir, cleanup } = tempDir();
  try {
    const clean = writeArtifact(dir, 'app.bin', 'nothing to see');
    const result = evaluateArtifacts([clean], {
      requireList: true,
      env: {},
      defaultListFile: path.join(dir, 'none.json'),
      warn: () => {},
    });
    assert.equal(result.failed, true);
    assert.equal(result.unclear, true);
    assert.match(result.lines.join('\n'), /--require-list/);
  } finally {
    cleanup();
  }
});

test('产物不存在时判为失败（不静默跳过）', () => {
  const { dir, cleanup } = tempDir();
  try {
    const result = evaluateArtifacts([path.join(dir, 'missing.exe')], {
      env: {},
      defaultListFile: path.join(dir, 'none.json'),
      warn: () => {},
    });
    assert.equal(result.failed, true);
    assert.match(result.lines.join('\n'), /文件不存在/);
  } finally {
    cleanup();
  }
});

test('本机清单的条目也会参与匹配（不区分大小写）', () => {
  const { dir, cleanup } = tempDir();
  try {
    const artifact = writeArtifact(dir, 'app.bin', 'endpoint=Internal-Host.example');
    const result = evaluateArtifacts([artifact], {
      env: { TOKENLEDGER_FORBIDDEN_JSON: JSON.stringify([{ value: 'internal-host.example', label: '内网地址' }]) },
      defaultListFile: path.join(dir, 'none.json'),
      warn: () => {},
    });
    assert.equal(result.failed, true);
    assert.match(result.lines.join('\n'), /内网地址/);
  } finally {
    cleanup();
  }
});
