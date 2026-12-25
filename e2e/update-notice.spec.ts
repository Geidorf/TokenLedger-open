import { expect, expectNoHorizontalOverflow, openPage, reloadSettled, test } from './fixtures';

// 新版本提示（评审 P7）：顶栏的一枚胶囊与设置「数据与帮助 › 关于」里的一行读同一份状态。
// 开发 mock 默认演示「没有更新的版本」，这里用覆盖回包演示有新版本的样子。

const AVAILABLE = {
  enabled: true,
  currentVersion: '2.0.0',
  latestVersion: '2.1.0',
  latestIsPrerelease: false,
  updateAvailable: true,
  releaseUrl: 'https://github.com/Geidorf/TokenLedger-open/releases/tag/v2.1.0',
  lastCheckedAt: '2026-07-15T06:00:00+00:00',
  lastSucceededAt: '2026-07-15T06:00:00+00:00',
};

test.describe('新版本提示', () => {
  test('没有新版本：顶栏不多出任何东西，设置里能看到当前版本与开关', async ({ page }) => {
    await openPage(page, 'dashboard');
    await expect(page.locator('.update-notice')).toHaveCount(0);
    await openPage(page, 'settings-update');
    const about = page.locator('#settings-update');
    await expect(about).toBeVisible();
    await expect(about.getByText('版本与更新')).toBeVisible();
    await expect(about.getByRole('switch', { name: '检查新版本' })).toHaveAttribute('aria-checked', 'true');
  });

  test('有新版本：顶栏提示排在数据范围之前，「不再提醒」后消失，设置里可以恢复', async ({ page, ipc }) => {
    await ipc.override('get_update_check_status', { value: AVAILABLE });
    await openPage(page, 'dashboard');
    const header = page.locator('.app-header');
    const link = header.getByRole('link', { name: '新版本 2.1.0' });
    await expect(link).toBeVisible();
    const notice = await header.locator('.update-notice').boundingBox();
    const scope = await header.getByRole('group', { name: '数据范围' }).boundingBox();
    expect(notice!.x + notice!.width).toBeLessThanOrEqual(scope!.x);
    expect(Math.abs((notice!.y + notice!.height / 2) - (scope!.y + scope!.height / 2))).toBeLessThanOrEqual(2);

    await link.click();
    expect(await ipc.calls('open_update_release_page')).toHaveLength(1);

    await header.getByRole('button', { name: '2.1.0 这个版本不再提醒' }).click();
    await expect(header.locator('.update-notice')).toHaveCount(0);
    // 叉号跟着提示一起撤掉，焦点落到旁边的页头控件上，不掉回页面开头。
    await expect(header.locator('#header-controls button').first()).toBeFocused();

    // 收回「不再提醒」的地方在设置里；同一份状态，顶栏跟着回来。
    await page.evaluate(() => { window.location.hash = 'settings-update'; });
    const about = page.locator('#settings-update');
    await expect(about.getByRole('link', { name: '查看发布页' })).toBeVisible();
    await about.getByRole('button', { name: '恢复提醒 2.1.0' }).click();
    await expect(page.locator('.app-header .update-notice')).toBeVisible();
    await expect(about.getByRole('button', { name: '恢复提醒 2.1.0' })).toHaveCount(0);
  });

  for (const language of ['zh', 'en'] as const) {
    test(`640 宽：提示收进「数据范围与主题」菜单，按钮带圆点，页头仍是一行（${language}）`, async ({ page, ipc }) => {
      const en = language === 'en';
      await page.setViewportSize({ width: 640, height: 520 });
      await openPage(page, 'dashboard', `?lang=${language}`);
      const header = page.locator('.app-header');
      const plain = (await header.boundingBox())!.height;

      await ipc.override('get_update_check_status', { value: AVAILABLE });
      await reloadSettled(page);
      const toggle = header.locator('.header-view-toggle');
      await expect(toggle).toHaveAttribute('data-update-available', '');
      await expect(toggle).toHaveAccessibleName(en ? /a new version is available/ : /有新版本/);
      // 有没有新版本，页头高度都一样。
      expect((await header.boundingBox())!.height).toBe(plain);
      const link = header.getByRole('link', { name: en ? 'New version 2.1.0' : '新版本 2.1.0' });
      await expect(link).toBeHidden();
      await expectNoHorizontalOverflow(page);

      await toggle.click();
      await expect(link).toBeVisible();
      await expect(header.getByRole('group', { name: en ? 'Data scope' : '数据范围' })).toBeVisible();
      await expectNoHorizontalOverflow(page);

      await header.getByRole('button', { name: en ? "Don't remind me about version 2.1.0" : '2.1.0 这个版本不再提醒' }).click();
      await expect(header.locator('.update-notice')).toHaveCount(0);
      await expect(toggle).not.toHaveAttribute('data-update-available', '');
    });
  }

  test('1081–1240 宽：只留版本号，页头不折行；设置页头同样一行', async ({ page, ipc }) => {
    await ipc.override('get_update_check_status', { value: AVAILABLE });
    await page.setViewportSize({ width: 1100, height: 800 });
    await openPage(page, 'dashboard', '?lang=en');
    const header = page.locator('.app-header');
    const link = header.getByRole('link', { name: 'New version 2.1.0' });
    await expect(link).toBeVisible();
    await expect(link.locator('.update-notice-label')).toBeHidden();
    await expect(link.locator('.update-notice-version')).toHaveText('2.1.0');
    const usageHeight = (await header.boundingBox())!.height;
    await page.evaluate(() => { window.location.hash = 'settings-scan'; });
    await expect(header.getByRole('link', { name: 'New version 2.1.0' })).toBeVisible();
    expect((await header.boundingBox())!.height).toBe(usageHeight);
    await expectNoHorizontalOverflow(page);
  });

  test('关掉「检查新版本」：开关原位回应，顶栏提示随之消失', async ({ page, ipc }) => {
    await ipc.override('get_update_check_status', { value: AVAILABLE });
    await ipc.override('set_update_check_enabled', { value: { ...AVAILABLE, enabled: false } });
    await openPage(page, 'settings-update');
    await expect(page.locator('.app-header .update-notice')).toBeVisible();
    const about = page.locator('#settings-update');
    await about.getByRole('switch', { name: '检查新版本' }).click();
    await expect(about.getByRole('switch', { name: '检查新版本' })).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('.app-header .update-notice')).toHaveCount(0);
    await expect(about.getByText('没有开启检查')).toBeVisible();
    await expect(page.locator('.toast')).toHaveCount(0);
  });
});
