// Supabase CLI 的固定版本与迁移文件的列法。发布门禁、生产迁移证据、发布清单与
// `.github/actions/setup-supabase` 都读这里，升级 CLI 只改这一处。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SUPABASE_CLI_VERSION = '2.109.1';
export const MIGRATION_FILE = /^[0-9]{14}_[a-z0-9_]+\.sql$/u;
export const migrationsDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'migrations');

/** 仓库里的迁移名（不含 `.sql`），按版本号从旧到新；一条都没有时抛错。 */
export function repositoryMigrationNames(directory = migrationsDirectory) {
  const names = fs.readdirSync(directory).filter((file) => MIGRATION_FILE.test(file)).sort().map((file) => file.slice(0, -4));
  if (names.length === 0) throw new Error('repository contains no Supabase migrations');
  return names;
}
