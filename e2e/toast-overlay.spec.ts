import type { Locator, Page } from '@playwright/test';
import { expect, openPage, test } from './fixtures';

// 提示浮在内容上：出现时内容不动，也不挡住正在用的控件。

async function boxOf(target: Locator) {
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  return box!;
}

async function expectContentStays(page: Page, trigger: () => Promise<void>) {
  const content = page.locator('#main-content');
  const before = await boxOf(content);
  await trigger();
  await expect(page.locator('.toast')).toBeVisible();
  expect(await boxOf(content)).toEqual(before);
}

for (const width of [640, 1280]) {
  test(`${width}px：提示不推动内容，且留在窗口内`, async ({ page, ipc }) => {
    await page.setViewportSize({ width, height: 860 });
    await openPage(page, 'dashboard');
    await expect(page.locator('.metric-card').first()).toBeVisible();
    await expect(page.locator('.toast-region')).toHaveAttribute('aria-live', 'polite');
    await expectContentStays(page, () => ipc.emit('wallpaper-updated'));
    await expect(page.locator('.toast-region')).toHaveAttribute('data-edge', 'bottom');
    const toast = await boxOf(page.locator('.toast'));
    expect(toast.x).toBeGreaterThanOrEqual(0);
    expect(toast.x + toast.width).toBeLessThanOrEqual(width);
    expect(toast.y + toast.height).toBeLessThanOrEqual(860);
  });
}

test('刚按下的控件在右下角时，提示换到上方，不盖住它', async ({ page, ipc }) => {
  await openPage(page, 'dashboard');
  // 取概览右缘的「数据来源」说明按钮：压矮窗口后它正好落在提示平时停靠的位置。
  const scan = page.getByRole('main').getByRole('button', { name: '看板数据来源与快照' });
  await expect(scan).toBeVisible();
  // 把窗口压矮，让这个右侧按钮正好落在提示平时停靠的位置。
  const { y, height } = await boxOf(scan);
  await page.setViewportSize({ width: 1280, height: Math.ceil(y + height + 30) });
  await scan.evaluate((node) => node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  await expectContentStays(page, () => ipc.emit('wallpaper-updated'));
  await expect(page.locator('.toast-region')).toHaveAttribute('data-edge', 'top');
  const toast = await boxOf(page.locator('.toast'));
  const control = await boxOf(scan);
  expect(toast.y + toast.height).toBeLessThanOrEqual(control.y);
});
