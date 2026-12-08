// `check-version.mjs` 的判据测试。
//
// 这条判据守的是「package.json 是版本的唯一权威，其余六个位置必须与它逐字一致」。
// 它此前没有任何测试：改坏一次（例如把 Cargo.lock 的正则写松、或漏掉 Android 的三条断言）
// 只会表现为「不一致时不再报」，而不会有人发现——直到发布出两个版本的安装包。

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { evaluateVersions } from './check-version.mjs';

const ANDROID_GRADLE = [
  'android {',
  '    defaultConfig {',
  '        val appVersion = readPackageVersion()',
  '        versionName = appVersion',
  '    }',
  '}',
  '// TokenLedger_Android_${appVersion}_debug.apk',
].join('\n');

/** 在临时目录里造一个「版本一致」的最小仓库，返回根目录与改写单个文件的帮手。 */
function fixture(version = '2.0.0', overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenledger-version-'));
  const files = {
    'package.json': JSON.stringify({ name: 'tokenledger', version }, null, 2),
    'package-lock.json': JSON.stringify({ version, packages: { '': { version } } }, null, 2),
    'src-tauri/Cargo.toml': `[package]\nname = "tokenledger"\nversion = "${version}"\n`,
    'src-tauri/Cargo.lock': `[[package]]\nname = "tokenledger"\nversion = "${version}"\n`,
    'src-tauri/tauri.conf.json': JSON.stringify({ version }, null, 2),
    'src-tauri/tauri.legacy.conf.json': JSON.stringify({ version }, null, 2),
    'apps/android/app/build.gradle.kts': ANDROID_GRADLE,
    ...overrides,
  };
  for (const [relative, content] of Object.entries(files)) {
    const full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return { root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('六个位置一致时没有失败项', () => {
  const { root, cleanup } = fixture();
  try {
    const { version, failures } = evaluateVersions(root);
    assert.equal(version, '2.0.0');
    assert.deepEqual(failures, []);
  } finally {
    cleanup();
  }
});

test('预发布版本号同样被视为合法（发布 RC 的主路径）', () => {
  const { root, cleanup } = fixture('2.0.0-rc.3');
  try {
    assert.deepEqual(evaluateVersions(root).failures, []);
  } finally {
    cleanup();
  }
});

test('非语义化版本会被拒绝', () => {
  const { root, cleanup } = fixture('2.0');
  try {
    assert.match(evaluateVersions(root).failures.join('\n'), /must be semantic/);
  } finally {
    cleanup();
  }
});

test('任何一处落后都会报出具体位置，而不是只说"不一致"', () => {
  const { root, cleanup } = fixture('2.0.0', {
    'src-tauri/Cargo.toml': '[package]\nname = "tokenledger"\nversion = "1.9.0"\n',
    'src-tauri/tauri.conf.json': JSON.stringify({ version: '1.9.0' }),
  });
  try {
    const report = evaluateVersions(root).failures.join('\n');
    assert.match(report, /src-tauri\/Cargo\.toml version: expected 2\.0\.0, got 1\.9\.0/);
    assert.match(report, /tauri\.conf\.json version: expected 2\.0\.0, got 1\.9\.0/);
  } finally {
    cleanup();
  }
});

test('字段整个缺失时按"没找到"报错，而不是静默通过', () => {
  const { root, cleanup } = fixture('2.0.0', {
    'src-tauri/Cargo.toml': '[package]\nname = "tokenledger"\ndescription = "x"\n',
  });
  try {
    assert.match(evaluateVersions(root).failures.join('\n'), /Cargo\.toml: version field was not found/);
  } finally {
    cleanup();
  }
});

test('Cargo.lock 只认 tokenledger 这个包，不被其它包的同名字段带偏', () => {
  const { root, cleanup } = fixture('2.0.0', {
    'src-tauri/Cargo.lock': [
      '[[package]]',
      'name = "serde"',
      'version = "1.0.0"',
      '',
      '[[package]]',
      'name = "tokenledger"',
      'version = "2.0.0"',
      '',
    ].join('\n'),
  });
  try {
    assert.deepEqual(evaluateVersions(root).failures, []);
  } finally {
    cleanup();
  }
});

test('Android 必须从根 package.json 读版本，且产物名带版本号', () => {
  const { root, cleanup } = fixture('2.0.0', {
    'apps/android/app/build.gradle.kts': 'android { defaultConfig { versionName = "2.0.0" } }',
  });
  try {
    const report = evaluateVersions(root).failures.join('\n');
    assert.match(report, /Android build must read versionName from the root package\.json/);
    assert.match(report, /Android build must assign versionName from appVersion/);
    assert.match(report, /Android debug build must produce a versioned APK name/);
  } finally {
    cleanup();
  }
});
