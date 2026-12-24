import { builtInIpc, expect, expectNoHorizontalOverflow, openPage, reloadSettled, test } from './fixtures';

// 概览卡片布局：编辑模式里拖动与键盘排序、调宽、隐藏，多套布局切换并在重开后保留。
const cardOrder = (page: import('@playwright/test').Page) =>
  page.locator('[data-layout-card]').evaluateAll(cards => cards.map(card => (card as HTMLElement).dataset.layoutCard));

/** 进入编辑后等卡片滑到位再量坐标。 */
async function editAtRest(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: '编辑布局' }).click();
  await expect(page.getByRole('region', { name: '编辑概览布局' })).toBeVisible();
  await page.waitForFunction(() => Array.from(document.querySelectorAll('[data-layout-card]')).every(card => card.getAnimations().length === 0));
}

test.describe('概览卡片布局', () => {
  test('从统计条直达对应走势并接续键盘操作，隐藏趋势后不留空入口', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 800 });
    await openPage(page, 'dashboard');
    const metrics = page.getByRole('region', { name: '核心指标概览' });
    const chart = page.getByRole('region', { name: '趋势与对比看板' });
    const cost = metrics.getByRole('button', { name: /切换至费用视角/ });
    await cost.focus();
    await page.keyboard.press('Enter');
    const costTrack = chart.getByRole('button', { name: '切换至费用视角' });
    await expect(costTrack).toHaveAttribute('aria-pressed', 'true');
    await expect(costTrack).toBeFocused();
    await expect(chart.locator('.chart-fill')).toBeInViewport({ ratio: 0.95 });
    await metrics.getByRole('button', { name: /切换至 Token 视角/ }).click();
    await expect(chart.getByRole('button', { name: '切换至 Token 视角' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: '编辑布局' }).click();
    await page.getByRole('button', { name: '隐藏卡片：趋势' }).click();
    await page.getByRole('button', { name: '完成', exact: true }).click();
    await expect(chart).toHaveCount(0);
    await expect(metrics.getByRole('button', { name: /切换至/ })).toHaveCount(0);
    await expect(metrics.getByRole('button', { name: '预估费用说明' })).toBeVisible();
  });

  test('概览摘要直达专属看板，含缓存仍按有效口径下钻；隐藏统计条后不丢金额', async ({ page, ipc }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await openPage(page, 'dashboard');
    const summary = page.locator('.usage-summary');
    const lead = summary.getByRole('button', { name: /codex.*专属看板/ });
    await expect(summary.locator('.usage-total')).toBeHidden();
    await expect(summary.locator('.usage-cost')).toBeHidden();
    await page.getByRole('button', { name: '概览含缓存' }).click();
    await expect(summary.locator('.usage-total')).toBeVisible();
    await lead.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: /codex/i })).toBeVisible();
    await expect.poll(async () => (await ipc.calls('get_entity_dashboard')).at(-1)?.args).toMatchObject({
      query: { scope: 'local', range: 'today', tokenMode: 'effective', entity: { kind: 'tool', id: 'codex' } },
    });
    await page.keyboard.press('Escape');
    await expect(lead).toBeFocused();
    await page.getByRole('button', { name: '编辑布局' }).click();
    await page.getByRole('button', { name: '隐藏卡片：统计条' }).click();
    await page.getByRole('button', { name: '完成', exact: true }).click();
    await expect(summary.locator('.usage-cost')).toBeVisible();
    await expect(summary.locator('.usage-total')).toBeVisible();
  });

  test('定位只列出当前可见且有内容的卡片，支持 Esc 退出、键盘跳转并落焦', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 860 });
    await openPage(page, 'dashboard');
    const toggle = page.getByRole('button', { name: '定位卡片' });
    const list = page.getByRole('group', { name: '定位卡片' });
    await toggle.click();
    await expect(list.getByRole('button', { name: '趋势' })).toBeVisible();
    await expect(list.getByRole('button', { name: '热力图' })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press('Tab');
    await expect(list.getByRole('button').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    await expect(list).toHaveCount(0);
    await page.getByRole('button', { name: '编辑布局' }).click();
    // 编辑时也能定位，落在那张卡片的手柄上；按钮不撤，旁边的「编辑布局」不会从指针底下挪开。
    await toggle.click();
    await list.getByRole('button', { name: '用量拆分' }).click();
    await expect(page.getByRole('button', { name: /^移动卡片：用量拆分/ })).toBeFocused();
    await page.getByRole('button', { name: '隐藏卡片：趋势' }).click();
    await page.getByRole('button', { name: '完成', exact: true }).click();
    await toggle.click();
    await expect(list.getByRole('button', { name: '趋势' })).toHaveCount(0);
    await list.getByRole('button', { name: '用量拆分' }).focus();
    await page.keyboard.press('Enter');
    const split = page.locator('[data-layout-card="split"]');
    await expect(split).toBeFocused();
    await expect(split).toBeInViewport();
    await expect(list).toHaveCount(0);
  });

  test('键盘拿起卡片移动，调宽与隐藏，重开后保留', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openPage(page, 'dashboard');
    await page.getByRole('button', { name: '编辑布局' }).click();
    await expect(page.getByRole('region', { name: '编辑概览布局' })).toBeVisible();

    const trend = page.getByRole('button', { name: /^移动卡片：趋势/ });
    await trend.focus();
    await page.keyboard.press('Space');
    await expect(trend).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Home');
    await page.keyboard.press('Space');
    await expect(page.getByRole('button', { name: /^移动卡片：趋势/ })).toBeFocused();
    expect((await cardOrder(page))[0]).toBe('trend');

    await page.getByRole('group', { name: '趋势宽度' }).getByRole('button', { name: '半宽' }).click();
    await expect(page.locator('[data-layout-card="trend"]')).toHaveAttribute('data-width', 'half');
    await page.getByRole('button', { name: '隐藏卡片：Agent 用量' }).click();
    await page.getByRole('button', { name: '完成', exact: true }).click();
    await expect(page.locator('[data-layout-card="tools"]')).toHaveCount(0);

    await reloadSettled(page);
    // 重开后卡片可能晚于页面就绪才渲染，轮询读顺序。
    await expect.poll(async () => (await cardOrder(page))[0]).toBe('trend');
    await expect(page.locator('[data-layout-card="trend"]')).toHaveAttribute('data-width', 'half');
    await expect(page.locator('[data-layout-card="tools"]')).toHaveCount(0);
  });

  test('鼠标拖动手柄排序', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openPage(page, 'dashboard');
    await editAtRest(page);
    const metrics = page.getByRole('button', { name: /^移动卡片：统计条/ });
    const target = page.locator('[data-layout-card="trend"]');
    const from = (await metrics.boundingBox())!;
    const to = (await target.boundingBox())!;
    await page.mouse.move(from.x + 20, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 40, to.y + to.height * 0.8, { steps: 8 });
    await page.mouse.up();
    const order = await cardOrder(page);
    expect(order.indexOf('metrics')).toBeGreaterThan(order.indexOf('trend'));
  });

  test('一键切换「省钱」布局、另存新布局、恢复默认', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openPage(page, 'dashboard');
    await builtInIpc(page, 'set_budget_settings', { settings: { notify: true, rules: [
      { id: 'b1', enabled: true, period: 'month', metric: 'cost', scopeKind: 'all', scopeId: '', limit: 50, warnPercent: 80 },
    ] } });
    const layouts = page.getByRole('radiogroup', { name: '概览布局' });
    await layouts.getByRole('radio', { name: '省钱' }).click();
    await expect(layouts.getByRole('radio', { name: '省钱' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('region', { name: '预算' })).toBeVisible();
    await expect(page.getByRole('meter', { name: /本月 · 全部用量 · 预估费用已用比例/ })).toBeVisible();
    await expect(page.locator('[data-layout-card="heatmap"]')).toHaveCount(0);

    await page.getByRole('button', { name: '编辑布局' }).click();
    await page.getByRole('button', { name: '另存为新布局' }).click();
    await expect(layouts.getByRole('radio', { name: '省钱 副本' })).toHaveAttribute('aria-checked', 'true');
    await page.getByLabel('布局名称').fill('周会');
    await page.getByLabel('布局名称').press('Enter');
    await expect(layouts.getByRole('radio', { name: '周会' })).toBeVisible();
    await page.getByRole('button', { name: '删除布局' }).click();
    await page.getByRole('button', { name: '确认删除' }).click();
    await expect(layouts.getByRole('radio')).toHaveCount(2);

    // 方向键在布局间切换。
    await layouts.getByRole('radio', { name: '省钱' }).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(layouts.getByRole('radio', { name: '日常' })).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: /^隐藏卡片：趋势/ }).click();
    await page.getByRole('button', { name: '恢复默认' }).click();
    await expect(page.getByRole('button', { name: /^隐藏卡片：趋势/ })).toBeVisible();
  });

  test('窄窗口下半宽卡片退回全宽，不出现横向滚动', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 860 });
    await openPage(page, 'dashboard');
    await page.getByRole('radiogroup', { name: '概览布局' }).getByRole('radio', { name: '省钱' }).click();
    const budget = page.locator('[data-layout-card="budget"]');
    const grid = page.locator('.dashboard-layout-grid');
    await expect(budget).toBeVisible();
    const [cardBox, gridBox] = [await budget.boundingBox(), await grid.boundingBox()];
    expect(Math.round(cardBox!.width)).toBe(Math.round(gridBox!.width));
    await expectNoHorizontalOverflow(page);
  });

  test('窄窗口下按上下半边决定落点', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 2400 });
    await openPage(page, 'dashboard');
    await page.getByRole('radiogroup', { name: '概览布局' }).getByRole('radio', { name: '省钱' }).click();
    await editAtRest(page);
    const budgetCard = page.locator('[data-layout-card="budget"]');
    await expect(budgetCard.locator('.budget-overview-card')).toBeVisible();
    const handle = page.getByRole('button', { name: /^移动卡片：统计条/ });
    const target = (await budgetCard.boundingBox())!;
    const from = (await handle.boundingBox())!;
    // 半宽卡片在窄窗口里独占一行：沿左侧竖直拖到它的下半部，应排到它后面。
    await page.mouse.move(from.x + 10, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + 10, target.y + target.height * 0.85, { steps: 8 });
    await page.mouse.up();
    const order = await cardOrder(page);
    expect(order.indexOf('metrics')).toBe(order.indexOf('budget') + 1);
  });

  test('拖到别的卡片再拖回原处松手，顺序不变', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openPage(page, 'dashboard');
    await editAtRest(page);
    const before = await cardOrder(page);
    const handle = page.getByRole('button', { name: /^移动卡片：统计条/ });
    const from = (await handle.boundingBox())!;
    const other = (await page.locator('[data-layout-card="trend"]').boundingBox())!;
    await page.mouse.move(from.x + 20, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(other.x + 40, other.y + other.height * 0.8, { steps: 6 });
    await expect(page.locator('[data-layout-card="trend"]')).toHaveAttribute('data-drop', 'after');
    await page.mouse.move(from.x + 20, from.y + from.height / 2, { steps: 6 });
    await expect(page.locator('[data-drop]')).toHaveCount(0);
    await page.mouse.up();
    expect(await cardOrder(page)).toEqual(before);
  });
});

test.describe('看板来源触控提示', () => {
  test.use({ hasTouch: true });

  test('触屏首次点按不会立即被合成鼠标事件关闭，第二次点按和点到外面可退出', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 860 });
    await openPage(page, 'dashboard');
    const source = page.getByRole('button', { name: '看板数据来源与快照' });
    const tip = page.getByRole('region', { name: '当前看板上下文' }).getByRole('tooltip');
    await source.tap();
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('本机账本');
    // 后两次点按落在同一个位置上：按钮正从按下的样子弹回来时 locator.tap() 会先滚动页面再试，
    // 而页面一滚说明就收起，点按反而又把它打开。
    const box = (await source.boundingBox())!;
    const tapAgain = () => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await tapAgain();
    await expect(tip).toBeHidden();
    await tapAgain();
    await expect(tip).toBeVisible();
    await page.locator('.dashboard-layout .metric-label').filter({ hasText: /^记录数$/ }).tap();
    await expect(tip).toBeHidden();
  });
});
