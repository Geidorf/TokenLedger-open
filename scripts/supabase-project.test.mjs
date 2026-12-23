import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { collectFiles } from './collect-files.mjs';
import { SUPABASE_CLI_VERSION, repositoryMigrationNames } from './supabase-project.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

test('迁移按版本号排序，忽略不合命名的文件，空目录报错', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'supabase-migrations-'));
  try {
    assert.throws(() => repositoryMigrationNames(directory), /no Supabase migrations/u);
    for (const name of ['20260102000000_b.sql', '20260101000000_a.sql', 'README.md', '2026_x.sql', '20260103000000_C.sql']) fs.writeFileSync(path.join(directory, name), '');
    assert.deepEqual(repositoryMigrationNames(directory), ['20260101000000_a', '20260102000000_b']);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('固定的 CLI 版本只写在一处，文档里的安装命令与它一致', () => {
  const versions = (file) => [...fs.readFileSync(file, 'utf8').matchAll(/supabase@([\d.]+\d)|CLI\s*固定\s*([\d.]+\d)/gu)].map((match) => match[1] ?? match[2]);
  const documented = versions(path.join(root, 'supabase/README.md'));
  assert.ok(documented.length > 0);
  assert.deepEqual([...new Set(documented)], [SUPABASE_CLI_VERSION]);

  const workflows = collectFiles(path.join(root, '.github'), { accept: (name) => name.endsWith('.yml'), skipDir: () => false });
  const installers = workflows.filter((file) => fs.readFileSync(file, 'utf8').includes('uses: supabase/setup-cli'));
  assert.deepEqual(installers.map((file) => path.relative(root, file).split(path.sep).join('/')), ['.github/actions/setup-supabase/action.yml']);
  assert.match(fs.readFileSync(installers[0], 'utf8'), /import\('\.\/scripts\/supabase-project\.mjs'\)/u);
});
