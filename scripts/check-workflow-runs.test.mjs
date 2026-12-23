import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { RUN_DIRECTORIES, checkWorkflowRuns, findFoldedRuns } from './check-workflow-runs.mjs';

// 这个判据的存在理由：`run:` 的裸多行值会被 YAML 折叠成一条命令，于是后续
// 命令全部变成前一条的**参数**——YAML 合法、CI 通过、结论说谎。ci.yml 里真的
// 发生过一次：8 条门禁因此从未执行。

test('裸多行 run 会被识别，并原样报出被折叠的行', () => {
  const text = [
    'steps:',
    '  - name: Gate',
    '    run: npm run a',
    '      npm run b',
    '      node scripts/c.mjs',
  ].join('\n');
  assert.deepEqual(findFoldedRuns(text), [
    { line: 3, folded: ['npm run b', 'node scripts/c.mjs'] },
  ]);
});

test('块标量的多行命令是合法的，不报', () => {
  const text = [
    'steps:',
    '  - name: Gate',
    '    run: |',
    '      npm run a',
    '      npm run b',
    '  - name: Gate 2',
    '    run: >-',
    '      npm run c',
  ].join('\n');
  assert.deepEqual(findFoldedRuns(text), []);
});

test('同一缩进的下一个步骤不会被误当作续行', () => {
  const text = [
    'steps:',
    '  - name: Gate',
    '    run: npm run a',
    '  - name: Next',
    '    run: npm run b',
  ].join('\n');
  assert.deepEqual(findFoldedRuns(text), []);
});

test('续行后紧跟注释不会被折叠（YAML 注释在此处结束标量）', () => {
  const text = [
    'steps:',
    '  - name: Gate',
    '    run: npm run a',
    '    # 说明文字',
  ].join('\n');
  assert.deepEqual(findFoldedRuns(text), []);
});

test('空 run 值不报（那是另一类错误，交给 YAML 消费方）', () => {
  assert.deepEqual(findFoldedRuns('steps:\n  - run:\n      shell: bash\n'), []);
});

test('按目录扫描只读 .yml/.yaml（含子目录），并按文件名排序', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-runs-'));
  try {
    fs.writeFileSync(path.join(root, 'b.yml'), 'steps:\n  - run: a\n      b\n');
    fs.writeFileSync(path.join(root, 'a.yaml'), 'steps:\n  - run: a\n      b\n');
    fs.writeFileSync(path.join(root, 'notes.md'), 'steps:\n  - run: a\n      b\n');
    fs.mkdirSync(path.join(root, 'setup'));
    fs.writeFileSync(path.join(root, 'setup', 'action.yml'), 'runs:\n  steps:\n    - run: a\n        b\n');
    assert.deepEqual(
      checkWorkflowRuns(root).map((problem) => path.relative(root, problem.file).replaceAll('\\', '/')),
      ['a.yaml', 'b.yml', 'setup/action.yml'],
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('仓库里的工作流与自定义 action 当前全部合规', () => {
  for (const directory of RUN_DIRECTORIES) {
    assert.ok(fs.existsSync(path.join(process.cwd(), directory)), directory);
    assert.deepEqual(checkWorkflowRuns(path.join(process.cwd(), directory)), []);
  }
});
