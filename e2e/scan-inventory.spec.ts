import type { Page } from '@playwright/test';
import { builtInIpc, expect, expectNoHorizontalOverflow, openPage, test } from './fixtures';

// 概览空状态的「去哪里找」：位置来自 `get_scan_inventory`（Rust 的扫描清单），前端不写目录。
// `?fresh=1` 让开发 mock 扮演一台刚装好的电脑，此时账本为空、清单里一个工具都没找到。

// 首次启动的引导可能挡在空状态前面；出现了就收起，没出现（引导形态以后变了）也照常往下走。
async function dismissGuide(page: Page) {
  const dialog = page.getByRole('dialog', { name: '欢迎使用 TokenLedger' });
  const shown = await dialog.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false);
  if (!shown) return;
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
}

test.describe('概览空状态的扫描清单', () => {
  test('一个都没找到：折叠里列出会去找的位置，两个动作可用', async ({ page, ipc }) => {
    await openPage(page, 'dashboard', '?fresh=1');
    await dismissGuide(page);
    const region = page.getByRole('region', { name: '本地日志扫描诊断与支持的工具' });
    await expect(region.getByText('没有在本机找到受支持工具的数据')).toBeVisible();
    expect((await ipc.calls('get_scan_inventory')).length).toBeGreaterThan(0);

    const summary = region.getByText(/会去这些位置找（\d+ 个受支持的工具）/);
    await expect(region.getByText('~/.grok')).toBeHidden();
    await summary.click();
    await expect(region.getByText('~/.grok')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await region.getByRole('button', { name: '添加额外目录' }).click();
    await expect(page).toHaveURL(/#settings-scan$/);
    await expect(page.getByRole('textbox', { name: /Codex/ }).first()).toBeVisible();
  });

  test('找到一部分：只列存在的位置，其余收在折叠里', async ({ page, ipc }) => {
    await openPage(page, 'dashboard', '?fresh=1');
    const inventory = await builtInIpc(page, 'get_scan_inventory');
    await ipc.override('get_scan_inventory', {
      value: inventory.map((tool, index) => (index === 0
        ? { ...tool, detected: true, locations: tool.locations.map((location, at) => ({ ...location, exists: at === 0 })) }
        : tool)),
    });
    await page.reload();
    await dismissGuide(page);

    const region = page.getByRole('region', { name: '本地日志扫描诊断与支持的工具' });
    await expect(region.getByText('在本机找到 1 个工具的数据位置')).toBeVisible();
    const found = region.getByRole('list', { name: '本机找到的工具与位置' });
    await expect(found.getByRole('listitem')).toHaveCount(1);
    await expect(found).toContainText(inventory[0].locations[0].path);
    await expect(found).not.toContainText(inventory[0].locations[1].path);
    await expect(region.getByText(/另外 \d+ 个受支持的工具没有找到/)).toBeVisible();
  });
});
