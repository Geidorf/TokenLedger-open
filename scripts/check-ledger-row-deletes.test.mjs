import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import {
  compare, findStatements, isTestFile, LEGACY_MIGRATION_LIMIT, REGISTRY_FILE, scan, stripInlineTests,
} from './check-ledger-row-deletes.mjs';

const registry = () => JSON.parse(fs.readFileSync(new URL(`../${REGISTRY_FILE}`, import.meta.url), 'utf8'));
const counts = (...pairs) => new Map(pairs.map(([file, statement, count = 1]) => [`${file}\t${statement}`, count]));
const entry = (overrides = {}) => ({
  file: 'src-tauri/src/db.rs',
  statement: "DELETE FROM token_logs WHERE tool = 'x'",
  count: 1,
  kind: 'rebuilt-in-transaction',
  reason: 'replacement rows are written first in the same transaction',
  ...overrides,
});

test('仓库现状与登记表一致，历史删行升级正好是 v2、v10、v12 三处', () => {
  assert.deepEqual(compare(scan(), registry()), []);
  const legacy = registry().entries.filter(({ kind }) => kind === 'migration-legacy');
  assert.equal(legacy.length, LEGACY_MIGRATION_LIMIT);
  assert.deepEqual(legacy.map(({ statement }) => /'(\w+)'/u.exec(statement)[1]).sort(), ['claude', 'gemini', 'zcode']);
});

test('新增的删行升级没有登记就失败，报错里写明登记方式', () => {
  const now = scan();
  now.set("src-tauri/src/db.rs\tDELETE FROM token_logs WHERE tool = 'newtool'", 1);
  const problems = compare(now, registry());
  assert.equal(problems.length, 1);
  assert.match(problems[0], /未登记的账本删行语句：src-tauri\/src\/db\.rs/u);
  assert.match(problems[0], /newtool/u);
  assert.match(problems[0], /scripts\/ledger-row-deletes\.json 登记/u);
});

test('把新的删行升级登记成「历史既有」也过不了', () => {
  const added = entry({ kind: 'migration-legacy' });
  const now = scan();
  now.set(`${added.file}\t${added.statement}`, 1);
  const problems = compare(now, { entries: [...registry().entries, added] });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /migration-legacy 只登记既有的 3 处/u);
});

test('常见的换写法都认得出来', () => {
  const found = (code) => findStatements(code).length;
  assert.equal(found('conn.execute("DELETE FROM token_logs WHERE tool = \'a\'", [])?;'), 1);
  assert.equal(found('conn.execute("delete  from\n   token_logs", [])?;'), 1);
  assert.equal(found('conn.execute("DELETE FROM main.token_logs", [])?;'), 1);
  assert.equal(found('conn.execute("DELETE FROM \\"token_logs\\"", [])?;'), 1);
  assert.equal(found('conn.execute("DELETE FROM [token_logs]", [])?;'), 1);
  assert.equal(found('conn.execute("DELETE FROM \\\n     token_logs", [])?;'), 1);
  assert.equal(found('conn.execute_batch("DROP TABLE IF EXISTS token_logs; CREATE TABLE token_logs (id)")?;'), 1);
  assert.equal(found('conn.execute_batch("ALTER TABLE token_logs RENAME TO token_logs_old")?;'), 1);
  assert.equal(found('tx.execute(r#"DELETE FROM token_logs"#, [])?; tx.execute("DELETE FROM token_logs", [])?;'), 2);
});

test('别的表、注释与测试代码不算', () => {
  assert.deepEqual(findStatements('conn.execute("DELETE FROM token_logs_archive", [])?;'), []);
  assert.deepEqual(findStatements('conn.execute("DELETE FROM local_stats_cache", [])?;'), []);
  assert.deepEqual(findStatements('// 旧版这里写的是 DELETE FROM token_logs\nfn f() {}'), []);
  assert.deepEqual(findStatements('fn f() {}\n#[cfg(test)]\nmod tests {\n  fn t() { c.execute("DELETE FROM token_logs", []); }\n}'), []);
  assert.equal(stripInlineTests('a\n#[cfg(test)]\npub(crate) mod helpers {\nb').trim(), 'a');
  // 不在文件末尾测试模块里的 cfg(test) 函数照样要登记，免得拿它当后门。
  assert.equal(findStatements('#[cfg(test)]\nfn f() { c.execute("DELETE FROM token_logs", []); }').length, 1);
  assert.ok(isTestFile('src-tauri/src/db/tests/schema_upgrade.rs'));
  assert.ok(isTestFile('src-tauri/src/pricing/repricing_tests.rs'));
  assert.ok(isTestFile('src-tauri/src/gateway/tests.rs'));
  assert.ok(!isTestFile('src-tauri/src/db.rs'));
  assert.ok(!isTestFile('src-tauri/src/contests.rs'));
});

test('登记表本身要写全，次数要对，过期的登记要删', () => {
  const one = entry();
  const now = counts([one.file, one.statement]);
  assert.deepEqual(compare(now, { entries: [one] }), []);
  assert.match(compare(now, { entries: [entry({ kind: 'whatever' })] })[0], /kind 不在取值范围内/u);
  assert.match(compare(now, { entries: [entry({ reason: 'ok' })] })[0], /缺少说明/u);
  assert.match(compare(counts([one.file, one.statement, 2]), { entries: [one] })[0], /出现 2 次，登记的是 1 次/u);
  assert.match(compare(new Map(), { entries: [one] })[0], /已经找不到/u);
  assert.match(compare(now, { entries: [one, one] })[0], /登记项重复/u);
});
