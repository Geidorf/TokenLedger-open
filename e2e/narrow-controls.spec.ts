import { expect, expectLabelFits, expectNoHorizontalOverflow, openPage, presetModelAccess, test } from './fixtures';

for (const width of [340, 420, 1280]) {
  for (const language of ['zh', 'en'] as const) {
    const en = language === 'en';
    test(`窄窗口关键文字按钮不截断：${language}/${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 880 });
      // 「接入」只在「模型接入」打开时出现；这里看的是入口最多的状态。
      await presetModelAccess(page, true);
      await openPage(page, 'dashboard', `?lang=${language}`);
      const primary = page.getByRole('navigation', { name: en ? 'Main pages' : '主要页面导航' });
      const pages = page.getByRole('navigation', { name: en ? 'Ledger pages' : '账目子页' });
      const range = page.locator('[data-range-control]');
      // Enumerating visible buttons alone cannot catch a missing navigation item.
      for (const label of en ? ['Model access', 'Ledger'] : ['接入', '账目']) {
        await expectLabelFits(primary.getByRole('button', { name: label, exact: true }));
      }
      for (const group of [primary, range]) {
        for (const button of await group.getByRole('button').all()) await expectLabelFits(button);
      }
      const custom = range.getByRole('button', { name: en ? 'Custom date range' : '自定义日期范围' });
      await expect(custom).toHaveCSS('font-size', '14px');
      await custom.click();
      await expect(page.getByRole('dialog', { name: en ? 'Custom date range' : '自定义日期范围' })).toBeVisible();
      await page.keyboard.press('Escape');
      await primary.getByRole('button', { name: en ? 'Ledger' : '账目', exact: true }).click();
      for (const button of await pages.getByRole('button').all()) await expectLabelFits(button);
      const reports = pages.getByRole('button', { name: en ? 'Reports' : '报告', exact: true });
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

// 评审 V3：窗口下限 640×520 时固定区只留一行，可视内容过半；明细表右侧还有列时说出来。
test.describe('640×520 窗口', () => {
  test.use({ viewport: { width: 640, height: 520 } });

  for (const language of ['zh', 'en'] as const) {
    const en = language === 'en';
    test(`页头只占一行，数据范围与主题收进一枚按钮：${language}`, async ({ page }) => {
      await openPage(page, 'dashboard', `?lang=${language}`);
      const header = page.locator('header.app-header');
      const content = page.locator('#main-content');
      // 一行：页头不高于一个 44px 控件加上下留白；内容区从窗口上半部开始。
      expect((await header.boundingBox())!.height).toBeLessThanOrEqual(60);
      expect((await content.boundingBox())!.y).toBeLessThan(520 / 2);

      const scope = page.getByRole('group', { name: en ? 'Data scope' : '数据范围', exact: true });
      await expect(scope).toBeHidden();
      const toggle = page.getByRole('button', { name: en ? /^Data scope and theme/ : /^数据范围与主题/ });
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(scope).toBeVisible();
      const cloud = scope.getByRole('button', { name: en ? 'Cloud total' : '云端汇总' });
      await expectLabelFits(cloud);
      await expect(page.getByRole('button', { name: en ? /^Theme/ : /^主题/ })).toBeVisible();
      // 浮层不撑高页头，也不引出横向滚动。
      expect((await header.boundingBox())!.height).toBeLessThanOrEqual(60);
      await expectNoHorizontalOverflow(page);

      await cloud.click();
      await expect(cloud).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.press('Escape');
      await expect(scope).toBeHidden();
      await expect(toggle).toBeFocused();
      // 点浮层外面也收起。
      await toggle.click();
      await expect(scope).toBeVisible();
      await content.click({ position: { x: 20, y: 300 } });
      await expect(scope).toBeHidden();
    });
  }

  test('明细表右侧还有列时给出渐隐与「横向查看更多字段」，滚到头后撤掉', async ({ page }) => {
    await openPage(page, 'records', '?lang=zh');
    const shell = page.locator('.log-table-shell');
    await expect(shell).toHaveAttribute('data-more-columns', '');
    const cue = page.getByRole('button', { name: '向右查看更多字段' });
    await expect(cue).toBeVisible();
    await expectLabelFits(cue);
    const fade = () => page.locator('.log-table td:last-child').first().evaluate((cell) => getComputedStyle(cell, '::before').opacity);
    await expect.poll(fade).toBe('1');
    await cue.click();
    await expect(shell).not.toHaveAttribute('data-more-columns');
    await expect(cue).toBeHidden();
    await expect.poll(fade).toBe('0');
    await expectNoHorizontalOverflow(page);
  });
});

test('宽窗口里数据范围与主题仍排在页头右侧，没有收纳按钮', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await openPage(page, 'dashboard', '?lang=zh');
  await expect(page.getByRole('group', { name: '数据范围', exact: true })).toBeVisible();
  await expect(page.locator('.header-view-toggle')).toBeHidden();
});
