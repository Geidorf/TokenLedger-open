import type { Locator } from '@playwright/test';
import { expect, openPage, test } from './fixtures';

// 浮层碰到一起时谁在上面：对话框盖住顶栏与提示，对话框里的说明气泡盖住对话框，菜单盖住页面。

/** 目标中心点上最前面的元素是不是它自己（或它的子元素）。 */
const onTop = (target: Locator) => target.evaluate((element) => {
  const box = element.getBoundingClientRect();
  const front = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return front !== null && element.contains(front);
});

test.describe('浮层次序', () => {
  test.skip(({ locale }) => locale !== 'zh-CN', '按中文文案定位');

  for (const [width, theme] of [[640, 'dark'], [1280, 'light']] as const) {
    test(`${width}px ${theme}`, async ({ page, ipc }) => {
      await page.addInitScript((value) => localStorage.setItem('tokenledger:theme', value), theme);
      await page.setViewportSize({ width, height: 860 });
      await openPage(page, 'dashboard');
      await expect(page.locator('.metric-card').first()).toBeVisible();

      await page.locator('.dashboard-jump > button').click();
      await expect.poll(() => onTop(page.locator('.dashboard-jump-panel'))).toBe(true);
      await page.keyboard.press('Escape');

      await ipc.emit('wallpaper-updated');
      const toast = page.locator('.toast');
      await expect.poll(() => onTop(toast)).toBe(true);
      const topbar = page.locator('.app-topbar');
      expect(await onTop(topbar)).toBe(true);

      await page.locator('.usage-summary').getByRole('button', { name: /codex.*专属看板/ }).click();
      const dialog = page.getByRole('dialog', { name: /codex/i });
      await expect(dialog).toBeVisible();
      expect(await onTop(topbar)).toBe(false);
      await ipc.emit('wallpaper-updated');
      await expect(toast).toBeVisible();
      expect(await onTop(toast)).toBe(false);

      await dialog.locator('.cost-help-button').first().click();
      await expect.poll(() => onTop(page.locator('.cost-help-popover'))).toBe(true);
    });
  }
});
