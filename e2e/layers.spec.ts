import type { Locator } from '@playwright/test';
import { expect, openPage, test } from './fixtures';

// 浮层碰到一起时谁在上面：对话框盖住侧栏与提示，对话框里的说明气泡盖住对话框，菜单盖住页面。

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
      await expect(page.locator('.stage-number')).toBeVisible();

      await page.keyboard.press('Control+k');
      const palette = page.getByRole('dialog', { name: '搜索或跳转' });
      await expect.poll(() => onTop(palette)).toBe(true);
      await page.keyboard.press('Escape');
      await expect(palette).toHaveCount(0);

      await ipc.emit('wallpaper-updated');
      const toast = page.locator('.toast');
      await expect.poll(() => onTop(toast)).toBe(true);
      const sidebar = page.locator('.app-sidebar');
      expect(await onTop(sidebar)).toBe(true);

      await page.locator('.usage-split').getByRole('button', { name: /Codex.*专属看板/ }).click();
      const dialog = page.getByRole('dialog', { name: /codex/i });
      await expect(dialog).toBeVisible();
      expect(await onTop(sidebar)).toBe(false);
      await ipc.emit('wallpaper-updated');
      await expect(toast).toBeVisible();
      expect(await onTop(toast)).toBe(false);

      await dialog.locator('.cost-help-button').first().click();
      await expect.poll(() => onTop(page.locator('.cost-help-popover'))).toBe(true);
    });
  }
});
