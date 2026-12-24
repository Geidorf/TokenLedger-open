import { expect, openPage, test } from './fixtures';

// 顶栏「云端汇总」：没登录时留在当前页，在按钮旁说明原因并给出去处；登录状态由应用自己去读。

test.describe('数据范围：云端汇总', () => {
  test.skip(({ locale }) => locale !== 'zh-CN', '按中文文案定位');

  test('未登录时不跳页，就地说明并给出去云端账户的按钮', async ({ page, ipc }) => {
    await ipc.override('get_cloud_status', { value: { configured: true, authenticated: false, email: '', userId: '' } });
    await openPage(page, 'dashboard');
    await expect(page.locator('.metric-card').first()).toBeVisible();
    const scope = page.getByRole('group', { name: '数据范围' });
    await scope.getByRole('button', { name: '云端汇总' }).click();

    const notice = page.locator('.cloud-scope-notice');
    await expect(notice.getByRole('status')).toHaveText('还没有登录云端账户，暂时看不了云端汇总。');
    await expect(page).toHaveURL(/#dashboard$/);
    await expect(page.locator('.toast')).toHaveCount(0);
    await expect(scope.getByRole('button', { name: '本地机器' })).toHaveAttribute('aria-pressed', 'true');
    expect((await ipc.calls('get_cloud_status')).length).toBeGreaterThan(0);

    const action = notice.getByRole('button', { name: '去云端账户' });
    await expect(action).toBeFocused();
    await action.click();
    await expect(page).toHaveURL(/#settings-cloud$/);
    await expect(notice).toHaveCount(0);
  });

  test('Esc 关掉说明，焦点回到「云端汇总」按钮', async ({ page, ipc }) => {
    await ipc.override('get_cloud_status', { value: { configured: true, authenticated: false, email: '', userId: '' } });
    await openPage(page, 'dashboard');
    const cloud = page.getByRole('group', { name: '数据范围' }).getByRole('button', { name: '云端汇总' });
    await cloud.click();
    await expect(page.locator('.cloud-scope-notice')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.cloud-scope-notice:not([data-leaving])')).toHaveCount(0);
    await expect(cloud).toBeFocused();
  });

  test('已登录时直接切到云端汇总，不出现说明', async ({ page }) => {
    await openPage(page, 'dashboard');
    const scope = page.getByRole('group', { name: '数据范围' });
    await scope.getByRole('button', { name: '云端汇总' }).click();
    await expect(scope.getByRole('button', { name: '云端汇总' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.cloud-scope-notice')).toHaveCount(0);
  });
});
