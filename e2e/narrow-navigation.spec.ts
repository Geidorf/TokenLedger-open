import { expect, expectLabelFits, expectNoHorizontalOverflow, openPage, presetModelAccess, test } from './fixtures';

for (const width of [320, 340, 420, 540, 600, 860, 1280]) {
  test(`navigation labels fit at ${width}px`, async ({ page }) => {
    const en = test.info().project.name.endsWith('-en');
    await page.setViewportSize({ width, height: 880 });
    // 一级分段只在「模型接入」打开时出现；这里看的是分段最挤的状态。
    await presetModelAccess(page, true);
    await openPage(page, 'dashboard', en ? '?lang=en' : '?lang=zh');
    const primary = page.getByRole('navigation', { name: en ? 'Main pages' : '主要页面导航' });
    const usage = page.getByRole('navigation', { name: en ? 'Usage pages' : '用量子页' });
    // Counting only the controls that still render could miss an absent tab.
    for (const label of [en ? 'Routing' : '路由', en ? 'Usage' : '用量']) {
      await expect(primary.getByRole('button', { name: label, exact: true })).toBeVisible();
    }
    for (const group of [primary, usage]) {
      for (const button of await group.getByRole('button').all()) await expectLabelFits(button);
    }
    const reports = usage.getByRole('button', { name: en ? 'Reports' : '报告', exact: true });
    await reports.click();
    await expect(reports).toHaveAttribute('aria-current', 'page');
    await expectNoHorizontalOverflow(page);
  });
}

