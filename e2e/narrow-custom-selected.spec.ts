import { test, expect, openPage } from './fixtures';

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
    const overflow = await selected.evaluate(button => {
      const text = button.querySelector('span');
      if (!text?.firstChild) throw new Error('Missing visible text');
      const b = button.getBoundingClientRect();
      let left = Math.max(0, b.left), right = Math.min(window.innerWidth, b.right);
      for (let p = button.parentElement; p; p = p.parentElement) {
        const x = getComputedStyle(p).overflowX;
        if (x === 'visible') continue;
        const box = p.getBoundingClientRect();
        left = Math.max(left, box.left + p.clientLeft);
        right = Math.min(right, box.left + p.clientLeft + p.clientWidth);
      }
      const range = document.createRange();
      range.selectNodeContents(text);
      const extents = [...range.getClientRects()];
      if (!extents.length) throw new Error('No selected date text was rendered');
      return Math.max(0, ...extents.map(r => Math.max(left - r.left, r.right - right)));
    });
    expect.soft(overflow, `visible date at ${width}px`).toBeLessThanOrEqual(1);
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
