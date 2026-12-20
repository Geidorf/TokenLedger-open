// 跨端版本一致性判据：package.json 是唯一权威，其余文件必须与它逐字一致。
//
// 为什么不用"比较后自动改"的方式：版本提升是**显式发布步骤**（`npm run release:bump`），
// 这条判据只负责在合并/发布前发现不一致——自动改会把「忘了升版」变成「悄悄升了一半」。
//
// 拆成「库 + CLI」两部分是为了可测：`evaluateVersions(root)` 接受任意根目录，
// 测试可以在临时目录里造出各种不一致而不碰真实仓库。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/**
 * 检查 `root` 下的跨端版本一致性。
 *
 * 返回 `{ version, failures }`：`failures` 为空表示一致；非空时每一项都是可直接打印的
 * 「标签: 期望 vs 实际」。
 */
export function evaluateVersions(root = DEFAULT_ROOT) {
  const failures = [];
  const fail = (message) => failures.push(message);
  const readText = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
  const readJson = (relativePath) => JSON.parse(readText(relativePath));
  const expectEqual = (label, actual, expected) => {
    if (actual !== expected) fail(`${label}: expected ${expected}, got ${actual}`);
  };
  const matchVersion = (relativePath, pattern, label) => {
    const match = readText(relativePath).match(pattern);
    if (!match) {
      fail(`${label}: version field was not found`);
      return null;
    }
    return match[1];
  };

  const packageJson = readJson('package.json');
  const packageLock = readJson('package-lock.json');
  const version = packageJson.version;

  if (!SEMVER.test(version ?? '')) {
    fail(`package.json version must be semantic, got ${version}`);
  }
  expectEqual('package-lock root version', packageLock.version, version);
  expectEqual('package-lock packages[""].version', packageLock.packages?.['']?.version, version);
  expectEqual(
    'src-tauri/Cargo.toml version',
    matchVersion('src-tauri/Cargo.toml', /^version\s*=\s*"([^"]+)"/m, 'Cargo.toml'),
    version,
  );
  expectEqual(
    'src-tauri/Cargo.lock package version',
    matchVersion('src-tauri/Cargo.lock', /\[\[package\]\]\r?\nname = "tokenledger"\r?\nversion = "([^"]+)"/, 'Cargo.lock'),
    version,
  );
  expectEqual('tauri.conf.json version', readJson('src-tauri/tauri.conf.json').version, version);
  expectEqual('tauri.legacy.conf.json version', readJson('src-tauri/tauri.legacy.conf.json').version, version);

  // Android 不写死版本：它必须从根 package.json 读，且产物名带版本号（否则不同版本的安装包同名）。
  const androidGradle = readText('apps/android/app/build.gradle.kts');
  if (!androidGradle.includes('val appVersion = readPackageVersion()')) {
    fail('Android build must read versionName from the root package.json');
  }
  if (!androidGradle.includes('versionName = appVersion')) {
    fail('Android build must assign versionName from appVersion');
  }
  if (!androidGradle.includes('TokenLedger_Android_${appVersion}_debug.apk')) {
    fail('Android debug build must produce a versioned APK name');
  }

  return { version, failures };
}

function main() {
  const { version, failures } = evaluateVersions();
  if (failures.length > 0) {
    console.error('Version check failed:');
    for (const item of failures) console.error(`- ${item}`);
    process.exit(1);
  }
  console.log(`Version check passed: ${version}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
