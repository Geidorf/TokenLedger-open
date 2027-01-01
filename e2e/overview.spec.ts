import type { Page } from '@playwright/test';
import { expect, expectNoHorizontalOverflow, openPage, reloadSettled, test } from './fixtures';

const total = (page: Page) => page.getByTestId('overview-total');
/** 换时间段后数字会滚到新值：停下来再读。 */
async function settledTotal(page: Page) {
  let last = '';
  await expect.poll(async () => {
    const now = (await total(page).textContent()) ?? '';
    const same = now === last;
    last = now;
    return same;
  }, { intervals: [300] }).toBe(true);
  return last;
}
const range = (page: Page, name: string) => page.getByRole('group', { name: '统计时间范围' }).getByRole('button', { name, exact: true });
const openMore = (page: Page) => page.getByRole('button', { name: /^更多分析/ }).click();
/** 图上第几根柱子的横坐标（视口坐标）。 */
async function bar(page: Page, index: number, count: number) {
  const box = (await page.locator('.stage-plot').boundingBox())!;
  const width = box.width - 46;
  return { x: box.x + (index + 0.5) / count * width, y: box.y + box.height / 2 };
}

test.describe('概览主图', () => {
  test('拖出一段只看那一段，拖边缘加长，点外面取消', async ({ page }) => {
    await openPage(page, 'dashboard');
    await range(page, '本月').click();
    await expect(page.locator('.period-stepper')).toContainText('2026年7月');
    const whole = await settledTotal(page);
    const [from, to] = [await bar(page, 3, 31), await bar(page, 6, 31)];
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
    const chip = page.getByRole('button', { name: /^去掉.*7\/4–7\/7/ });
    await expect(chip).toBeVisible();
    await expect(total(page)).not.toHaveText(whole);
    await expect(page.locator('.stage-sentence')).toContainText('占本月的');

    const edge = (await page.locator('.stage-plot').boundingBox())!;
    const right = edge.x + 7 / 31 * (edge.width - 46);
    await page.mouse.move(right, from.y);
    await page.mouse.down();
    await page.mouse.move(right + 2 / 31 * (edge.width - 46), from.y, { steps: 4 });
    await page.mouse.up();
    await expect(page.getByRole('button', { name: /^去掉.*7\/4–7\/9/ })).toBeVisible();

    const outside = await bar(page, 12, 31);
    await page.mouse.click(outside.x, outside.y);
    await expect(total(page)).toHaveText(whole);
  });

  test('点一天放大到那一天，返回按钮回到刚才那个月', async ({ page }) => {
    await openPage(page, 'dashboard');
    await range(page, '本月').click();
    await expect(page.locator('.period-stepper')).toContainText('2026年7月');
    const whole = await settledTotal(page);
    const day = await bar(page, 9, 31);
    await page.mouse.click(day.x, day.y);
    await expect(page.locator('.period-stepper')).toContainText('7月10日');
    const back = page.locator('.stage-back');
    await expect(back).toHaveText('本月');
    await back.click();
    await expect(range(page, '本月')).toHaveAttribute('aria-pressed', 'true');
    await expect(total(page)).toHaveText(whole);
    await expect(back).toHaveCount(0);
  });

  test('新数据没到时连点同一天，返回仍是刚才那个月', async ({ page }) => {
    await openPage(page, 'dashboard');
    await range(page, '本月').click();
    await expect(page.locator('.period-stepper')).toContainText('2026年7月');
    await settledTotal(page);
    await page.evaluate(() => {
      const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, ...rest: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
      const real = internals.invoke.bind(internals);
      internals.invoke = async (cmd, ...rest) => {
        if (cmd === 'get_cached_stats') await new Promise((done) => setTimeout(done, 800));
        return real(cmd, ...rest);
      };
    });
    const day = await bar(page, 9, 31);
    await page.mouse.click(day.x, day.y);
    await expect(page.locator('.period-stepper')).toContainText('7月10日');
    await page.mouse.click(day.x, day.y);
    const back = page.locator('.stage-back');
    await expect(back).toHaveText('本月');
    await back.click();
    await expect(range(page, '本月')).toHaveAttribute('aria-pressed', 'true');
  });

  test('点「花在哪」的一行，图与数字只看它；看板入口打开它的专属看板，关闭后焦点回来', async ({ page, ipc }) => {
    await openPage(page, 'dashboard');
    const whole = await settledTotal(page);
    const split = page.locator('.usage-split');
    await split.getByRole('button', { name: /^Codex/, pressed: false }).click();
    await expect(total(page)).not.toHaveText(whole);
    await page.getByRole('button', { name: '去掉：Codex' }).click();
    await expect(total(page)).toHaveText(whole);

    const open = split.getByRole('button', { name: '打开 Codex 专属看板' });
    await open.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: /codex/i })).toBeVisible();
    await expect.poll(async () => (await ipc.calls('get_entity_dashboard')).at(-1)?.args).toMatchObject({
      query: { scope: 'local', range: 'today', tokenMode: 'effective', entity: { kind: 'tool', id: 'codex' } },
    });
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
  });

  test('前后一段：往前看上个月，再往后回到这个月', async ({ page }) => {
    await openPage(page, 'dashboard');
    await range(page, '本月').click();
    const stepper = page.locator('.period-stepper');
    await expect(stepper.getByRole('button', { name: '往后一段' })).toBeDisabled();
    await stepper.getByRole('button', { name: '往前一段' }).click();
    await expect(stepper).toContainText('2026年6月');
    await stepper.getByRole('button', { name: '往后一段' }).click();
    await expect(range(page, '本月')).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('更多分析', () => {
  test('平时收着；展开后刷新页面仍展开；从指标直达对应走势并接续键盘操作', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 800 });
    await openPage(page, 'dashboard');
    const chart = page.getByRole('region', { name: '趋势与对比看板' });
    await expect(total(page)).toBeVisible();
    await expect(chart).toHaveCount(0);
    await openMore(page);
    await expect(chart).toBeVisible();
    await reloadSettled(page);
    await expect(chart).toBeVisible();

    const metrics = page.getByRole('region', { name: '核心指标概览' });
    await metrics.getByRole('button', { name: /切换至费用视角/ }).focus();
    await page.keyboard.press('Enter');
    const costTrack = chart.getByRole('button', { name: '切换至费用视角' });
    await expect(costTrack).toHaveAttribute('aria-pressed', 'true');
    await expect(costTrack).toBeFocused();
    await expect(chart.locator('.chart-fill')).toBeInViewport({ ratio: 0.95 });
  });

  test('有异常才在主图下说一句，点开直接到那张卡', async ({ page }) => {
    await openPage(page, 'dashboard');
    await page.getByRole('button', { name: '看是哪些' }).click();
    const card = page.locator('#overview-anomaly');
    await expect(card).toBeFocused();
    await expect(card).toBeInViewport();
    await expect(page.getByRole('button', { name: '看是哪些' })).toHaveCount(0);
  });
});

test('手机宽度：展开更多分析后也不横向滚动', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPage(page, 'dashboard');
  await expect(total(page)).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await openMore(page);
  await expect(page.getByRole('region', { name: '趋势与对比看板' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test.describe('触屏', () => {
  test.use({ hasTouch: true });

  test('点一天放大；来源说明首次点按不会立即被合成鼠标事件关闭，再点与点外面可退出', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 860 });
    await openPage(page, 'dashboard');
    await range(page, '本月').tap();
    const day = await bar(page, 9, 31);
    await page.touchscreen.tap(day.x, day.y);
    await expect(page.locator('.period-stepper')).toContainText('7月10日');

    await page.getByRole('button', { name: /^更多分析/ }).tap();
    const source = page.getByRole('button', { name: '看板数据来源与快照' });
    const tip = page.getByRole('region', { name: '当前看板上下文' }).getByRole('tooltip');
    await source.scrollIntoViewIfNeeded();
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
    await page.locator('.overview-card .metric-label').filter({ hasText: /^记录数$/ }).tap();
    await expect(tip).toBeHidden();
  });
});
