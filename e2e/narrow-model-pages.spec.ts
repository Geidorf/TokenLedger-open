import { expect, openPage, test } from './fixtures';

// 手机宽度下「Agent」与「供应商」两页的控件各占各的位置（桌面窗口最窄 640，更窄只出现在 Web 与 WebView）。
test.use({ viewport: { width: 360, height: 800 } });

test('Agent 页的模型选择器不压在名称上', async ({ page }) => {
  await openPage(page, 'agents');
  const row = page.locator('.mw-agent').first();
  await expect(row).toBeVisible();
  const title = (await row.locator('.mw-row-title').boundingBox())!;
  const picker = (await row.locator('.mw-value-btn').boundingBox())!;
  expect(picker.y).toBeGreaterThanOrEqual(title.y + title.height);
});

test('供应商页的添加按钮图标完整，探活说明有足够宽度', async ({ page }) => {
  await openPage(page, 'providers');
  const add = page.getByRole('button', { name: '添加供应商' }).first();
  await expect(add).toBeVisible();
  expect((await add.locator('svg').boundingBox())!.width).toBeGreaterThanOrEqual(14);
  expect((await page.locator('.mw-probe-text').boundingBox())!.width).toBeGreaterThan(200);
});

test('640px 的明细表里模型名不会挤成一两个字一行', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 860 });
  await openPage(page, 'records');
  const model = page.locator('.log-desktop-context .table-model-link').first();
  await expect(model).toBeVisible();
  expect((await model.boundingBox())!.width).toBeGreaterThanOrEqual(120);
});
