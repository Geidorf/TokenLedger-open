import type { Page } from '@playwright/test';
import { expandOverview, expect, openPage, test } from './fixtures';

/**
 * 正式版的样式策略。
 *
 * 开发服务器没有 CSP，而打包后 Tauri 会往 style-src 里加 nonce，浏览器随即忽略 'unsafe-inline'：
 * 字符串 HTML 里的 `<style>` 与 `style="…"` 全部失效。月报 PDF 没样式、图表提示粘成一团都是这么来的，
 * 开发时看不出来。这里把同样的策略加到已打开的页面上再走一遍；被拦的样式会写进控制台错误，
 * 由公共夹具判失败。
 */
async function applyPackagedStylePolicy(page: Page) {
  await page.evaluate(() => {
    const meta = document.createElement('meta');
    meta.httpEquiv = 'Content-Security-Policy';
    meta.content = "style-src 'self' 'unsafe-inline' 'nonce-1'";
    document.head.append(meta);
  });
}

test.describe('正式版的样式策略下', () => {
  test('报告打印成 PDF 时带版式，每日图有柱子', async ({ page }) => {
    await page.addInitScript(() => { window.print = () => undefined; });
    await openPage(page, 'reports');
    await expect(page.getByRole('region', { name: '按 Agent' })).toBeVisible();
    await applyPackagedStylePolicy(page);
    await page.getByRole('button', { name: 'PDF', exact: true }).click();

    const report = page.frameLocator('iframe[aria-hidden="true"]');
    await expect(report.locator('.kpi-grid')).toHaveCSS('display', 'grid');
    await expect(report.locator('.rank-bar').first()).toHaveCSS('height', '3px');
    await expect(report.locator('.day-bars')).toHaveCSS('height', '120px');
    await expect(report.locator('.day-bars rect')).toHaveCount(7);
    await expect(report.locator('.day-bars rect').first()).toHaveCSS('fill', 'rgb(79, 70, 229)');
  });

  test('概览主图换时间段、读数都不靠内联样式', async ({ page }) => {
    await openPage(page, 'dashboard');
    await expect(page.getByTestId('overview-total')).toBeVisible();
    // 开发服务器把懒加载组件的样式表写成 <style>（正式版是 <link>），等它们到齐再加策略。
    await page.waitForLoadState('networkidle');
    await applyPackagedStylePolicy(page);
    await page.locator('[data-range-control]').getByRole('button').nth(2).click();
    await expect(page.locator('.period-stepper')).toContainText(/2026年7月|July 2026/);
    const plot = page.locator('.stage-plot');
    await plot.hover({ position: { x: 100, y: 90 } });
    await expect(page.locator('.stage-tip')).toHaveCSS('opacity', '1');
    await expect(page.locator('.stage-tip')).not.toHaveCSS('transform', 'none');
  });

  for (const width of [1280, 640]) {
    test(`概览趋势图的悬浮提示名字与数值分开，不超出图表（宽 ${width}）`, async ({ page }) => {
      await page.setViewportSize({ width, height: 860 });
      await expandOverview(page);
      await openPage(page, 'dashboard');
      const chart = page.locator('[role="img"]:has(canvas)').first();
      await chart.scrollIntoViewIfNeeded();
      await applyPackagedStylePolicy(page);
      const box = (await chart.boundingBox())!;
      for (const at of [0.2, 0.5, 0.95]) {
        await page.mouse.move(box.x + box.width * at, box.y + box.height * 0.5, { steps: 3 });
        const tip = chart.locator('.chart-tooltip');
        await expect(tip.locator('.chart-tip-row').first()).toHaveCSS('display', 'flex');
        await expect.poll(async () => {
          const inner = (await tip.boundingBox())!;
          return inner.x >= box.x - 1 && inner.y >= box.y - 1
            && inner.x + inner.width <= box.x + box.width + 1 && inner.y + inner.height <= box.y + box.height + 1;
        }, { message: `悬停在 ${at} 处时提示应完整留在图表内` }).toBe(true);
      }
    });
  }
});
