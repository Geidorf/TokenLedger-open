import { test, expect, expectLabelFits, openPage } from './fixtures';

test('selected long custom date remains readable in a narrow window', async ({ page }) => {
  const en = test.info().project.name.endsWith('-en');
  const dialogName = en ? 'Custom date range' : '自定义日期范围';
  await page.setViewportSize({ width: 420, height: 880 });
  await openPage(page, 'dashboard', en ? '?lang=en' : '?lang=zh');
  const range = page.locator('[data-range-control]');
  const custom = range.getByRole('button', { name: dialogName });
  await expect(custom).toBeInViewport({ ratio: 0.99 });
  await custom.click();
  const dialog = page.getByRole('dialog', { name: dialogName });
  await dialog.getByLabel(en ? 'Start date' : '开始日期').fill('2025-12-09');
  await dialog.getByLabel(en ? 'End date' : '结束日期').fill('2026-07-05');
  await dialog.getByRole('button', { name: en ? 'Apply' : '应用' }).click();
  const selected = range.getByRole('button', { name: en ? /^Custom range:/ : /^自定义范围：/ });
  await expect(selected).toHaveText(en ? /Dec 9, 2025.*Jul 5, 2026/ : /2025.*12.*9.*2026.*7.*5/);
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  for (const width of [320, 340, 375, 390, 420, 600]) {
    await page.setViewportSize({ width, height: 880 });
    await expect(selected).toHaveText(/2025/);
    await expectLabelFits(selected, `${width}px`);
  }
  await selected.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(selected).toBeFocused();
  const today = range.getByRole('button', { name: en ? 'Today' : '今日', exact: true });
  await today.click();
  await expect(today).toHaveAttribute('aria-pressed', 'true');
  await expect(custom).toHaveAttribute('aria-pressed', 'false');
  await expect(custom).toBeInViewport({ ratio: 0.99 });
});
