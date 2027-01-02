import { expandSessions, expect, expectNoHorizontalOverflow, openPage, presetModelAccess, test } from './fixtures';

// 评审第二批的设置页部分：分区调整后锚点不失效（I11）、自动保存在设置的名字后面回应（I11）、
// 设置行在窄窗下仍是左说明右控件（V7）、下拉只有一种外观（V4）、云端账户的引导与自动读状态（I7）。

const SECTION_ANCHORS = [
  'settings-scan', 'settings-widget', 'settings-wallpaper', 'settings-cloud', 'settings-quota',
  'settings-budget', 'settings-model-access', 'settings-pricing', 'settings-data', 'settings-backup',
];
const CARD_ANCHORS: Record<string, string> = {
  'settings-language': 'settings-scan',
  'settings-day-start': 'settings-scan',
  'settings-local-backup': 'settings-backup',
  'settings-webdav-sync': 'settings-backup',
  'settings-peer-usage': 'settings-backup',
  'settings-external-ledger': 'settings-backup',
  'settings-update': 'settings-data',
};

test.describe('设置分区与锚点（评审 I11）', () => {
  test('目录是十个分区：通用在最前，备份与同步独立成区', async ({ page }) => {
    await openPage(page, 'settings-scan');
    await expect(page.locator('.settings-directory-list button strong')).toHaveText([
      '通用', '桌面挂件', '桌面壁纸', '云端账户', '订阅额度', '预算提醒', '模型接入', '模型价格', '备份与同步', '数据与帮助',
    ]);
    const scan = page.locator('#settings-scan');
    await expect(scan.locator('.settings-card-title')).toHaveText(['界面语言', '扫描', '启动', '菜单栏与托盘', '每天的起始时刻']);
    await page.locator('.settings-directory-list').getByRole('button', { name: /^备份与同步/ }).click();
    await expect(page).toHaveURL(/#settings-backup$/);
    await expect(page.locator('#settings-backup .settings-card-title')).toHaveText([
      '备份与迁移', '外部网关 WebDAV 同步', '其他电脑的共享用量', '从外部账本导入',
    ]);
    await page.locator('.settings-directory-list').getByRole('button', { name: /^数据与帮助/ }).click();
    const data = page.locator('#settings-data');
    for (const moved of ['界面语言', '每天的起始时刻', '备份与迁移', '外部网关 WebDAV 同步', '其他电脑的共享用量', '从外部账本导入']) {
      await expect(data.locator('.settings-card-title').filter({ hasText: moved })).toHaveCount(0);
    }
  });

  test('原有分区锚点逐个可达：冷启动与应用内跳转都落到自己的分区', async ({ page }) => {
    for (const anchor of SECTION_ANCHORS) {
      await openPage(page, anchor);
      await expect(page.locator(`#${anchor}`), `冷启动 ${anchor}`).toBeVisible();
      await expect(page.locator('.settings-section:visible')).toHaveCount(1);
    }
    await openPage(page, 'dashboard');
    for (const anchor of SECTION_ANCHORS) {
      await page.evaluate((hash) => { window.location.hash = hash; }, anchor);
      await expect(page.locator(`#${anchor}`), `应用内 ${anchor}`).toBeVisible();
      await expect(page.locator('.settings-section:visible')).toHaveCount(1);
    }
  });

  test('搬过家的卡片有稳定锚点，旧 API 配置锚点仍进模型接入', async ({ page }) => {
    // 矮窗口：卡片不滚就看不到，才能说明锚点真的把它带进了视野。
    await page.setViewportSize({ width: 1280, height: 520 });
    await openPage(page, 'dashboard');
    for (const [anchor, section] of Object.entries(CARD_ANCHORS)) {
      // 从别的页面直达：打开分区并滚到那张卡。
      await page.evaluate(() => { window.location.hash = 'dashboard'; });
      await page.evaluate((hash) => { window.location.hash = hash; }, anchor);
      await expect(page.locator(`#${section}`), anchor).toBeVisible();
      await expect(page.locator(`#${anchor}`), anchor).toBeInViewport();
      // 已在设置页里：焦点也交给那张卡。
      await page.evaluate(() => { window.location.hash = 'settings-pricing'; });
      await expect(page.locator('#settings-pricing')).toBeVisible();
      await page.evaluate((hash) => { window.location.hash = hash; }, anchor);
      await expect(page.locator(`#${anchor}`), anchor).toBeFocused();
      await expect(page.locator(`#${anchor}`), anchor).toBeInViewport();
    }
    await openPage(page, 'settings-local-backup');
    await expect(page.locator('#settings-backup')).toBeVisible();
    await expect(page.locator('#settings-local-backup')).toBeFocused();

    await page.evaluate(() => { window.location.hash = 'settings-api-profiles'; });
    await expect(page).toHaveURL(/#settings-model-access$/);
    await expect(page.locator('#settings-model-access')).toBeVisible();
  });

  test('后端发来的导航事件：分区、卡片与旧锚点都能落位', async ({ page, ipc }) => {
    await openPage(page, 'dashboard');
    for (const [anchor, section, focused] of [
      ['settings-cloud', 'settings-cloud', 'settings-cloud'],
      ['settings-local-backup', 'settings-backup', 'settings-local-backup'],
      ['settings-api-profiles', 'settings-model-access', 'settings-model-access'],
    ]) {
      // 等 hashchange 派发完再发事件：WebKit 里它可能晚于事件到达，把刚打开的设置页又切回概览。
      await page.evaluate(() => new Promise<void>((resolve) => {
        if (window.location.hash === '#dashboard') { resolve(); return; }
        window.addEventListener('hashchange', () => resolve(), { once: true });
        window.location.hash = 'dashboard';
      }));
      await ipc.emit('open-settings', { anchor });
      await expect(page.locator(`#${section}`), anchor).toBeVisible();
      await expect(page.locator(`#${focused}`), anchor).toBeFocused();
    }
  });

  test('搜索索引跟着搬：备份、WebDAV 找到备份与同步，语言与起始时刻找到通用', async ({ page }) => {
    await openPage(page, 'settings-scan');
    const search = page.getByRole('searchbox', { name: '搜索设置' });
    const found = page.locator('.settings-directory-list button strong');
    for (const [term, section] of [['备份', '备份与同步'], ['webdav', '备份与同步'], ['外部账本', '备份与同步'], ['界面语言', '通用'], ['起始时刻', '通用']]) {
      await search.fill(term);
      await expect(found, term).toHaveText([section]);
    }
    await search.fill('webdav');
    await search.press('Enter');
    await expect(page).toHaveURL(/#settings-backup$/);
    await expect(page.locator('#settings-backup')).toBeFocused();
  });
});

test.describe('自动保存在设置的名字后面回应（评审 I11）', () => {
  test('选中即保存：原位「已保存」，不再弹全局提示，过一会儿自己消失', async ({ page, ipc }) => {
    await openPage(page, 'settings-scan');
    const row = page.locator('.settings-row').filter({ hasText: '扫描本地日志' });
    await page.getByRole('combobox', { name: '扫描间隔' }).selectOption('300');
    await expect(row.getByRole('status')).toHaveText('已保存');
    await expect(page.locator('.toast')).toHaveCount(0);
    expect((await ipc.calls('save_settings')).at(-1)!.args).toEqual({ changes: { scan_interval_secs: 300 } });
    await expect(row.getByRole('status')).toHaveCount(0);

    const toggleRow = page.locator('.settings-row').filter({ hasText: '启动时最小化到托盘' });
    await page.getByRole('switch', { name: '启动时最小化到托盘' }).click();
    await expect(toggleRow.getByRole('status')).toHaveText('已保存');
    await expect(page.getByRole('switch', { name: '启动时最小化到托盘' })).toHaveAttribute('aria-checked', 'true');
  });

  test('保存失败：值退回，原位提示并可重试，重试成功后变成已保存', async ({ page, ipc }) => {
    await ipc.override('save_settings', { error: '磁盘已满' });
    await openPage(page, 'settings-scan');
    const select = page.getByRole('combobox', { name: '扫描间隔' });
    const row = page.locator('.settings-row').filter({ hasText: '扫描本地日志' });
    await select.selectOption('300');
    await expect(row.getByRole('alert')).toContainText('没有保存');
    await expect(select).toHaveValue('900');

    const toggle = page.getByRole('switch', { name: '启动时最小化到托盘' });
    const toggleRow = page.locator('.settings-row').filter({ hasText: '启动时最小化到托盘' });
    await toggle.click();
    await expect(toggleRow.getByRole('alert')).toContainText('没有保存');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');

    await ipc.restore('save_settings');
    await row.getByRole('button', { name: '重试保存：扫描本地日志' }).click();
    await expect(row.getByRole('status')).toHaveText('已保存');
    await expect(select).toHaveValue('300');
    // 「重试」点完就撤了，焦点交给这一行的控件。
    await expect(select).toBeFocused();
    await toggleRow.getByRole('button', { name: '重试保存：启动时最小化到托盘' }).click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(toggleRow.getByRole('alert')).toHaveCount(0);
  });

  test('文本停手后自动保存，不夺走焦点；没到时间就离开设置页也不丢', async ({ page, ipc }) => {
    await openPage(page, 'settings-scan');
    const dirs = page.getByRole('textbox', { name: '额外的 Codex 日志目录' });
    await dirs.click();
    await page.keyboard.type('~/extra/one');
    await expect.poll(async () => (await ipc.calls('save_settings')).at(-1)?.args).toEqual({ changes: { codex_extra_dirs: ['~/extra/one'] } });
    await expect(dirs).toBeFocused();
    await page.keyboard.type('\n~/extra/two');
    await expect(dirs).toHaveValue('~/extra/one\n~/extra/two');
    // 不等防抖：直接离开设置页。
    await page.evaluate(() => { window.location.hash = 'dashboard'; });
    await expect.poll(async () => (await ipc.calls('save_settings')).at(-1)?.args).toEqual({ changes: { codex_extra_dirs: ['~/extra/one', '~/extra/two'] } });
    await page.evaluate(() => { window.location.hash = 'settings-scan'; });
    await expect(page.getByRole('textbox', { name: '额外的 Codex 日志目录' })).toHaveValue('~/extra/one\n~/extra/two');
  });

  test('需要点按钮的一组，原因写在按钮旁', async ({ page }) => {
    await openPage(page, 'settings-budget');
    const budgetNote = page.getByText('周期、范围与上限一起校验，点按钮才生效。');
    await expect(budgetNote).toBeVisible();
    await expect(budgetNote.locator('xpath=..').getByRole('button', { name: '添加预算' })).toBeVisible();
    await openPage(page, 'settings-backup');
    await expect(page.getByText('这一组含备份密码，要一起校验，点保存才生效。')).toBeVisible();
    await expect(page.getByText('含 WebDAV 密码，整组一起保存才生效。')).toBeVisible();
    await openPage(page, 'settings-pricing');
    await expect(page.locator('.settings-save-note')).toHaveCount(0);
  });
});

test.describe('设置行版式（评审 V7）', () => {
  for (const colorScheme of ['dark', 'light'] as const) {
    test(`640 宽 ${colorScheme}：开关留在说明右侧，下拉也在右侧，整行宽的控件不缩进`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 640, height: 860 });
      await openPage(page, 'settings-budget');
      const rows = page.locator('#settings-budget .settings-row-compact');
      await expect(rows.first()).toBeVisible();
      for (const row of await rows.all()) {
        const label = (await row.locator('.settings-row-label').boundingBox())!;
        const control = (await row.getByRole('switch').boundingBox())!;
        expect(control.x, '开关在说明右侧').toBeGreaterThan(label.x + label.width);
        const main = (await row.locator('.settings-row-main').boundingBox())!;
        expect(control.y, '开关与说明同一行').toBeLessThan(main.y + main.height);
        expect(control.y + control.height).toBeGreaterThan(main.y);
      }
      const wide = page.locator('#settings-budget .settings-row-wide-control').first();
      const wideRow = (await wide.boundingBox())!;
      const fields = (await wide.locator('.settings-row-control').boundingBox())!;
      expect(fields.width).toBeGreaterThan(wideRow.width - 40);
      await expectNoHorizontalOverflow(page);

      await openPage(page, 'settings-scan');
      const selectRow = page.locator('#settings-scan .settings-row').filter({ hasText: '扫描本地日志' });
      const label = (await selectRow.locator('.settings-row-label').boundingBox())!;
      const select = (await selectRow.getByRole('combobox').boundingBox())!;
      expect(select.x).toBeGreaterThan(label.x + label.width);
      expect(select.y).toBeLessThan(label.y + label.height + 24);
      const dirsRow = page.locator('#settings-scan .settings-row-wide-control');
      const dirsBox = (await dirsRow.boundingBox())!;
      const textarea = (await dirsRow.getByRole('textbox').boundingBox())!;
      expect(textarea.width).toBeGreaterThan(dirsBox.width - 40);
      await expectNoHorizontalOverflow(page);
    });
  }

  test('1280 宽：多行输入与成组字段占满整行，左边不留缩进', async ({ page }) => {
    await openPage(page, 'settings-scan');
    const row = page.locator('#settings-scan .settings-row-wide-control');
    const rowBox = (await row.boundingBox())!;
    const textarea = (await row.getByRole('textbox').boundingBox())!;
    expect(textarea.x - rowBox.x).toBeLessThan(20);
    expect(rowBox.x + rowBox.width - (textarea.x + textarea.width)).toBeLessThan(20);
  });

  test('420 宽：放不下并排的输入框才上下叠，开关仍在右侧', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 860 });
    await openPage(page, 'settings-scan');
    const toggleRow = page.locator('#settings-scan .settings-row').filter({ hasText: '启动时最小化到托盘' });
    const label = (await toggleRow.locator('.settings-row-label').boundingBox())!;
    const toggle = (await toggleRow.getByRole('switch').boundingBox())!;
    expect(toggle.x).toBeGreaterThan(label.x + label.width);
    const selectRow = page.locator('#settings-scan .settings-row').filter({ hasText: '扫描本地日志' });
    const hint = (await selectRow.locator('.settings-row-hint').boundingBox())!;
    const select = (await selectRow.getByRole('combobox').boundingBox())!;
    expect(select.y).toBeGreaterThanOrEqual(hint.y + hint.height - 1);
    await expectNoHorizontalOverflow(page);
  });
});

test.describe('下拉只有一种外观（评审 V4）', () => {
  test('设置各分区的下拉同高、同圆角、同一个箭头，能用键盘操作', async ({ page }) => {
    const looks = new Set<string>();
    let count = 0;
    for (const section of ['settings-scan', 'settings-widget', 'settings-wallpaper', 'settings-budget', 'settings-backup']) {
      await openPage(page, section);
      const selects = page.locator(`#${section} select:visible`);
      await expect(selects.first()).toBeVisible();
      for (const select of await selects.all()) {
        count += 1;
        await expect(select).toHaveClass(/tl-select/);
        looks.add(await select.evaluate((node) => {
          const style = getComputedStyle(node);
          return [style.appearance, style.height, style.borderTopLeftRadius, style.backgroundImage.slice(0, 40), style.paddingRight, style.backgroundPositionX].join(' | ');
        }));
      }
    }
    expect(count).toBeGreaterThan(12);
    expect([...looks], '所有下拉同一种外观').toHaveLength(1);
    expect([...looks][0]).toMatch(/^none \| 44px \| /);
    expect([...looks][0]).toContain('data:image/svg+xml');

    await openPage(page, 'settings-scan');
    const interval = page.getByRole('combobox', { name: '扫描间隔' });
    // 打开分区后的下一帧，焦点会落到分区上；按键若赶在那之前就打不到下拉，所以没生效时重来。
    await expect(async () => {
      await interval.focus();
      await page.keyboard.press('ArrowDown');
      await expect(interval).toHaveValue('1800', { timeout: 1_000 });
    }).toPass();
  });

  test('设置之外的下拉也都经 <Select> 渲染：同一个箭头、圆角与 44px 高度', async ({ page }) => {
    // 这几页各自的工具栏规则曾用 `padding`、`background` 简写盖掉箭头，逐页量一遍。
    // 供应商与网关两页只在「模型接入」打开时存在；这几页之间只换 hash、不整页加载，所以一开始就预置。
    await presetModelAccess(page, true);
    await expandSessions(page);
    const places: Array<[string, string]> = [
      ['behavior', '.behavior-analysis-view select'],
      ['reports', 'select.control-select'],
      ['providers', 'select.mw-select'],
      ['gateway', 'select.mw-native-select'],
    ];
    for (const [hash, selector] of places) {
      await openPage(page, hash);
      const select = page.locator(selector).first();
      await expect(select, hash).toBeVisible();
      await expect(select, hash).toHaveClass(/tl-select/);
      await expect(page.locator('select:not(.tl-select)'), hash).toHaveCount(0);
      const look = await select.evaluate((node) => {
        const style = getComputedStyle(node);
        return {
          appearance: style.appearance,
          image: style.backgroundImage,
          radius: style.borderTopLeftRadius,
          paddingRight: style.paddingRight,
          height: Math.round(node.getBoundingClientRect().height),
        };
      });
      expect(look.appearance, hash).toBe('none');
      expect(look.image, hash).toContain('data:image/svg+xml');
      expect(look.radius, hash).toBe('7px');
      expect(look.paddingRight, hash).toBe('30px');
      expect(look.height, hash).toBe(44);
    }
  });
});

test('首启引导标题栏的语言下拉与旁边的图标按钮同高（32px），仍是同一个箭头', async ({ page }) => {
  await openPage(page, 'dashboard', '?fresh=1');
  await page.getByRole('button', { name: /^开始使用/ }).click();
  const dialog = page.getByRole('dialog', { name: '欢迎使用 TokenLedger' });
  const select = dialog.getByRole('combobox', { name: '界面语言' });
  await expect(select).toHaveClass(/tl-select/);
  const look = await select.evaluate((node) => {
    const style = getComputedStyle(node);
    // 量布局高度（offsetHeight）：对话框入场时带缩放，getBoundingClientRect 会在动画中途少 1px。
    return { height: (node as HTMLElement).offsetHeight, image: style.backgroundImage, appearance: style.appearance };
  });
  expect(look.height).toBe(32);
  expect(look.appearance).toBe('none');
  expect(look.image).toContain('data:image/svg+xml');
  const closeHeight = await dialog.locator('.onboarding-icon-button').first().evaluate((node) => (node as HTMLElement).offsetHeight);
  expect(closeHeight).toBe(32);
});

test.describe('云端账户：引导与自动读状态（评审 I7）', () => {
  test('没配置云端：三步引导，不读钥匙串；填到一半引导不撤走', async ({ page, ipc }) => {
    await ipc.override('get_cloud_config', { value: { supabase_url: '', supabase_key: '' } });
    await ipc.override('get_cloud_status', { value: { configured: false, authenticated: false, email: '', userId: '' } });
    await openPage(page, 'settings-cloud');
    const steps = page.getByRole('list', { name: '连接云端的三个步骤' }).getByRole('listitem');
    await expect(steps).toHaveCount(3);
    await expect(steps.locator('strong')).toHaveText(['1. 准备云端', '2. 保存连接配置', '3. 登录并完成首次同步']);
    await expect(page.getByRole('button', { name: '检查云端账户状态' })).toHaveCount(0);
    expect(await ipc.calls('get_cloud_status')).toHaveLength(0);

    await page.getByRole('button', { name: '填写连接配置' }).click();
    await expect(page.getByRole('textbox', { name: 'Supabase URL' })).toBeFocused();
    await page.keyboard.type('https://demo.supabase.co');
    await page.getByRole('textbox', { name: 'Publishable Key' }).fill('sb_publishable_demo');
    await expect(steps).toHaveCount(3);
    await expect(page.getByText('含密钥，保存时会校验并读取登录状态，所以需要点保存。')).toBeVisible();
    expect(await ipc.calls('get_cloud_status')).toHaveLength(0);

    await page.getByRole('button', { name: '打开备份与同步' }).click();
    await expect(page).toHaveURL(/#settings-backup$/);
    await expect(page.locator('#settings-backup')).toBeVisible();
  });

  test('已配置：进入分区自动读一次状态，再进不重复读，留「重新检查」', async ({ page, ipc }) => {
    await openPage(page, 'dashboard');
    expect(await ipc.calls('get_cloud_status')).toHaveLength(0);
    await page.evaluate(() => { window.location.hash = 'settings-cloud'; });
    await expect(page.getByRole('list', { name: '云端连接四步进度' })).toBeVisible();
    expect(await ipc.calls('get_cloud_status')).toHaveLength(1);
    await expect(page.getByRole('button', { name: '检查云端账户状态' })).toHaveCount(0);

    await page.evaluate(() => { window.location.hash = 'settings-scan'; });
    await page.evaluate(() => { window.location.hash = 'settings-cloud'; });
    await expect(page.getByRole('list', { name: '云端连接四步进度' })).toBeVisible();
    expect(await ipc.calls('get_cloud_status')).toHaveLength(1);

    await page.getByRole('button', { name: '重新检查' }).click();
    await expect.poll(async () => (await ipc.calls('get_cloud_status')).length).toBe(2);
  });

  test('读取失败不自己重试，原位给「重试检查」', async ({ page, ipc }) => {
    await ipc.override('get_cloud_status', { error: 'keyring locked' });
    await openPage(page, 'settings-cloud');
    const retry = page.getByRole('button', { name: '重试检查云端账户状态' });
    await expect(retry).toBeVisible();
    expect(await ipc.calls('get_cloud_status')).toHaveLength(1);
    // 自动读取失败只在分区内原位说明，不另弹一条提示。
    await expect(page.locator('.toast')).toHaveCount(0);
    await ipc.restore('get_cloud_status');
    await retry.click();
    await expect(page.getByRole('list', { name: '云端连接四步进度' })).toBeVisible();
  });
});
