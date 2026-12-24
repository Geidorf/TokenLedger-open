import { expect, expectNoHorizontalOverflow, openPage, test } from './fixtures';

// 首次启动：`?fresh=1` 让开发 mock 扮演一台刚装好的电脑（本机账本、云端账户、模型接入都是空的），
// 第一次扫描后示例账本才出现。首次使用时 App 会自己读一次本机日志，引导只以右下角的进度出现。`?fresh=gateway` 同样是新电脑，但模型接入已经打开。

test.describe('首次启动引导', () => {
  test('新电脑不弹对话框：看板原位显示正在读取本机日志，读到数据后直接出概览（评审 P6）', async ({ page, ipc }) => {
    await ipc.hold('refresh_scan');
    await openPage(page, 'dashboard', '?fresh=1');
    const reading = page.getByRole('status', { name: '正在读取本机日志' });
    await expect(reading).toBeVisible();
    await expect(reading.getByRole('heading', { name: '正在读取本机日志…' })).toBeVisible();
    await expect(reading.getByText('Claude', { exact: true })).toBeVisible();
    // 读取期间不给空状态，也没有模态框挡住看板；其余步骤在右下角。
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByText('暂无 Token 记录')).toBeHidden();
    const chip = page.getByRole('region', { name: '新手引导' });
    await expect(chip.getByRole('button', { name: /开始使用：已完成 0\/4 步/ })).toBeVisible();
    await expect(page.locator('.toast')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    await ipc.release('refresh_scan');
    await expect(page.locator('[data-layout-card="metrics"]')).toBeVisible();
    await expect(reading).toBeHidden();
    await expect(chip.getByRole('button', { name: /开始使用：已完成 1\/4 步/ })).toBeVisible();
    expect(await ipc.calls('refresh_scan')).toHaveLength(1);
    await expect(page.getByRole('dialog')).toBeHidden();
  });

  test('读完确实没有任何日志：才给空状态与下一步，引导可从空状态或右下角点开', async ({ page, ipc }) => {
    // 覆盖回包后 mock 不会把示例账本放回来，等于这台电脑上什么日志都没有。
    await ipc.override('refresh_scan', { value: { message: '扫描完成，未发现新记录' } });
    await openPage(page, 'dashboard', '?fresh=1');
    await expect(page.getByText('暂无 Token 记录')).toBeVisible();
    await expect(page.getByRole('status', { name: '正在读取本机日志' })).toBeHidden();
    await expect(page.getByRole('dialog')).toBeHidden();
    expect(await ipc.calls('refresh_scan')).toHaveLength(1);

    await page.getByRole('button', { name: '打开新手引导' }).click();
    const dialog = page.getByRole('dialog', { name: '欢迎使用 TokenLedger' });
    await expect(dialog.getByRole('listitem')).toHaveCount(4);
    await expectNoHorizontalOverflow(page);
    await ipc.restore('refresh_scan');
    await dialog.getByRole('button', { name: '扫描本机日志' }).click();
    await expect(dialog.getByText(/已读到 [\d,]+ 条记录/)).toBeVisible();

    // 刷新后不再自动读第二次，也不弹对话框。
    await page.keyboard.press('Escape');
    await expect(page.getByRole('region', { name: '新手引导' })).toBeVisible();
  });

  test('去供应商页添加时收起到右下角，点开回到清单；跳过后刷新不再出现', async ({ page }) => {
    await openPage(page, 'dashboard', '?fresh=gateway');
    const chip = page.getByRole('region', { name: '新手引导' });
    await chip.getByRole('button', { name: /开始使用：已完成 \d\/4 步/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: '添加供应商' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: '添加第一个供应商' })).toBeVisible();

    await chip.getByRole('button', { name: /开始使用：已完成 \d\/4 步/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();

    await page.getByRole('button', { name: '跳过引导' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await page.reload();
    await expect(page.locator('main').first()).toBeVisible();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(chip).toBeHidden();
  });

  test('按 Esc 收起引导后，内容区接住焦点但不画焦点框', async ({ page }) => {
    await openPage(page, 'dashboard', '?fresh=1');
    await page.getByRole('region', { name: '新手引导' }).getByRole('button', { name: /开始使用/ }).click();
    await expect(page.getByRole('dialog', { name: '欢迎使用 TokenLedger' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    const content = page.locator('#main-content');
    await expect(content).toBeFocused();
    expect(await content.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe('none');
  });

  test('已有数据的电脑不弹引导，设置里可以重新打开', async ({ page }) => {
    await page.goto('/#settings-data');
    await expect(page.getByRole('dialog')).toBeHidden();
    await page.getByRole('button', { name: '打开新手引导' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(/已读到 [\d,]+ 条记录/)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('region', { name: '新手引导' })).toBeVisible();
  });
});

test.describe('无数据空状态', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('tokenledger.onboarding.v1', 'dismissed'));
  });

  test('请求、会话、额度页给出下一步', async ({ page }) => {
    await openPage(page, 'records', '?fresh=1');
    await expect(page.getByText('本机还没有明细记录')).toBeVisible();
    await openPage(page, 'behavior', '?fresh=1');
    await expect(page.getByText('本机还没有会话记录')).toBeVisible();
    await openPage(page, 'allowances', '?fresh=1');
    await expect(page.getByText('还没有额度数据')).toBeVisible();
    await expect(page.getByRole('button', { name: '去设置授权' })).toBeVisible();
  });

  test('网关各页没有供应商时都指向添加供应商', async ({ page }) => {
    await openPage(page, 'agents', '?fresh=gateway');
    await expect(page.getByText('还没有可选的模型')).toBeVisible();
    await page.getByRole('main').getByRole('button', { name: '添加供应商' }).first().click();
    await expect(page.getByText('还没有供应商', { exact: true })).toBeVisible();

    await openPage(page, 'gateway', '?fresh=gateway');
    await expect(page.getByText('还没有可用模型')).toBeVisible();
    await expect(page.getByText('还没有经过网关的请求').first()).toBeVisible();

    await openPage(page, 'routing', '?fresh=gateway');
    await expect(page.getByText('还没有路由组')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
