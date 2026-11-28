// 正式发布的前置判据：tag 必须等于 `v<package.json version>`、checkout 必须干净、
// 客户端发布环境不得出现 service role 密钥、三个平台各自的签名材料必须齐全。
//
// 这条判据在发布流水线里是**阻断性**的：它失败就意味着不能发。此前它没有测试，而且整个文件是
// 「import 即执行」的脚本——无法被引用、无法在临时目录上演练。
//
// 现在拆成「库 + CLI」：`evaluateReleaseReadiness({...})` 接受注入的 `env`、`root`、`runGit`，
// 返回失败清单；CLI 只负责解析参数、打印与退出码。这样发布前置规则可以在测试里逐条演练，
// 而不必真的准备一套签名材料。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertAllowedSupabaseClientKey } from './supabase-client-key.mjs';
import { assertReleaseLedgerForChannel } from './m10-public-rc-exit.mjs';

export const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ANDROID_APPLICATION_ID = 'com.jeidorf.tokenledger.mobile';

function defaultRunGit(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

/**
 * 检查一次正式发布的前置条件。
 *
 * 返回 `{ failures }`：空数组表示可以发布；每项是可打印的英文说明（沿用原脚本的输出语言，
 * 因为发布流水线日志与 runbook 都按这些字符串检索）。
 */
export function evaluateReleaseReadiness({
  channel,
  platform,
  env = process.env,
  root = DEFAULT_ROOT,
  runGit = defaultRunGit,
} = {}) {
  const failures = [];
  const fail = (message) => failures.push(message);

  const requireValue = (name) => {
    const value = env[name]?.trim();
    if (!value) {
      fail(`required release variable ${name} is missing`);
      return '';
    }
    return value;
  };
  const requireExactValue = (name) => {
    const value = env[name];
    if (typeof value !== 'string' || value.length === 0) {
      fail(`required release variable ${name} is missing`);
      return '';
    }
    return value;
  };
  const requireFile = (name) => {
    const value = requireValue(name);
    if (!value) return '';
    if (!fs.statSync(path.resolve(root, value), { throwIfNoEntry: false })?.isFile()) {
      fail(`${name} must point to a readable file`);
      return '';
    }
    return value;
  };
  const readFile = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

  const assertPublicConfiguration = () => {
    const rawUrl = requireValue('TOKENLEDGER_SUPABASE_URL');
    if (rawUrl) {
      let parsed;
      try {
        parsed = new URL(rawUrl);
      } catch {
        fail('TOKENLEDGER_SUPABASE_URL must be an HTTPS production endpoint');
      }
      if (parsed && (parsed.protocol !== 'https:' || !parsed.hostname)) {
        fail('TOKENLEDGER_SUPABASE_URL must be an HTTPS production endpoint');
      }
    }
    const key = requireExactValue('TOKENLEDGER_SUPABASE_PUBLISHABLE_KEY');
    if (key) {
      try {
        assertAllowedSupabaseClientKey(key, 'TOKENLEDGER_SUPABASE_PUBLISHABLE_KEY');
      } catch (error) {
        fail(error instanceof Error ? error.message : String(error));
      }
    }
    for (const forbidden of [
      'SUPABASE_SERVICE_ROLE_KEY',
      'TOKENLEDGER_SUPABASE_SERVICE_ROLE_KEY',
      'TOKENLEDGER_SUPABASE_SECRET_KEY',
    ]) {
      if (env[forbidden]?.trim()) {
        fail(`${forbidden} must not be present in a client release job`);
      }
    }
  };

  const assertRepositoryState = () => {
    let version;
    try {
      version = JSON.parse(readFile('package.json')).version;
    } catch {
      fail('repository version missing in package.json');
      return;
    }
    if (!version) {
      fail('repository version missing in package.json');
      return;
    }
    // 正式发布只能由 tag 驱动：tag 必须存在且等于 v<package.json version>。
    // GitHub Actions 里由 GITHUB_REF_NAME 提供；本地演练需显式设置
    // TOKENLEDGER_RELEASE_TAG，缺失即失败，而不是静默放过。
    const tag = env.GITHUB_REF_NAME || env.TOKENLEDGER_RELEASE_TAG;
    if (tag !== `v${version}`) {
      fail(
        `release tag must be v${version}; got ${tag || '<missing>'}`
          + ' (set TOKENLEDGER_RELEASE_TAG when running outside GitHub Actions)',
      );
    }
    let commit = '';
    try {
      commit = runGit(['rev-parse', 'HEAD'], root);
    } catch {
      commit = '';
    }
    if (!/^[0-9a-f]{40}$/.test(commit)) {
      fail('release source commit could not be resolved');
    }
    let dirty = '';
    try {
      dirty = runGit(['status', '--porcelain', '--untracked-files=normal'], root);
    } catch {
      dirty = '';
    }
    if (dirty) {
      fail('formal release checkout must be clean');
    }
  };

  const assertAndroid = () => {
    requireFile('TOKENLEDGER_ANDROID_KEYSTORE_PATH');
    for (const name of [
      'TOKENLEDGER_ANDROID_KEYSTORE_PASSWORD',
      'TOKENLEDGER_ANDROID_KEY_ALIAS',
      'TOKENLEDGER_ANDROID_KEY_PASSWORD',
    ]) {
      requireValue(name);
    }
    const raw = requireValue('TOKENLEDGER_ANDROID_SIGNING_CERT_SHA256');
    if (raw) {
      const expectedDigest = raw.replace(/^sha256:/i, '').replaceAll(':', '').toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(expectedDigest)) {
        fail('TOKENLEDGER_ANDROID_SIGNING_CERT_SHA256 must be a SHA-256 certificate fingerprint');
      }
    }
    let gradle = '';
    try {
      gradle = readFile('apps/android/app/build.gradle.kts');
    } catch {
      fail('Android build script is missing');
    }
    if (gradle) {
      if (!gradle.includes(`applicationId = "${ANDROID_APPLICATION_ID}"`)) {
        fail('production Android applicationId changed unexpectedly');
      }
      if (!gradle.includes('applicationIdSuffix = ".debug"')) {
        fail('Android debug applicationId isolation is missing');
      }
    }
  };

  const assertMacos = () => {
    for (const name of [
      'APPLE_CERTIFICATE',
      'APPLE_CERTIFICATE_PASSWORD',
      'APPLE_SIGNING_IDENTITY',
      'APPLE_ID',
      'APPLE_PASSWORD',
      'APPLE_TEAM_ID',
    ]) {
      requireValue(name);
    }
  };

  const assertWindows = () => {
    requireFile('TOKENLEDGER_WINDOWS_CERTIFICATE_PATH');
    for (const name of [
      'TOKENLEDGER_WINDOWS_CERTIFICATE_PASSWORD',
      'TOKENLEDGER_WINDOWS_SIGNING_IDENTITY',
    ]) {
      requireValue(name);
    }
    const raw = requireValue('TOKENLEDGER_WINDOWS_TIMESTAMP_URL');
    if (raw) {
      let parsed;
      try {
        parsed = new URL(raw);
      } catch {
        fail('TOKENLEDGER_WINDOWS_TIMESTAMP_URL must use HTTPS');
      }
      if (parsed && parsed.protocol !== 'https:') {
        fail('TOKENLEDGER_WINDOWS_TIMESTAMP_URL must use HTTPS');
      }
    }
  };

  if (!channel || !platform) {
    fail('--channel and --platform are required');
    return { failures };
  }

  assertRepositoryState();

  // 闭源发行版读任务台账；开源发行版不发布台账，缺席时跳过台账门禁，其余前置仍然强制。
  const tasksPath = path.join(root, 'docs', 'TASKS.md');
  if (fs.existsSync(tasksPath)) {
    const archivePath = path.join(root, 'docs', 'TASKS-archive.md');
    try {
      failures.push(
        ...assertReleaseLedgerForChannel(
          channel,
          fs.readFileSync(tasksPath, 'utf8'),
          fs.existsSync(archivePath) ? fs.readFileSync(archivePath, 'utf8') : null,
        ),
      );
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }
  }

  assertPublicConfiguration();

  if (platform === 'android') assertAndroid();
  else if (platform === 'macos') assertMacos();
  else if (platform === 'windows') assertWindows();
  else if (platform !== 'common') fail(`unsupported platform ${platform}`);

  return { failures };
}

export function parseReleaseArgs(args) {
  const options = new Map();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (!flag?.startsWith('--') || value === undefined) {
      throw new Error(`invalid argument ${flag ?? '<missing>'}`);
    }
    options.set(flag.slice(2), value);
  }
  return { channel: options.get('channel'), platform: options.get('platform') };
}

function main() {
  let parsed;
  try {
    parsed = parseReleaseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`Formal release blocked: ${error.message}`);
    process.exit(1);
  }
  const { failures } = evaluateReleaseReadiness(parsed);
  if (failures.length > 0) {
    console.error(`Formal release blocked: ${failures[0]}`);
    for (const extra of failures.slice(1)) console.error(`  - ${extra}`);
    process.exit(1);
  }
  console.log(`${parsed.channel} ${parsed.platform} release prerequisites are complete.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
