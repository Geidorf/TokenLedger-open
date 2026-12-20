// 列出 APK（zip）内的条目与体积分组，用于人工核对产物完整性。
// 用法：node scripts/list-apk-entries.mjs <apk>
import path from 'node:path';
import { readApkEntries } from './apk-zip-entries.mjs';

const file = process.argv[2];
if (!file) {
  console.error('用法：node scripts/list-apk-entries.mjs <apk>');
  process.exit(2);
}

const groups = new Map();
let total = 0;
let entryCount = 0;
for (const entry of readApkEntries(file)) {
  entryCount += 1;
  const key = entry.name.split('/')[0] || '(root)';
  groups.set(key, (groups.get(key) || 0) + entry.compSize);
  total += entry.compSize;
}

console.log(`${path.basename(file)}  entries=${entryCount}  compressed=${(total / 1048576).toFixed(2)} MB`);
for (const [k, v] of [...groups].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${k.padEnd(24)} ${(v / 1048576).toFixed(2)} MB`);
}
