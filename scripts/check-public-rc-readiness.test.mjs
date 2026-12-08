// `check-public-rc-readiness.mjs` 的判据测试。
//
// 这条判据在发布流水线里是**阻断性**的：失败就意味着不能发。它此前没有测试，也无法被引用
// （整个文件「import 即执行」）。现在 `evaluateReleaseReadiness({ env, root, runGit })`
// 可注入，于是每条发布前置都能在临时目录上演练，不必真的准备一套签名材料。

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { evaluateReleaseReadiness, parseReleaseArgs } from './check-public-rc-readiness.mjs';

const COMMIT = 'a'.repeat(40);
const GRADLE = [
  'android {',
  '    defaultConfig {',
  '        applicationId = "com.jeidorf.tokenledger.mobile"',
  '    }',
  '    buildTypes {',
  '        debug { applicationIdSuffix = ".debug" }',
  '    }',
  '}',
].join('\n');

const PUBLISHABLE_KEY = `sb_publishable_${'a'.repeat(40)}`;

/** 造一个「可发布」的最小仓库：只放判据会读的文件。 */
function fixture({ version = '2.0.0', gradle = GRADLE, tasks = null, keystore = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenledger-rc-'));
  const write = (relative, content) => {
    const full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };
  write('package.json', JSON.stringify({ name: 'tokenledger', version }));
  write('apps/android/app/build.gradle.kts', gradle);
  if (tasks !== null) write('docs/TASKS.md', tasks);
  if (keystore) write('release.jks', 'not-a-real-keystore');
  write('windows.pfx', 'not-a-real-certificate');
  return { root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function cleanGit(args) {
  if (args[0] === 'rev-parse') return COMMIT;
  if (args[0] === 'status') return '';
  throw new Error(`unexpected git call ${args.join(' ')}`);
}

const BASE_ENV = {
  TOKENLEDGER_RELEASE_TAG: 'v2.0.0',
  TOKENLEDGER_SUPABASE_URL: 'https://example.supabase.co',
  TOKENLEDGER_SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
};

const ANDROID_ENV = {
  ...BASE_ENV,
  TOKENLEDGER_ANDROID_KEYSTORE_PATH: 'release.jks',
  TOKENLEDGER_ANDROID_KEYSTORE_PASSWORD: 'secret',
  TOKENLEDGER_ANDROID_KEY_ALIAS: 'upload',
  TOKENLEDGER_ANDROID_KEY_PASSWORD: 'secret',
  TOKENLEDGER_ANDROID_SIGNING_CERT_SHA256: 'AB:'.repeat(31) + 'AB',
};

const MACOS_ENV = {
  ...BASE_ENV,
  APPLE_CERTIFICATE: 'cert',
  APPLE_CERTIFICATE_PASSWORD: 'secret',
  APPLE_SIGNING_IDENTITY: 'Developer ID Application: Example',
  APPLE_ID: 'release@example.com',
  APPLE_PASSWORD: 'app-password',
  APPLE_TEAM_ID: 'TEAMID1234',
};

const WINDOWS_ENV = {
  ...BASE_ENV,
  TOKENLEDGER_WINDOWS_CERTIFICATE_PATH: 'windows.pfx',
  TOKENLEDGER_WINDOWS_CERTIFICATE_PASSWORD: 'secret',
  TOKENLEDGER_WINDOWS_SIGNING_IDENTITY: 'Example Ltd',
  TOKENLEDGER_WINDOWS_TIMESTAMP_URL: 'https://timestamp.example.com',
};

function evaluate(root, { env = BASE_ENV, channel = 'public-rc', platform = 'common' } = {}) {
  return evaluateReleaseReadiness({ channel, platform, env, root, runGit: cleanGit }).failures;
}

test('材料齐全时没有失败项', () => {
  const { root, cleanup } = fixture();
  try {
    assert.deepEqual(evaluate(root), []);
    assert.deepEqual(evaluate(root, { env: ANDROID_ENV, platform: 'android' }), []);
    assert.deepEqual(evaluate(root, { env: MACOS_ENV, platform: 'macos' }), []);
    assert.deepEqual(evaluate(root, { env: WINDOWS_ENV, platform: 'windows' }), []);
  } finally {
    cleanup();
  }
});

test('缺少 --channel / --platform 直接失败', () => {
  const { root, cleanup } = fixture();
  try {
    assert.match(evaluateReleaseReadiness({ root, runGit: cleanGit, env: BASE_ENV }).failures.join('\n'), /--channel and --platform are required/);
  } finally {
    cleanup();
  }
});

test('tag 必须等于 v<package.json version>，本地演练也不例外', () => {
  const { root, cleanup } = fixture();
  try {
    assert.match(
      evaluate(root, { env: { ...BASE_ENV, TOKENLEDGER_RELEASE_TAG: 'v1.9.0' } }).join('\n'),
      /release tag must be v2\.0\.0; got v1\.9\.0/,
    );
    assert.match(
      evaluate(root, { env: { ...BASE_ENV, TOKENLEDGER_RELEASE_TAG: undefined } }).join('\n'),
      /got <missing>/,
    );
  } finally {
    cleanup();
  }
});

test('checkout 不干净时拒绝发布', () => {
  const { root, cleanup } = fixture();
  try {
    const failures = evaluateReleaseReadiness({
      channel: 'public-rc',
      platform: 'common',
      env: BASE_ENV,
      root,
      runGit: (args) => (args[0] === 'rev-parse' ? COMMIT : ' M src/main.rs'),
    }).failures;
    assert.match(failures.join('\n'), /formal release checkout must be clean/);
  } finally {
    cleanup();
  }
});

test('拿不到提交号时报错，而不是当成干净', () => {
  const { root, cleanup } = fixture();
  try {
    const failures = evaluateReleaseReadiness({
      channel: 'public-rc',
      platform: 'common',
      env: BASE_ENV,
      root,
      runGit: () => 'not-a-sha',
    }).failures;
    assert.match(failures.join('\n'), /release source commit could not be resolved/);
  } finally {
    cleanup();
  }
});

test('客户端发布环境里出现 service role 密钥即失败', () => {
  const { root, cleanup } = fixture();
  try {
    for (const name of ['SUPABASE_SERVICE_ROLE_KEY', 'TOKENLEDGER_SUPABASE_SERVICE_ROLE_KEY', 'TOKENLEDGER_SUPABASE_SECRET_KEY']) {
      const failures = evaluate(root, { env: { ...BASE_ENV, [name]: 'x' } });
      assert.match(failures.join('\n'), new RegExp(`${name} must not be present`));
    }
  } finally {
    cleanup();
  }
});

test('Supabase URL 必须是 HTTPS；密钥必须是可发布的客户端密钥', () => {
  const { root, cleanup } = fixture();
  try {
    assert.match(evaluate(root, { env: { ...BASE_ENV, TOKENLEDGER_SUPABASE_URL: 'http://example.supabase.co' } }).join('\n'), /must be an HTTPS production endpoint/);
    assert.match(evaluate(root, { env: { ...BASE_ENV, TOKENLEDGER_SUPABASE_URL: 'not a url' } }).join('\n'), /must be an HTTPS production endpoint/);
    assert.match(evaluate(root, { env: { ...BASE_ENV, TOKENLEDGER_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_abcdefghijklmnopqrstuvwxyz012345' } }).join('\n'), /TOKENLEDGER_SUPABASE_PUBLISHABLE_KEY/);
  } finally {
    cleanup();
  }
});

test('Android：签名材料、证书指纹与 applicationId 隔离都要在', () => {
  const { root, cleanup } = fixture({ keystore: false });
  try {
    const missing = evaluate(root, { env: { ...BASE_ENV, TOKENLEDGER_ANDROID_KEYSTORE_PATH: 'nope.jks' }, platform: 'android' });
    assert.match(missing.join('\n'), /TOKENLEDGER_ANDROID_KEYSTORE_PATH must point to a readable file/);
    assert.match(missing.join('\n'), /TOKENLEDGER_ANDROID_KEYSTORE_PASSWORD is missing/);

    const badDigest = evaluate(root, { env: { ...ANDROID_ENV, TOKENLEDGER_ANDROID_SIGNING_CERT_SHA256: 'abc' }, platform: 'android' });
    assert.match(badDigest.join('\n'), /must be a SHA-256 certificate fingerprint/);

    const gradleNoSuffix = fixture({ gradle: 'applicationId = "com.jeidorf.tokenledger.mobile"' });
    try {
      assert.match(
        evaluate(gradleNoSuffix.root, { env: ANDROID_ENV, platform: 'android' }).join('\n'),
        /Android debug applicationId isolation is missing/,
      );
    } finally {
      gradleNoSuffix.cleanup();
    }
  } finally {
    cleanup();
  }
});

test('macOS 与 Windows 各自的变量清单逐项检查', () => {
  const { root, cleanup } = fixture();
  try {
    const macos = evaluate(root, { env: { ...MACOS_ENV, APPLE_TEAM_ID: '' }, platform: 'macos' });
    assert.match(macos.join('\n'), /APPLE_TEAM_ID is missing/);

    const windows = evaluate(root, { env: { ...WINDOWS_ENV, TOKENLEDGER_WINDOWS_TIMESTAMP_URL: 'http://ts' }, platform: 'windows' });
    assert.match(windows.join('\n'), /TOKENLEDGER_WINDOWS_TIMESTAMP_URL must use HTTPS/);

    const windowsFile = evaluate(root, { env: { ...WINDOWS_ENV, TOKENLEDGER_WINDOWS_CERTIFICATE_PATH: 'missing.pfx' }, platform: 'windows' });
    assert.match(windowsFile.join('\n'), /must point to a readable file/);
  } finally {
    cleanup();
  }
});

test('未知平台直接失败', () => {
  const { root, cleanup } = fixture();
  try {
    assert.match(evaluate(root, { platform: 'linux' }).join('\n'), /unsupported platform linux/);
  } finally {
    cleanup();
  }
});

test('开源发行版没有任务台账时跳过台账门禁，其余前置仍然强制', () => {
  const { root, cleanup } = fixture({ tasks: null });
  try {
    // 台账缺席不报错……
    assert.deepEqual(evaluate(root), []);
    // ……但别的缺失照报。
    assert.match(evaluate(root, { env: { ...BASE_ENV, TOKENLEDGER_SUPABASE_URL: '' } }).join('\n'), /TOKENLEDGER_SUPABASE_URL is missing/);
  } finally {
    cleanup();
  }
});

test('参数解析要求成对的 --flag value', () => {
  assert.deepEqual(parseReleaseArgs(['--channel', 'public-rc', '--platform', 'common']), {
    channel: 'public-rc',
    platform: 'common',
  });
  assert.throws(() => parseReleaseArgs(['--channel']), /invalid argument/);
  assert.throws(() => parseReleaseArgs(['channel', 'public-rc']), /invalid argument/);
});
