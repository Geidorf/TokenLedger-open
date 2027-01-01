import { expect, expectLabelFits, expectNoHorizontalOverflow, openPage, presetModelAccess, test } from './fixtures';

for (const width of [320, 340, 420, 540, 600, 860, 1280]) {
  test(`navigation labels fit at ${width}px`, async ({ page }) => {
    const en = test.info().project.name.endsWith('-en');
    await page.setViewportSize({ width, height: 880 });
    // 「接入」只在「模型接入」打开时出现；这里看的是入口最多的状态。
    await presetModelAccess(page, true);
    await openPage(page, 'dashboard', en ? '?lang=en' : '?lang=zh');
    const primary = page.getByRole('navigation', { name: en ? 'Main pages' : '主要页面导航' });
    // Counting only the controls that still render could miss an absent tab.
    for (const label of en ? ['Overview', 'Quotas', 'Ledger', 'Model access', 'Settings & cloud'] : ['概览', '额度', '账目', '接入', '设置与云端']) {
      await expect(primary.getByRole('button', { name: label, exact: true })).toBeInViewport({ ratio: 1 });
    }
    // 64px 宽的图标栏只画图标，名字留给读屏与悬停提示；其余宽度都写出来，且不被截断。
    if (width <= 600 || width > 900) for (const button of await primary.getByRole('button').all()) await expectLabelFits(button);
    for (const group of en ? ['Model access', 'Ledger'] : ['接入', '账目']) {
      await primary.getByRole('button', { name: group, exact: true }).click();
      const pages = page.getByRole('navigation', { name: en ? `${group} pages` : `${group}子页` });
      await expect(pages).toBeVisible();
      for (const button of await pages.getByRole('button').all()) await expectLabelFits(button);
    }
    const reports = page.getByRole('button', { name: en ? 'Reports' : '报告', exact: true });
    await reports.click();
    await expect(reports).toHaveAttribute('aria-current', 'page');
    await expectNoHorizontalOverflow(page);
  });
}

