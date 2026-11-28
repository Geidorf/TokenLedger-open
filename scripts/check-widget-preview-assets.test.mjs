// `check-widget-preview-assets.mjs` 的判据测试。
//
// 这条判据守的是「Play 商店与桌面选择器里显示的预览图」：PNG 与 targetCell 比例必须一致，
// 布局里的 src 必须指向同一个 drawable，布局还必须带 contentDescription（无障碍）。
// 它此前没有测试——改坏一次只会表现为「预览被拉伸」，而这个问题只在真机桌面上看得出来。

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

import { evaluateWidgetPreviews } from './check-widget-preview-assets.mjs';

const PROVIDER = 'token_ledger_widget_info.xml';
const RES = ['apps', 'android', 'app', 'src', 'main', 'res'];

/** 造一个最小的合法 PNG（IHDR 里写宽高，其余数据不重要）。 */
function png(width, height) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'latin1');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  ihdr.writeUInt8(8, 16); // bit depth
  ihdr.writeUInt8(6, 17); // RGBA
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32 ? zlib.crc32(ihdr.subarray(4, 21)) : 0, 0);
  return Buffer.concat([signature, ihdr, crc]);
}

function providerXml({ image = '@drawable/ic_preview', layout = '@layout/widget_preview_layout', width = 400, height = 200, note = '' } = {}) {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"',
    `    android:previewImage="${image}"`,
    `    android:previewLayout="${layout}"`,
    `    android:targetCellWidth="${width}"`,
    `    android:targetCellHeight="${height}" />`,
    note,
  ].join('\n');
}

function layoutXml({ src = '@drawable/ic_preview', description = 'android:contentDescription="@string/widget_preview"' } = {}) {
  return [
    '<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"',
    `    ${description}>`,
    `    <ImageView android:src="${src}" />`,
    '</LinearLayout>',
  ].join('\n');
}

function fixture({ provider = providerXml(), layout = layoutXml(), image = png(400, 200), skip = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenledger-widget-'));
  const write = (relative, content) => {
    if (skip.includes(relative)) return;
    const full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };
  write(path.join(...RES, 'xml', PROVIDER), provider);
  write(path.join(...RES, 'layout', 'widget_preview_layout.xml'), layout);
  write(path.join(...RES, 'drawable', 'ic_preview.png'), image);
  return { root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('对齐时没有失败项，并给出可打印的摘要', () => {
  const { root, cleanup } = fixture();
  try {
    const { failures, passed } = evaluateWidgetPreviews(root, [PROVIDER]);
    assert.deepEqual(failures, []);
    assert.deepEqual(passed, [`${PROVIDER} -> ic_preview.png (400×200) / widget_preview_layout.xml`]);
  } finally {
    cleanup();
  }
});

test('provider 文件缺失时报出来，而不是静默跳过', () => {
  const { root, cleanup } = fixture({ skip: [path.join(...RES, 'xml', PROVIDER)] });
  try {
    assert.match(evaluateWidgetPreviews(root, [PROVIDER]).failures.join('\n'), /缺少文件/);
  } finally {
    cleanup();
  }
});

test('缺少 android:previewImage / previewLayout / targetCell 都要报', () => {
  const { root, cleanup } = fixture({ provider: '<appwidget-provider />' });
  try {
    const report = evaluateWidgetPreviews(root, [PROVIDER]).failures.join('\n');
    assert.match(report, /缺少 android:previewImage/);
    assert.match(report, /缺少 android:previewLayout/);
    assert.match(report, /缺少 android:targetCellWidth/);
    assert.match(report, /缺少 android:targetCellHeight/);
  } finally {
    cleanup();
  }
});

test('资源引用不是 @drawable/ 或 @layout/ 时报非法', () => {
  const { root, cleanup } = fixture({
    provider: providerXml({ image: '@string/ic_preview', layout: '@drawable/widget_preview_layout' }),
  });
  try {
    const report = evaluateWidgetPreviews(root, [PROVIDER]).failures.join('\n');
    assert.match(report, /的 drawable 资源引用非法：@string\/ic_preview/);
    assert.match(report, /的 layout 资源引用非法：@drawable\/widget_preview_layout/);
  } finally {
    cleanup();
  }
});

test('PNG 比例与 targetCell 不一致时报出具体尺寸', () => {
  const { root, cleanup } = fixture({ image: png(400, 400) });
  try {
    assert.match(
      evaluateWidgetPreviews(root, [PROVIDER]).failures.join('\n'),
      /比例 400×400 不匹配 targetCell 400×200/,
    );
  } finally {
    cleanup();
  }
});

test('PNG 不是真 PNG（例如被改成 JPEG）时不算通过', () => {
  const { root, cleanup } = fixture({ image: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]) });
  try {
    assert.match(evaluateWidgetPreviews(root, [PROVIDER]).failures.join('\n'), /不是有效 PNG/);
  } finally {
    cleanup();
  }
});

test('布局里的 src 与 provider 的 previewImage 必须一致', () => {
  const { root, cleanup } = fixture({ layout: layoutXml({ src: '@drawable/ic_other' }) });
  try {
    assert.match(evaluateWidgetPreviews(root, [PROVIDER]).failures.join('\n'), /指向了不同的 previewImage/);
  } finally {
    cleanup();
  }
});

test('布局缺少 contentDescription 时报无障碍缺口', () => {
  const { root, cleanup } = fixture({ layout: layoutXml({ description: '' }) });
  try {
    assert.match(evaluateWidgetPreviews(root, [PROVIDER]).failures.join('\n'), /缺少预览图 contentDescription/);
  } finally {
    cleanup();
  }
});

test('provider 里残留「previewImage 暂缺」过期说明时报错', () => {
  const { root, cleanup } = fixture({ provider: providerXml({ note: '<!-- previewImage 暂缺 -->' }) });
  try {
    assert.match(evaluateWidgetPreviews(root, [PROVIDER]).failures.join('\n'), /仍保留“previewImage 暂缺”过期说明/);
  } finally {
    cleanup();
  }
});
