import type { Locator } from '@playwright/test';
import { expect, expectNoHorizontalOverflow, openPage, test } from './fixtures';

const sizes = [[340, 880], [420, 860], [1200, 800], [1280, 860]] as const;

async function expectCompleteControl(button: Locator) {
  // Inspect before any action can auto-scroll the selected target into view.
  await expect(button).toBeInViewport({ ratio: 0.98 });
  await expect.poll(async () => button.evaluate(node => {
    const { left, top, width, height } = node.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    return width >= 44 && height >= 44 && node.scrollWidth <= node.clientWidth + 1 && !!hit && node.contains(hit);
  }), { message: 'The full date control must stay readable and accept clicks' }).toBe(true);
}

for (const [width, height] of sizes) {
  test('readable overview controls and request rows at ' + width, async ({ page }) => {
    const en = test.info().project.name.endsWith('-en');
    const presets = en ? ['Today', 'Week', 'Month', 'Year', 'All'] : ['今日', '本周', '本月', '今年', '总计'];
    const dialogName = en ? 'Custom date range' : '自定义日期范围';
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openPage(page, 'dashboard', en ? '?lang=en' : '?lang=zh');
    await page.evaluate(() => document.fonts.ready);

    const range = page.locator('[data-range-control]');
    const preset = (name: string) => range.getByRole('button', { name, exact: true });
    const custom = preset(dialogName);
    await expect(range).toHaveCSS('flex-wrap', 'nowrap');
    const controls = [...presets, dialogName].map(preset);
    for (const control of controls) await expectCompleteControl(control);
    for (const control of controls) await expect(control).toHaveCSS('font-size', '14px');

    await preset(presets[1]).click();
    await expect(preset(presets[1])).toHaveAttribute('aria-pressed', 'true');
    await custom.click();
    const dialog = page.getByRole('dialog', { name: dialogName });
    await dialog.getByLabel(en ? 'Start date' : '开始日期').fill('2025-12-09');
    await dialog.getByLabel(en ? 'End date' : '结束日期').fill('2026-07-05');
    await dialog.getByRole('button', { name: en ? 'Apply' : '应用' }).click();
    const selected = range.getByRole('button', { name: en ? /^Custom range:/ : /^自定义范围：/ });
    await expect(selected).toHaveText(en ? /Dec 9, 2025.*Jul 5, 2026/ : /2025.*12.*9.*2026.*7.*5/);
    await expect(selected).toHaveAttribute('aria-pressed', 'true');
    if (width <= 600) await expect(range).toHaveCSS('flex-wrap', 'wrap');
    for (const control of [...presets.map(preset), selected]) await expectCompleteControl(control);

    await selected.click();
    await expect(dialog.getByLabel(en ? 'Start date' : '开始日期')).toHaveValue('2025-12-09');
    await page.keyboard.press('Escape');
    await expect(selected).toBeFocused();
    await preset(presets[0]).click();
    await expect(range).toHaveCSS('flex-wrap', 'nowrap');

    await page.getByRole('navigation', { name: en ? 'Main pages' : '主要页面导航' }).getByRole('button', { name: en ? 'Ledger' : '账目', exact: true }).click();
    const requests = page.getByRole('navigation', { name: en ? 'Ledger pages' : '账目子页' }).getByRole('button', { name: en ? 'Records' : '明细', exact: true });
    await expect(requests).toHaveAttribute('aria-current', 'page');
    const table = page.locator('#detail-log-table .log-table');
    await expect(table).toBeVisible();
    await expect(table).toHaveCSS('font-size', '14px');
    if (en) await expect(table).not.toHaveCSS('font-family', /Noto Sans CJK SC/);
    else await expect(table).toHaveCSS('font-family', /PingFang SC.*Microsoft YaHei UI.*Noto Sans CJK SC/);
    const first = table.locator('tbody tr').first();
    const model = first.getByRole('button', { name: 'gpt-5-codex', exact: true });
    await model.scrollIntoViewIfNeeded();
    await expect(model).toBeInViewport({ ratio: 0.98 });
    await expect(model).toHaveCSS('font-size', '13px');
    if (width <= 600) {
      const summary = first.locator('.log-mobile-summary');
      const value = summary.getByText('357,800', { exact: true });
      await expect(value).toHaveCSS('font-size', '14px');
      await expect(summary.locator('time')).toHaveCSS('font-size', '11px');
      await expect(summary.getByText('≈$5.95', { exact: true })).toBeInViewport({ ratio: 0.98 });
      await expect(value).toBeInViewport({ ratio: 0.98 });
    } else {
      const input = first.getByRole('cell', { name: '210,800', exact: true });
      const output = first.getByRole('cell', { name: '147,000', exact: true });
      await expect(input).toHaveCSS('font-size', '14px');
      await expect(input).toBeInViewport({ ratio: 0.98 });
      await expect(output).toBeInViewport({ ratio: 0.98 });
      await expect(first.getByRole('cell', { name: '≈$5.95', exact: true })).toBeInViewport({ ratio: 0.98 });
    }
    const disclosure = first.locator('.log-detail-toggle');
    await disclosure.click();
    await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    await expect(table.locator('.log-detail-row')).toBeVisible();
    if (width <= 600) {
      const scrollable = page.locator('#detail-log-table');
      const start = await scrollable.evaluate(element => element.scrollLeft);
      await page.getByRole('button', { name: en ? 'Scroll right for more columns' : '向右查看更多字段' }).click();
      await expect.poll(() => scrollable.evaluate(element => element.scrollLeft)).toBeGreaterThan(start);
    }
    await expectNoHorizontalOverflow(page);
  });
}
