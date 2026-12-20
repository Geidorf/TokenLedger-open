// 从 APK（zip）中提取 .dex 文件，用于核对编译进包的实际配置值。
// 用法：node scripts/extract-apk-dex.mjs <apk> <outDir>
import fs from 'node:fs';
import path from 'node:path';
import { readApkEntries } from './apk-zip-entries.mjs';

const [apk, outDir] = process.argv.slice(2);
if (!apk || !outDir) {
  console.error('用法：node scripts/extract-apk-dex.mjs <apk> <outDir>');
  process.exit(2);
}

fs.mkdirSync(outDir, { recursive: true });
for (const entry of readApkEntries(apk)) {
  if (!entry.name.endsWith('.dex')) continue;
  const dest = path.join(outDir, path.basename(entry.name));
  fs.writeFileSync(dest, entry.data);
  console.log(`extracted ${path.basename(entry.name)} ${entry.data.length} bytes`);
}
