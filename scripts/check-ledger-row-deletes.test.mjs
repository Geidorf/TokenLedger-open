import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import {
  compare, findStatements, isTestFile, LEGACY_MIGRATION_LIMIT, productionCode, REGISTRY_FILE, scan, testModuleRanges,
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
  assert.equal(productionCode('a\n#[cfg(test)]\npub(crate) mod helpers {\nb }\nc').replace(/\s+/gu, ' ').trim(), 'a c');
  assert.deepEqual(findStatements('/* 块注释里的 DELETE FROM token_logs\n 第二行 */ fn f() {}'), []);
  // 不在文件末尾测试模块里的 cfg(test) 函数照样要登记，免得拿它当后门。
  assert.equal(findStatements('#[cfg(test)]\nfn f() { c.execute("DELETE FROM token_logs", []); }').length, 1);
  assert.ok(isTestFile('src-tauri/src/db/tests/schema_upgrade.rs'));
  assert.ok(isTestFile('src-tauri/src/pricing/repricing_tests.rs'));
  assert.ok(isTestFile('src-tauri/src/gateway/tests.rs'));
  assert.ok(!isTestFile('src-tauri/src/db.rs'));
  assert.ok(!isTestFile('src-tauri/src/contests.rs'));
});

test('测试模块后面的生产代码照常要查：只跳过模块自己花括号以内的范围', () => {
  const statement = 'c.execute("DELETE FROM token_logs", []);';
  // 评审给的反例：已闭合的测试模块（属性单独一行）后面跟一个生产函数。
  assert.equal(findStatements(`#[cfg(test)]\nmod tests {}\nfn purge(c: &C) { ${statement} }`).length, 1);
  assert.equal(findStatements(`#[cfg(test)] mod tests { fn t() { ${statement} } }\nfn purge(c: &C) { ${statement} }`).length, 1);
  assert.equal(findStatements(`#[cfg(test)]\n#[allow(dead_code)]\npub(crate) mod helpers { fn t() { ${statement} } }\nfn purge() { ${statement} }`).length, 1);
  // 测试模块里的字符串、原始字符串、字符字面量与注释带花括号，不能让范围提前结束或一直吃到文件末尾。
  const tricky = [
    '#[cfg(test)]',
    'mod tests {',
    '    // 注释里的右花括号 }',
    '    /* 块注释 } /* 嵌套 } */ } */',
    '    const A: &str = "}}}";',
    '    const B: &str = r#"}" 还在字符串里 }"#;',
    '    const C: char = \'}\';',
    '    const D: char = \'\\\'\';',
    '    fn t<\'a>(x: &\'a str) { let _ = "\\"}"; ' + statement + ' }',
    '}',
    `fn purge(c: &C) { ${statement} }`,
    '#[cfg(test)]',
    'mod more_tests { fn t() { ' + statement + ' } }',
    `fn purge_again(c: &C) { ${statement} }`,
  ].join('\n');
  assert.equal(findStatements(tricky).length, 2);
  assert.equal(testModuleRanges(tricky).length, 2);
  // 写在字符串或注释里的 `#[cfg(test)] mod x {` 不是测试模块，后面的语句照样算。
  assert.equal(findStatements(`const S: &str = "#[cfg(test)] mod tests {";\nfn purge() { ${statement} }`).length, 1);
  assert.equal(findStatements(`// #[cfg(test)] mod tests {\nfn purge() { ${statement} }`).length, 1);
  // 右花括号配不上（文件写坏了）：不跳过，宁可多查。
  assert.equal(findStatements(`#[cfg(test)]\nmod tests { fn t() { ${statement} }`).length, 1);
  // 声明在别的文件里的测试模块没有花括号，后面的代码不受影响。
  assert.equal(findStatements(`#[cfg(test)]\nmod tests;\nfn purge() { ${statement} }`).length, 1);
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
