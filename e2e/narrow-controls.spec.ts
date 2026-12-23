import { expect, expectLabelFits, expectNoHorizontalOverflow, openPage, test } from './fixtures';

for (const width of [340, 420, 1280]) {
  for (const language of ['zh', 'en'] as const) {
    const en = language === 'en';
    test(`窄窗口关键文字按钮不截断：${language}/${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 880 });
      await openPage(page, 'dashboard', `?lang=${language}`);
      const primary = page.getByRole('navigation', { name: en ? 'Main pages' : '主要页面导航' });
      const usage = page.getByRole('navigation', { name: en ? 'Usage pages' : '用量子页' });
      const range = page.locator('[data-range-control]');
      // Enumerating visible buttons alone cannot catch a missing navigation item.
      for (const label of [en ? 'Routing' : '路由', en ? 'Usage' : '用量']) {
        await expectLabelFits(primary.getByRole('button', { name: label, exact: true }));
      }
      for (const group of [primary, usage, range]) {
        for (const button of await group.getByRole('button').all()) await expectLabelFits(button);
      }
      const custom = range.getByRole('button', { name: en ? 'Custom date range' : '自定义日期范围' });
      await expect(custom).toHaveCSS('font-size', '14px');
      await custom.click();
      await expect(page.getByRole('dialog', { name: en ? 'Custom date range' : '自定义日期范围' })).toBeVisible();
      await page.keyboard.press('Escape');
      const reports = usage.getByRole('button', { name: en ? 'Reports' : '报告', exact: true });
      await reports.click();
      await expect(reports).toHaveAttribute('aria-current', 'page');
      await expectNoHorizontalOverflow(page);
    });
  }
}

test('网关与模型入口长按钮在 340px 仍可读', async ({ page }) => {
  await page.setViewportSize({ width: 340, height: 880 });
  await openPage(page, 'gateway', '?lang=en');
  const copyFullSample = page.getByRole('button', { name: 'Copy full sample with token' });
  await expectLabelFits(copyFullSample);
  for (const copy of await page.locator('.mw-copy-field').getByRole('button').all()) {
    if ((await copy.innerText()).trim()) await expectLabelFits(copy);
  }
  await expectNoHorizontalOverflow(page);
  await openPage(page, 'agents', '?lang=en');
  await expectLabelFits(page.getByRole('button', { name: 'Codex model', exact: true }));
  await expectNoHorizontalOverflow(page);
  await openPage(page, 'providers', '?lang=en');
  await expectLabelFits(page.getByRole('button', { name: /^OpenAI / }).first());
  await expectNoHorizontalOverflow(page);
});

test('日期范围在 341–600px 选中自定义后换行', async ({ page }) => {
  await page.setViewportSize({ width: 341, height: 880 });
  await openPage(page, 'dashboard', '?lang=en');
  const range = page.locator('[data-range-control]');
  const custom = range.getByRole('button', { name: 'Custom date range' });
  for (const width of [341, 420, 600]) {
    await test.step(`${width}px`, async () => {
      await page.setViewportSize({ width, height: 880 });
      await expect(range).toHaveCSS('flex-wrap', 'nowrap', { timeout: 2500 });
      await expect(custom).toHaveCSS('white-space', 'nowrap');
    });
  }

  await page.setViewportSize({ width: 420, height: 880 });
  await custom.click();
  const dialog = page.getByRole('dialog', { name: 'Custom date range' });
  await dialog.getByLabel('Start date').fill('2025-12-09');
  await dialog.getByLabel('End date').fill('2026-07-05');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  const selected = range.getByRole('button', { name: /^Custom range:/ });
  await expect(selected).toHaveText(/Dec 9, 2025.*Jul 5, 2026/);
  await expect(range).toHaveCSS('flex-wrap', 'wrap');
  await expect(selected).toHaveCSS('white-space', 'normal');
  for (const width of [375, 390, 420]) {
    await page.setViewportSize({ width, height: 880 });
    await expectLabelFits(selected);
  }
});
