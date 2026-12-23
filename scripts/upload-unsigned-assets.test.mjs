import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const script = path.join(root, 'scripts/upload-unsigned-assets.sh');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'unsigned-assets-'));
test.after(() => fs.rmSync(directory, { recursive: true, force: true }));

// 桩 gh：记下参数；GH_RELEASE 为空表示 release 不存在，否则就是 isPrerelease 的取值。
fs.writeFileSync(path.join(directory, 'gh'), `#!/usr/bin/env bash
echo "$*" >> "$GH_TRACE"
if [ "$1 $2" = "release view" ]; then
  [ -n "$GH_RELEASE" ] || exit 1
  case "$*" in *--json*) echo "$GH_RELEASE" ;; esac
fi
`, { mode: 0o755 });
const asset = path.join(directory, 'app one.dmg');
fs.writeFileSync(asset, 'dmg');

function upload(release, files = [asset]) {
  const trace = path.join(directory, 'trace');
  fs.rmSync(trace, { force: true });
  const { status, stdout, stderr } = spawnSync('bash', [script, 'v9.9.9', ...files], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${directory}${path.delimiter}${process.env.PATH}`, GH_TRACE: trace, GH_RELEASE: release, GITHUB_REPOSITORY: 'o/r' },
  });
  const calls = fs.existsSync(trace) ? fs.readFileSync(trace, 'utf8').trim().split('\n') : [];
  return { status, output: stdout + stderr, uploads: calls.filter((call) => call.startsWith('release upload')) };
}

const options = { skip: process.platform === 'win32' ? '工作流在 Git Bash 里跑，本机测试只在有 bash 的系统上执行' : false };

test('pre-release 照常上传', options, () => {
  const { status, output, uploads } = upload('true');
  assert.equal(status, 0, output);
  assert.deepEqual(uploads, [`release upload v9.9.9 --repo o/r ${asset} --clobber`]);
});

test('正式发行版拒绝，查询结果异常也拒绝', options, () => {
  for (const release of ['false', 'null']) {
    const { status, output, uploads } = upload(release);
    assert.equal(status, 1);
    assert.match(output, /not a pre-release; refusing/u);
    assert.deepEqual(uploads, []);
  }
});

test('release 不存在时不上传也不失败', options, () => {
  const { status, output, uploads } = upload('');
  assert.equal(status, 0);
  assert.match(output, /does not exist/u);
  assert.deepEqual(uploads, []);
});

test('没有文件、通配符没匹配到时失败', options, () => {
  assert.equal(upload('true', []).status, 1);
  const { status, uploads } = upload('true', [path.join(directory, '*.zip')]);
  assert.equal(status, 1);
  assert.deepEqual(uploads, []);
});

test('Windows 检出也保持 LF，否则 bash 跑不起来', () => {
  const { stdout } = spawnSync('git', ['check-attr', 'eol', 'scripts/upload-unsigned-assets.sh'], { cwd: root, encoding: 'utf8' });
  assert.match(stdout, /eol: lf/u);
});

test('只有这个脚本往 release 挂未签名产物，三个工作流都用它', () => {
  for (const name of ['unsigned-macos-dmg.yml', 'unsigned-windows-installer.yml', 'unsigned-linux-packages.yml']) {
    const workflow = fs.readFileSync(path.join(root, '.github/workflows', name), 'utf8');
    assert.match(workflow, /run: bash scripts\/upload-unsigned-assets\.sh "\$RELEASE_TAG" /u, name);
    assert.doesNotMatch(workflow, /gh release (?:upload|create|edit)/u, name);
  }
});
