import { builtInIpc, expect, expectNoHorizontalOverflow, openPage, reloadSettled, test } from './fixtures';

// 概览空状态的「去哪里找」：位置来自 `get_scan_inventory`（Rust 的扫描清单），前端不写目录。
// `?fresh=1` 让开发 mock 扮演一台刚装好的电脑，此时账本为空、清单里一个工具都没找到。

// 首次使用时 App 会自己读一次本机日志，开发 mock 的第一次扫描会把示例账本放回来；要停在空状态，
// 就把这次扫描的回包换成「没有新记录」。
const NOTHING_FOUND = { value: { message: '扫描完成，未发现新记录' } };

test.describe('概览空状态的扫描清单', () => {
  test('一个都没找到：折叠里列出会去找的位置；扫描只有页面上那一枚按钮', async ({ page, ipc }) => {
    await ipc.override('refresh_scan', NOTHING_FOUND);
    await openPage(page, 'dashboard', '?fresh=1');
    const region = page.getByRole('region', { name: '本地日志扫描诊断与支持的工具' });
    await expect(region.getByText('没有在本机找到受支持工具的数据')).toBeVisible();
    expect((await ipc.calls('get_scan_inventory')).length).toBeGreaterThan(0);

    // 面板里不再放第二个「重新扫描」：整页只有主按钮这一枚。
    await expect(page.locator('main').getByRole('button', { name: /扫描/ })).toHaveCount(1);
    await expect(region.getByRole('button', { name: /扫描/ })).toHaveCount(0);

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
    await ipc.override('refresh_scan', NOTHING_FOUND);
    await openPage(page, 'dashboard', '?fresh=1');
    const inventory = await builtInIpc(page, 'get_scan_inventory');
    await ipc.override('get_scan_inventory', {
      value: inventory.map((tool, index) => (index === 0
        ? { ...tool, detected: true, locations: tool.locations.map((location, at) => ({ ...location, exists: at === 0 })) }
        : tool)),
    });
    await reloadSettled(page);

    const region = page.getByRole('region', { name: '本地日志扫描诊断与支持的工具' });
    await expect(region.getByText('在本机找到 1 个工具的数据位置')).toBeVisible();
    const found = region.getByRole('list', { name: '本机找到的工具与位置' });
    await expect(found.getByRole('listitem')).toHaveCount(1);
    await expect(found).toContainText(inventory[0].locations[0].path);
    await expect(found).not.toContainText(inventory[0].locations[1].path);
    await expect(region.getByText(/另外 \d+ 个受支持的工具没有找到/)).toBeVisible();
  });

  test('读取面板与空状态是同一份清单：读取中列出本机找到的位置，不给动作', async ({ page, ipc }) => {
    await openPage(page, 'dashboard', '?fresh=1');
    const inventory = await builtInIpc(page, 'get_scan_inventory');
    await ipc.override('get_scan_inventory', {
      value: inventory.map((tool, index) => (index === 0
        ? { ...tool, detected: true, locations: tool.locations.map((location, at) => ({ ...location, exists: at === 0 })) }
        : tool)),
    });
    await ipc.hold('refresh_scan');
    // 第一次加载已经记下「见过引导」，清掉它才是又一次首次启动。
    await page.evaluate(() => window.localStorage.clear());
    await reloadSettled(page);
    const reading = page.getByRole('status', { name: '正在读取本机日志' });
    await expect(reading.getByText('在本机找到 1 个工具的数据位置，正在读取')).toBeVisible();
    await expect(reading.getByRole('list', { name: '本机找到的工具与位置' })).toContainText(inventory[0].locations[0].path);
    await expect(reading.getByRole('button', { name: /扫描|目录/ })).toHaveCount(0);
    await expect(reading.getByText(/没有找到/)).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await ipc.release('refresh_scan');
    await expect(reading).toBeHidden();
  });

  test('首次使用阶段的语言入口：读取面板与空状态各一处，选了立即生效；有数据后不再出现', async ({ page, ipc }) => {
    await ipc.hold('refresh_scan');
    await openPage(page, 'dashboard', '?fresh=1');
    const reading = page.getByRole('status', { name: '正在读取本机日志' });
    const switcher = reading.getByRole('group', { name: '界面语言' });
    await expect(switcher.getByRole('button', { name: '中文' })).toHaveAttribute('aria-pressed', 'true');
    await switcher.getByRole('button', { name: 'English' }).click();
    const readingEn = page.getByRole('status', { name: 'Reading local logs' });
    await expect(readingEn.getByRole('heading', { name: 'Reading local logs…' })).toBeVisible();
    await expect(readingEn.getByRole('group', { name: 'Interface language' }).getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
    await readingEn.getByRole('button', { name: '中文' }).click();
    await expect(reading).toBeVisible();

    await ipc.release('refresh_scan');
    await expect(page.locator('[data-layout-card="metrics"]')).toBeVisible();
    await expect(page.getByRole('group', { name: '界面语言' })).toHaveCount(0);
  });

  test('读完仍为空：空状态底部也有语言入口', async ({ page, ipc }) => {
    await ipc.override('refresh_scan', { value: { message: '扫描完成，未发现新记录' } });
    await openPage(page, 'dashboard', '?fresh=1');
    await expect(page.getByText('暂无 Token 记录')).toBeVisible();
    await expect(page.locator('.empty-panel').getByRole('group', { name: '界面语言' })).toBeVisible();
    await page.setViewportSize({ width: 640, height: 520 });
    await expectNoHorizontalOverflow(page);
  });
});
