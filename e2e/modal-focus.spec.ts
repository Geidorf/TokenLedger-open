import type { Locator, Page } from '@playwright/test';
import { expect, openPage, test } from './fixtures';

/**
 * 四个业务弹窗的入场、退场动画与焦点：正常与「减少动态效果」两种系统设置下各走一遍。
 *
 * 单元测试的 jsdom 不跑动画也不实现 Tab，这里用真实浏览器守住：四个弹窗共用同一组入场、退场动画，
 * 焦点归还不依赖动画，后台刷新不抢走焦点。
 */
interface DialogCase {
  name: string;
  hash: string;
  opener: (page: Page) => Promise<Locator>;
  close: string;
  /** 遮罩与面板；战报的 `role="dialog"` 在遮罩上。 */
  overlay: string;
  surface: string;
}

const CASES: DialogCase[] = [
  {
    name: '专属看板', hash: 'dashboard', close: '关闭专属看板',
    opener: async (page) => page.locator('.usage-summary').getByRole('button', { name: /Codex.*专属看板/ }),
    overlay: '.modal-overlay', surface: '.entity-dashboard-modal',
  },
  {
    name: '战报分享', hash: 'dashboard', close: '关闭弹窗',
    opener: async (page) => page.locator('.share-card-toggle'),
    overlay: '.share-modal-backdrop', surface: '.share-modal-surface',
  },
  {
    name: '额度来源显示', hash: 'dashboard', close: '关闭额度来源显示',
    // 入口在「编辑布局」的工具条里（卡片管理只留编辑布局一个入口）。
    opener: async (page) => {
      await page.getByRole('button', { name: '编辑布局' }).click();
      return page.getByRole('button', { name: '额度来源…' });
    },
    overlay: '.modal-overlay', surface: '.dashboard-preferences-dialog',
  },
  {
    name: '模型价格导入', hash: 'settings-pricing', close: '关闭',
    opener: async (page) => {
      await page.locator('.settings-pricing-disclosure').click();
      return page.locator('.price-import-button').first();
    },
    overlay: '.models-dev-overlay', surface: '.models-dev-dialog',
  },
];

const animation = (target: Locator) => target.evaluate((element) => {
  const style = getComputedStyle(element);
  return { name: style.animationName, seconds: Number.parseFloat(style.animationDuration) };
});

test.describe('业务弹窗：入场动画与焦点', () => {
  test.skip(({ locale }) => locale !== 'zh-CN', '按中文文案定位');

  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    for (const item of CASES) {
      test(`${item.name}（${reducedMotion}）`, async ({ page, ipc }) => {
        await page.emulateMedia({ reducedMotion });
        await openPage(page, item.hash);
        const opener = await item.opener(page);
        await opener.focus();
        await page.keyboard.press('Enter');

        const dialog = page.getByRole('dialog');
        const close = dialog.getByRole('button', { name: item.close, exact: true });
        await expect(close).toBeFocused();

        const overlay = await animation(page.locator(item.overlay));
        const surface = await animation(page.locator(item.surface));
        expect(overlay.name).toBe('tl-enter-fade');
        expect(surface.name).toBe('tl-enter-scale');
        if (reducedMotion === 'reduce') {
          expect(overlay.seconds).toBeLessThanOrEqual(0.001);
          expect(surface.seconds).toBeLessThanOrEqual(0.001);
        } else {
          const token = (name: string) => page.evaluate(
            (key) => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(key)) / 1000, name);
          expect(overlay.seconds).toBeCloseTo(await token('--motion-pop'));
          expect(surface.seconds).toBeCloseTo(await token('--motion-modal'));
        }

        // 从关闭按钮往回走一步仍在弹窗里；后台刷新后还在原处，再往前一步回到关闭按钮。
        await expect(page.locator('[role="dialog"][aria-busy="true"]')).toHaveCount(0);
        await page.keyboard.press('Shift+Tab');
        await expect(close).not.toBeFocused();
        const previous = dialog.locator(':focus');
        await expect(previous).toHaveCount(1);
        const calls = (await ipc.calls()).length;
        await ipc.emit('stats-updated');
        await expect.poll(async () => (await ipc.calls()).length).toBeGreaterThan(calls);
        await expect(previous).toHaveCount(1);
        await expect(close).not.toBeFocused();
        await page.keyboard.press('Tab');
        await expect(close).toBeFocused();

        // 关闭：真节点立刻卸载、焦点立刻归还；留下一份不可交互的副本播完退场再移除。
        // 「减少动态效果」下不留副本。副本只存在一百多毫秒，用变更观察器记下它出现过。
        await page.evaluate(() => {
          const seen = { count: 0 };
          (window as unknown as { __leaving: typeof seen }).__leaving = seen;
          new MutationObserver((records) => {
            for (const record of records) {
              for (const node of record.addedNodes) {
                if (node instanceof Element && node.matches('[data-leaving]')) seen.count += 1;
              }
            }
          }).observe(document.body, { childList: true, subtree: true });
        });
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(opener).toBeFocused();
        const leaving = () => page.evaluate(() => (window as unknown as { __leaving: { count: number } }).__leaving.count);
        if (reducedMotion === 'reduce') expect(await leaving()).toBe(0);
        else await expect.poll(leaving).toBeGreaterThan(0);
        await expect(page.locator('[data-leaving]')).toHaveCount(0);
      });
    }
  }
});
