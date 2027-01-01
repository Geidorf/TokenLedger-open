import { expandOverview, expect, openPage, test } from './fixtures';

// 用量分析的两处交互：概览的用量拆分（点一行即只看这一项，热力图随之切换）
// 与请求子页的「导出 CSV」（把列表当前的查询交给后端写文件）。

test('用量拆分：选中 Agent 后模型列表收窄，热力图换成该 Agent', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await expandOverview(page);
  await openPage(page, 'dashboard');
  // 热力图只在「今年」「总计」这类长范围出现。
  await page.locator('main').getByRole('button', { name: '今年', exact: true }).click();
  const split = page.locator('section.usage-split');
  await split.scrollIntoViewIfNeeded();
  await split.locator('.usage-split-pick', { hasText: 'codex' }).first().click();
  const chip = page.getByRole('button', { name: '去掉：Codex' });
  await expect(chip).toBeVisible();
  await expect(page.getByText(/^Codex · /).first()).toBeVisible();

  await split.getByRole('group', { name: '拆分维度' }).getByRole('button', { name: '模型' }).click();
  // 焦点在别的维度上时，列表自己说明正在只看谁。
  await expect(split.getByRole('status')).toContainText('只看Agent Codex');
  await expect(split.locator('.usage-split-pick').first()).toBeVisible();

  await split.getByRole('button', { name: '显示全部' }).click();
  await expect(split.getByRole('status')).toHaveCount(0);
  await expect(chip).toHaveCount(0);
});

test('明细子页导出 CSV：交给后端的是列表当前的查询，提示写文件名并能打开文件夹', async ({ page, ipc }) => {
  await openPage(page, 'records');
  await page.getByRole('button', { name: '导出 CSV' }).click();
  await expect(page.getByText(/已导出 [\d,]+ 条记录：tokenledger-records-.*\.csv/)).toBeVisible();
  const listed = (await ipc.calls('get_usage_details')).at(-1)!.args as { query: Record<string, unknown> };
  const { cursor: _cursor, limit: _limit, ...query } = listed.query;
  const [call] = await ipc.calls('export_usage_csv');
  expect(call.args).toEqual({ query });
  await page.getByRole('button', { name: '打开所在文件夹' }).click();
  await expect.poll(async () => (await ipc.calls('reveal_exported_file')).length).toBe(1);
});

test('导出失败说出原因，恢复后可再次导出（英文提示）', async ({ page, ipc }) => {
  await openPage(page, 'records', '?lang=en');
  const button = page.getByRole('button', { name: 'Export CSV' });
  await expect(button).toBeEnabled();
  await ipc.override('export_usage_csv', { error: 'export_pages_inconsistent' });
  await button.click();
  await expect(page.getByText(/Export failed: The detail pages were inconsistent/)).toBeVisible();
  await ipc.restore('export_usage_csv');
  await button.click();
  await expect.poll(async () => (await ipc.calls('export_usage_csv')).length).toBe(2);
});
