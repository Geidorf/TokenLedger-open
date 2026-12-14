// Isolated TokenLedger QA, based on the repository's gfxinfo parser. Not a release test.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { median, parseGfxinfo, parseScreenSize } from './android-perf-probe.mjs';

const PACKAGE = 'com.jeidorf.tokenledger.mobile.qa';
const ACTIVITY = 'com.jeidorf.tokenledger.mobile.PerfProbeActivity';
const AVD = 'perf';
const SWIPES = 12;
const PAIRS = 4;
const ROWS = 240;
const LABELS = {
  requests: ['MacBook-Pro', 'Windows-Workstation'],
  'requests-long-identities': ['MacBook-Pro-remote-build-agent-production'],
};
const TIMES = new Map(Array.from({ length: ROWS }, (_, index) => {
  const minutes = ((12 * 60 + 42 - 17 * index) % 1440 + 1440) % 1440;
  const pad = (n) => String(n).padStart(2, '0');
  return [pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60), index];
}));

function visibleNodes(xml) {
  return Array.from(xml.matchAll(/<node\s[^>]+>/gu), (node) =>
    Object.fromEntries(Array.from(node[0].matchAll(/([\w-]+)="([^"]*)"/gu), (attr) => [attr[1], attr[2]]))
  ).filter((a) => a['visible-to-user'] !== 'false');
}
function ownsWindow(xml) {
  return visibleNodes(xml)[0]?.package === PACKAGE;
}

export function launcherRecoveryPoint(xml, context) {
  if (!context.smoke || context.font !== 1 || context.fixture !== 'requests' ||
    context.pair !== 0 || context.label !== 'A') return null;
  const nodes = visibleNodes(xml);
  if (nodes.length === 0 || !nodes.every((n) => n.package === 'android')) return null;
  const title = nodes.filter((n) => n['resource-id'] === 'android:id/alertTitle');
  if (title.length !== 1 || title[0].class !== 'android.widget.TextView' ||
    title[0].text?.replace(/&apos;|&#39;/gu, "'") !== "Pixel Launcher isn't responding") return null;
  const button = (id, label) => nodes.filter((n) => n['resource-id'] === id &&
    n.class === 'android.widget.Button' && n.text === label && n.clickable === 'true' && n.enabled === 'true');
  const close = button('android:id/aerr_close', 'Close app');
  if (close.length !== 1 || button('android:id/aerr_wait', 'Wait').length !== 1) return null;
  const bounds = close[0].bounds?.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/u);
  if (!bounds) return null;
  const [x1, y1, x2, y2] = bounds.slice(1).map(Number);
  if (x1 >= x2 || y1 >= y2 || x2 > 780 || y2 > 1688) return null;
  return { x: Math.floor((x1 + x2) / 2), y: Math.floor((y1 + y2) / 2) };
}

export function visibleRows(xml, fixture) {
  const ids = new Set();
  for (const a of visibleNodes(xml)) {
    if (a.package !== PACKAGE) continue;
    for (const text of [a.text, a['content-desc']]) {
      if (!text) continue;
      for (const match of text.matchAll(/(?:^|[,\s])(\d{2}:\d{2})\s*·\s*([^,]+)/gu)) {
        const index = TIMES.get(match[1]);
        if (index !== undefined && LABELS[fixture].includes(match[2].trim())) ids.add(index);
      }
    }
  }
  return [...ids].sort((a, b) => a - b);
}

export function checkedStats(raw, before, after) {
  const m = parseGfxinfo(raw);
  assert(before.length > 0 && after.length > 0, 'No on-screen fixture row anchors');
  const rowAdvance = after[0] - before[0];
  assert(rowAdvance >= 8 && after.at(-1) < ROWS - 2, 'Not enough measured forward scroll, or reached list end');
  assert(m.totalFrames >= 100 && m.p95Ms > 0 && m.jankyFrames >= 0 &&
    m.jankyFrames !== null && m.jankyFrames <= m.totalFrames, 'Missing/invalid gfxinfo data');
  return { ...m, rowAdvance, jankPct: 100 * m.jankyFrames / m.totalFrames };
}

export function judge(pairs) {
  assert.equal(pairs.length, PAIRS);
  const samples = pairs.map(({ A, B }) => ({
    p95LimitMs: Math.max(2, A.p95Ms / 10),
    p95DeltaMs: B.p95Ms - A.p95Ms,
    jankDeltaPp: B.jankPct - A.jankPct,
    rowComparable: Math.abs(B.rowAdvance - A.rowAdvance) <= Math.max(3, A.rowAdvance / 4),
  }));
  const bp = pairs.map(({ A }) => A.p95Ms);
  const bj = pairs.map(({ A }) => A.jankPct);
  const range = (v) => Math.max(...v) - Math.min(...v);
  const stable = range(bp) <= Math.max(6, median(bp) / 5) && range(bj) <= 7;
  const comparable = samples.every((r) => r.rowComparable);
  const breaches = samples.filter((r) => r.p95DeltaMs > r.p95LimitMs || r.jankDeltaPp > 3).length;
  const p95Repeated = samples.filter((r) => r.p95DeltaMs > r.p95LimitMs).length >= 3;
  const jankRepeated = samples.filter((r) => r.jankDeltaPp > 3).length >= 3;
  const verdict = !stable || !comparable ? 'inconclusive'
    : p95Repeated || jankRepeated ? 'regression' : breaches <= 1 ? 'no-detected-regression' : 'inconclusive';
  return {
    verdict, stable, comparable, samples,
    medianPairedP95DeltaMs: median(samples.map((r) => r.p95DeltaMs)),
    medianPairedJankDeltaPp: median(samples.map((r) => r.jankDeltaPp)),
  };
}

const rest = (ms) => new Promise((r) => setTimeout(r, ms));
const digest = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function launch(command, args, timeout = 15_000) {
  const r = spawnSync(command, args, { encoding: 'utf8', timeout, maxBuffer: 4 * 1024 * 1024 });
  assert.equal(r.status, 0, command + ' ' + args.join(' ') + '\n' + (r.error ?? r.stderr ?? r.stdout));
  return r.stdout;
}

async function run([serial, baseApk, candidateApk, outDir, mode = '--full', ...extra]) {
  assert((mode === '--full' || mode === '--smoke') && !extra.length, 'Choose one phase');
  const smoke = mode === '--smoke';
  const pairCount = smoke ? 1 : PAIRS;
  assert(process.env.TOKENLEDGER_PERF_DISPOSABLE_AVD === AVD && /^emulator-\d+$/u.test(serial ?? '') &&
    baseApk && candidateApk && outDir, 'Explicit perf AVD/token and two APKs/output folder required');
  fs.mkdirSync(outDir, { recursive: false });
  const write = (name, value) => fs.writeFileSync(path.join(outDir, name), value);
  const adb = (args, timeout) => launch('adb', ['-s', serial, ...args], timeout);
  const shell = (...args) => adb(['shell', ...args]);
  assert.equal(adb(['emu', 'avd', 'name']).split(/\r?\n/u)[0], AVD);
  assert.equal(shell('getprop', 'ro.kernel.qemu').trim(), '1');
  assert.equal(shell('getprop', 'ro.build.version.sdk').trim(), '34');

  const apkanalyzer = process.env.APKANALYZER ??
    path.join(process.env.ANDROID_HOME ?? '', 'cmdline-tools/latest/bin/apkanalyzer');
  const apk = { A: baseApk, B: candidateApk };
  const manifest = (property, filename) => launch(apkanalyzer, ['manifest', property, filename], 30_000).trim();
  for (const file of Object.values(apk)) {
    assert.equal(manifest('application-id', file), PACKAGE);
    assert.equal(manifest('debuggable', file), 'true');
  }
  assert.equal(manifest('version-code', baseApk), manifest('version-code', candidateApk));
  const sha256 = { A: digest(baseApk), B: digest(candidateApk) };
  assert.notEqual(sha256.A, sha256.B);
  assert.deepEqual(parseScreenSize(shell('wm', 'size')), { width: 780, height: 1688 });
  assert.equal(Number(shell('wm', 'density').trim().match(/(\d+)$/u)?.[1]), 320);

  const cases = [];
  const results = () => write('summary.json', JSON.stringify({
    sha256, api: 34, avd: AVD, portrait: '390×844dp', renderer: shell('getprop', 'ro.hardware.egl').trim(),
    mode: smoke ? 'smoke' : 'full', pairsPerCase: pairCount, rows: ROWS, swipes: SWIPES, cases,
  }, null, 2) + '\n');
  // Permanent settings are never touched on a physical device, personal emulator, or production package.
  const swipe = () => shell('input', 'swipe', '390', '1200', '390', '640', '320');
  const readWindow = (name) => {
    const file = '/sdcard/tokenledger-identity-perf-' + name + '.xml';
    shell('rm', '-f', file);
    assert(shell('uiautomator', 'dump', file).includes(file), 'No fresh emulator UI hierarchy');
    const xml = shell('cat', file);
    write(name + '.xml', xml);
    return xml;
  };

  for (const font of [1, 2]) {
    shell('settings', 'put', 'system', 'font_scale', font.toFixed(1));
    await rest(1100);
    const settingsFont = Number(shell('settings', 'get', 'system', 'font_scale').trim());
    assert.equal(settingsFont, font, 'Actual emulator guest font setting did not change');
    for (const fixture of Object.keys(LABELS)) {
      if (smoke && ((font === 1) !== (fixture === 'requests'))) continue;
      const pairs = [];
      const current = { font, settingsFont, fixture, pairs };
      cases.push(current);
      for (let pair = 0; pair < pairCount; pair++) {
        // AB BA BA AB: pair position and installed order balanced, same emulator.
        const order = pair === 0 || pair === 3 ? ['A', 'B'] : ['B', 'A'];
        const sample = {};
        for (const label of order) {
          const name = [font, fixture, pair + 1, label].join('-');
          assert.match(adb(['install', '-r', '-g', apk[label]], 60_000), /Success/u);
          const prepare = async (attempt) => {
            const start = shell('am', 'start', '-W', '-S', '-n', PACKAGE + '/' + ACTIVITY, '--es', 'screen', fixture);
            write(attempt + '-start.txt', start);
            assert.match(start, /^Status:\s+ok\s*$/mu);
            assert(start.includes(ACTIVITY));
            await rest(1100);
            const pid = shell('pidof', PACKAGE).trim();
            assert.match(pid, /^\d+$/u);
            const actual = adb(['logcat', '--pid=' + pid, '-d', '-s', 'LedgerIdentityQa:I']);
            write(attempt + '-viewport.txt', actual);
            assert(actual.includes('screen=' + fixture + ' widthDp=390 fontScale=' + font.toFixed(1)),
              'Actual Activity did not observe supplied font/viewport/fixture');
            const launchWindow = readWindow(attempt + '-launch');
            if (!ownsWindow(launchWindow)) return launchWindow;
            for (let i = 0; i < 3; i++) { swipe(); await rest(230); }
            return readWindow(attempt + '-warmed');
          };
          let beforeWindow = await prepare(name);
          const recovery = launcherRecoveryPoint(beforeWindow, { smoke, font, fixture, pair, label });
          if (recovery) {
            // One known launcher ANR on this fresh CI AVD, before any frame counter reset.
            // Never close app under test, unknown windows, or any dialog in measured samples.
            write(name + '-launcher-recovery.json', JSON.stringify({
              dialog: 'Pixel Launcher ANR', button: 'android:id/aerr_close', ...recovery
            }) + '\n');
            shell('input', 'tap', String(recovery.x), String(recovery.y));
            await rest(700);
            beforeWindow = await prepare(name + '-launcher-retry');
          }
          assert(ownsWindow(beforeWindow), 'QA Activity window absent before measurement; see preserved launch/warmed XML');
          write(name + '-before.xml', beforeWindow);
          const before = visibleRows(beforeWindow, fixture);
          assert(before.length > 0 && before[0] < 40, 'Expected fixture rows before frame collection');
          shell('dumpsys', 'gfxinfo', PACKAGE, 'reset');
          for (let i = 0; i < SWIPES; i++) { swipe(); await rest(230); }
          await rest(650);
          const raw = shell('dumpsys', 'gfxinfo', PACKAGE);
          write(name + '-gfxinfo.txt', raw);
          const afterWindow = readWindow(name + '-after');
          assert(ownsWindow(afterWindow), 'Foreground left QA Activity during measured scroll; see after XML');
          const after = visibleRows(afterWindow, fixture);
          sample[label] = checkedStats(raw, before, after);
          sample[label].before = before;
          sample[label].after = after;
        }
        pairs.push(sample);
        results();
      }
      current.gate = smoke ? { verdict: 'smoke-data-only' } : judge(pairs);
      results();
      console.log(fixture, font, JSON.stringify(current.gate));
    }
  }
  assert.equal(cases.length, smoke ? 2 : 4);
  const grades = cases.map((c) => c.gate.verdict);
  process.exitCode = grades.includes('regression') ? 1 : grades.includes('inconclusive') ? 2 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).catch((error) => { console.error(error); process.exitCode = 2; });
}
