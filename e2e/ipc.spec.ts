import { expect, openPage, test } from './fixtures';

test('顶栏的扫描发出 refresh_scan 并提示结果；概览页内没有第二个扫描入口', async ({ page, ipc }) => {
  await openPage(page, 'dashboard');
  await expect(page.locator('main').getByText('有效 Token').first()).toBeVisible();
  await expect(page.locator('#main-content').getByRole('button', { name: /刷新扫描|刷新并扫描本地日志/ })).toHaveCount(0);
  await page.getByRole('button', { name: '扫描本地日志', exact: true }).click();
  await expect(page.getByText('扫描完成，已发现 6 条新记录')).toBeVisible();
  expect(await ipc.calls('refresh_scan')).toHaveLength(1);
});

test('看板取数失败时给出错误态，重试后恢复', async ({ page, ipc }) => {
  await ipc.override('get_cached_stats', { error: '本机数据库被占用' });
  await openPage(page, 'dashboard');
  const alert = page.getByRole('alert').filter({ hasText: '看板数据暂时不可用' });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('本机数据库被占用');
  // 页面上已经有错误说明和重试按钮，不再叠一条同样内容的提示。
  await expect(page.locator('.toast')).toHaveCount(0);

  await ipc.restore('get_cached_stats');
  await alert.getByRole('button').first().click();
  await expect(alert).toBeHidden();
  await expect(page.locator('main').getByText('有效 Token').first()).toBeVisible();
});

test('后端推送 stats-updated 时重新取数', async ({ page, ipc }) => {
  await openPage(page, 'dashboard');
  await expect(page.locator('main').getByText('有效 Token').first()).toBeVisible();
  const before = (await ipc.calls('get_cached_stats')).length;
  await ipc.emit('stats-updated');
  await expect.poll(async () => (await ipc.calls('get_cached_stats')).length).toBeGreaterThan(before);
});

// 页内已经有错误卡和重试时，不再叠一条同样内容的提示；页内看不到这条错误的页面仍然提示（评审 I9）。
test.describe('取数失败时错误只说一次', () => {
  // 每页各开一次：同一文档里只换 hash 不会重读已经读过的数据。
  const OWN_FAILURES = [
    { hash: 'records', cmd: 'get_usage_details', shown: 'details offline' },
    { hash: 'behavior', cmd: 'get_local_behavior_analysis', shown: 'behavior offline' },
    { hash: 'allowances', cmd: 'get_local_quota_providers', shown: '额度暂时无法更新' },
  ] as const;
  for (const { hash, cmd, shown } of OWN_FAILURES) {
    test(`#${hash} 自己的读取失败只在页内出现`, async ({ page, ipc }) => {
      await ipc.override(cmd, { error: shown });
      await openPage(page, hash);
      await expect(page.locator('#main-content').getByText(shown).first()).toBeVisible();
      await expect(page.locator('.toast')).toHaveCount(0);
    });
  }

  test('统计读取失败：报告页自己有错误与重试，不再弹', async ({ page, ipc }) => {
    await ipc.override('get_cached_stats', { error: 'stats offline' });
    await openPage(page, 'reports');
    await expect(page.getByText('报告读取失败：stats offline')).toBeVisible();
    await expect(page.getByRole('button', { name: '重试' })).toBeVisible();
    await expect(page.locator('.toast')).toHaveCount(0);
  });

  test('云端明细在统计没到时会转述这条错误并给重新加载，不再弹', async ({ page, ipc }) => {
    await openPage(page, 'records');
    await page.getByRole('group', { name: '数据范围' }).getByRole('button', { name: '云端汇总' }).click();
    await expect(page.locator('.logs-panel tbody tr').first()).toBeVisible();
    await ipc.override('get_cached_stats', { error: 'cloud offline' });
    await page.getByRole('group', { name: '时间范围' }).getByRole('button', { name: '本月' }).click();
    const card = page.locator('.details-state-error');
    await expect(card).toContainText('cloud offline');
    await expect(card.getByRole('button', { name: '重新加载' })).toBeVisible();
    await expect(page.locator('.toast')).toHaveCount(0);
  });

  for (const hash of ['records', 'behavior', 'allowances']) {
    test(`统计读取失败：#${hash} 页内看不到这条错误，仍然提示`, async ({ page, ipc }) => {
      await ipc.override('get_cached_stats', { error: 'stats offline' });
      await openPage(page, hash);
      await expect(page.locator('.toast')).toContainText('加载本地数据失败: stats offline');
      await expect(page.locator('#main-content').getByText(/stats offline/)).toHaveCount(0);
    });
  }
});
