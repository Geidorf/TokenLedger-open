import type { Page } from '@playwright/test';
import { expect, openPage, test } from './fixtures';

// 少量整页视觉基线，作为后续信息架构与视觉改版的安全网。基线只在 Linux Chromium
// 中文项目上生成与比对（见 playwright.config.ts）；改版有意改变画面时用
// `npm run test:e2e:update` 重新生成并在 PR 里说明。
//
// `ready` 列出每张图必须先出现的内容：main 在懒加载的页面就绪前就已存在，网络空闲也不代表
// 数据已经画出来，少等一样就可能把加载中的空壳当成画面。
const DASHBOARD_READY = ['[data-testid="overview-total"]', '.stage-plot svg', '.usage-split-pick'];
const RECORDS_READY = ['.logs-panel tbody tr'];
const GATEWAY_READY = ['.mw-gateway-stack .mw-catalog li', '.mw-gateway-stack .mw-table tbody tr'];
const SHOTS: readonly { name: string; hash: string; width: number; query?: string; ready: readonly string[]; prepare?: (page: Page) => Promise<void> }[] = [
  { name: 'dashboard-1280', hash: 'dashboard', width: 1280, ready: DASHBOARD_READY },
  { name: 'records-1280', hash: 'records', width: 1280, ready: RECORDS_READY },
  { name: 'gateway-1280', hash: 'gateway', width: 1280, ready: GATEWAY_READY },
  { name: 'settings-1280', hash: 'settings-scan', width: 1280, ready: ['#settings-scan .settings-section-title'] },
  { name: 'dashboard-420', hash: 'dashboard', width: 420, ready: DASHBOARD_READY },
  // 英文界面：新电脑的引导清单（`?lang=en` 与设置里选 English 等价）。首次使用不再自动弹出对话框，
  // 本机日志由 App 自己读完，所以从右下角点开，第一步已经完成。
  {
    name: 'onboarding-en-1280', hash: 'dashboard', width: 1280, query: '?fresh=1&lang=en', ready: ['[role="dialog"] li.is-done'],
    prepare: async (page) => { await page.getByRole('region', { name: 'Getting started' }).getByRole('button', { name: /1\/4 steps done/ }).click(); },
  },
  { name: 'routing-en-1280', hash: 'routing', width: 1280, query: '?lang=en', ready: ['main .mw-group', 'main .rs-card figure'] },
  { name: 'gateway-en-1280', hash: 'gateway', width: 1280, query: '?lang=en', ready: GATEWAY_READY },
  { name: 'records-en-1280', hash: 'records', width: 1280, query: '?lang=en', ready: RECORDS_READY },
];

test.describe('视觉基线', () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== 'chromium-zh' || process.platform !== 'linux', '基线只在 Linux Chromium 中文项目上比对');
  });

  for (const { name, hash, width, query, ready, prepare } of SHOTS) {
    test(name, async ({ page }) => {
      await page.setViewportSize({ width, height: 860 });
      // 关掉数字滚动与图表入场动画，截图只反映稳定画面。
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await openPage(page, hash, query);
      await prepare?.(page);
      for (const selector of ready) await expect(page.locator(selector).first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`${name}.png`);
    });
  }
});
