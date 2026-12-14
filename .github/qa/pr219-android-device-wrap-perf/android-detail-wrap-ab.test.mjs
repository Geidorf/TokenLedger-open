import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkedStats, judge, launcherRecoveryPoint, visibleRows } from './android-detail-wrap-ab.mjs';
const pkg = 'com.jeidorf.tokenledger.mobile.qa';
const long = 'MacBook-Pro-remote-build-agent-production';
const node = (attrs) => '<node ' + Object.entries(attrs).map(([k, v]) => k + '="' + v + '"').join(' ') + '/>';
const gfx = 'Total frames rendered: 160\nJanky frames: 8 (5.00%)\n50th percentile: 10ms\n90th percentile: 14ms\n95th percentile: 15ms\n99th percentile: 20ms\n';

test('visible original times survive Compose grouping and reject unrelated or clipped UI', () => {
  const xml = [
    node({ text: 'codex · gpt-5, 12:42 · ' + long + ', 输入 132K', package: pkg, 'visible-to-user': 'true' }),
    node({ 'content-desc': '打开小时聚合记录, 12:25 · ' + long, package: pkg }),
    node({ text: '12:08 · ' + long, package: 'not.qa' }),
    node({ text: '11:51 · ' + long, package: pkg, 'visible-to-user': 'false' }),
    node({ text: '11:34 · MacBook-Pro', package: pkg }),
    node({ text: '11:17 · MacBook-Pro…', package: pkg }),
    node({ text: '11:00 · ' + long + '...', package: pkg }),
  ].join('\n');
  assert.deepEqual(visibleRows(xml, 'requests-long-identities'), [0, 1]);
  assert.deepEqual(visibleRows(xml, 'requests'), [4]);
});

test('faithful scroll sample must have fresh row movement and usable timing', () => {
  assert.deepEqual(checkedStats(gfx, [2, 3], [11, 12]), {
    totalFrames: 160, jankyFrames: 8, jankyPercent: 5, p50Ms: 10, p90Ms: 14, p95Ms: 15,
    p99Ms: 20, rowAdvance: 9, jankPct: 5
  });
  assert.throws(() => checkedStats(gfx, [], [12, 13]), /anchors/u);
  assert.throws(() => checkedStats(gfx, [3, 4], [8, 9]), /forward scroll/u);
  assert.throws(() => checkedStats(gfx, [200, 201], [237, 238]), /list end/u);
  assert.throws(() => checkedStats(gfx.replace(': 160', ': 99'), [1, 2], [13, 14]), /gfxinfo/u);
  assert.throws(() => checkedStats(gfx.replace('Janky frames: 8', 'Janky frames: 180'), [1, 2], [13, 14]), /gfxinfo/u);
  assert.throws(() => checkedStats('does not render', [1, 2], [13, 14]), /gfxinfo/u);
});

const metric = (p95Ms = 16, jankPct = 5, rowAdvance = 17) => ({ p95Ms, jankPct, rowAdvance });
const pairs = (candidate, baseline = () => metric()) =>
  Array.from({ length: 4 }, (_, i) => ({ A: baseline(i), B: candidate(i) }));

test('4 comparable matched pairs: no detected regression, repeatable and noisy cases distinguishable', () => {
  assert.equal(judge(pairs(() => metric(17.9, 7.9))).verdict, 'no-detected-regression');
  assert.equal(judge(pairs((i) => metric(i < 3 ? 20 : 16))).verdict, 'regression');
  assert.equal(judge(pairs((i) => metric(16, i < 3 ? 9 : 5))).verdict, 'regression');
  assert.equal(judge(pairs((i) => metric(i < 2 ? 20 : 16))).verdict, 'inconclusive');
  assert.equal(judge(pairs(() => metric(), (i) => metric(i > 0 ? 16 : 26))).verdict, 'inconclusive');
  assert.equal(judge(pairs(() => metric(16, 5, 9))).verdict, 'inconclusive');
  assert.throws(() => judge(pairs(() => metric()).slice(0, 3)), /4/u);
});

test('only the exact system Pixel Launcher ANR is recoverable, once before baseline smoke', () => {
  const title = node({ text: "Pixel Launcher isn't responding", package: 'android',
    class: 'android.widget.TextView', 'resource-id': 'android:id/alertTitle' });
  const close = node({ text: 'Close app', package: 'android', class: 'android.widget.Button',
    'resource-id': 'android:id/aerr_close', bounds: '[51,818][728,914]', enabled: 'true', clickable: 'true' });
  const wait = node({ text: 'Wait', package: 'android', class: 'android.widget.Button',
    'resource-id': 'android:id/aerr_wait', enabled: 'true', clickable: 'true' });
  const exact = title + close + wait;
  const baseline = { smoke: true, font: 1, fixture: 'requests', pair: 0, label: 'A' };
  assert.deepEqual(launcherRecoveryPoint(exact, baseline), { x: 389, y: 866 });
  assert.deepEqual(launcherRecoveryPoint(exact.replace("isn't", 'isn&apos;t'), baseline), { x: 389, y: 866 });
  for (const override of [{ smoke: false }, { font: 2 }, { fixture: 'requests-long-identities' }, { pair: 1 }, { label: 'B' }]) {
    assert.equal(launcherRecoveryPoint(exact, { ...baseline, ...override }), null);
  }
  for (const other of [
    exact.replace('Pixel Launcher', 'TokenLedger QA'), exact.replace('Pixel Launcher', 'System UI'),
    exact.replace('android:id/alertTitle', 'inapp:id/alertTitle'), title + close,
    exact + close, exact + node({ package: pkg }), exact.replace('[728,914]', '[781,914]'),
    exact.replace('[51,818]', '[731,818]'), exact.replace('enabled="true"', 'enabled="false"'),
  ]) assert.equal(launcherRecoveryPoint(other, baseline), null);
});
