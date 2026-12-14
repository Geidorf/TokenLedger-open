import type { Locator } from '@playwright/test';
import { expect, expectNoHorizontalOverflow, openPage, test } from './fixtures';

// A width-only page check misses control text clipped inside a fixed-width
// flex child or a scroll strip with no visible scrollbar.
async function expectLabelFits(control: Locator) {
  await expect(control).toBeVisible();
  const overflow = await control.evaluate((node) => {
    const box = node.getBoundingClientRect();
    let left = Math.max(0, box.left);
    let right = Math.min(innerWidth, box.right);
    for (let parent: Element | null = node; parent && parent !== document.body; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowX === 'visible') continue;
      const info = parent.getBoundingClientRect();
      left = Math.max(left, info.left + parent.clientLeft);
      right = Math.min(right, info.left + parent.clientLeft + parent.clientWidth);
    }
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let worst = 0;
    while (walker.nextNode()) {
      if (!walker.currentNode.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(walker.currentNode);
      for (const rect of range.getClientRects()) {
        if (!rect.width || !rect.height) continue;
        worst = Math.max(worst, left - rect.left, rect.right - right);
      }
    }
    return worst;
  });
  expect.soft(overflow, `clipped text: ${await control.textContent()}`).toBeLessThanOrEqual(1);
}

for (const width of [320, 340, 420, 540, 600, 860, 1280]) {
  test(`navigation labels fit at ${width}px`, async ({ page }) => {
    const en = test.info().project.name.endsWith('-en');
    await page.setViewportSize({ width, height: 880 });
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

