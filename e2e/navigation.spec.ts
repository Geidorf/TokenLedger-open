import type { Locator, Page } from '@playwright/test';
import { enableModelAccess, expect, expectNoHorizontalOverflow, openPage, test } from './fixtures';

// 主要页面：hash 锚点 → 应标为当前页的入口与页内应出现的文案。锚点与 src/hooks/useHashNavigation.ts 一致。
//
// 一级入口在侧栏；账目与接入各有几页，在页头用分段切换。「接入」只在「模型接入」打开时出现（评审 I1）。
// 这里断言「这一页对应的入口都标成当前页」，不限定它们住在哪个容器里。
type Current = { side: string; sub?: string };
const PAGES: { hash: string; current: Current; marker: string }[] = [
  { hash: 'dashboard', current: { side: '概览' }, marker: '有效 Token' },
  { hash: 'records', current: { side: '账目', sub: '明细' }, marker: '有效 Token' },
  { hash: 'behavior', current: { side: '账目', sub: '会话' }, marker: '个会话，合计' },
  { hash: 'allowances', current: { side: '额度' }, marker: '刷新额度' },
  { hash: 'settings-scan', current: { side: '设置与云端' }, marker: '通用' },
];

// 需要「模型接入」打开才存在的页面（总开关关闭时侧栏没有「接入」）。
const MODEL_PAGES: { hash: string; current: Current; marker: string }[] = [
  { hash: 'agents', current: { side: '接入', sub: 'Agent' }, marker: 'Codex' },
  { hash: 'providers', current: { side: '接入', sub: '供应商' }, marker: '添加供应商' },
  { hash: 'gateway', current: { side: '接入', sub: '网关' }, marker: 'http://127.0.0.1:3462/v1' },
  { hash: 'routing', current: { side: '接入', sub: '路由' }, marker: '新建路由组' },
];

const sidebar = (page: Page) => page.getByRole('navigation', { name: '主要页面导航' });
const subPages = (page: Page) => page.getByRole('navigation', { name: /子页$/ });
const entry = (nav: Locator, name: string) => nav.getByRole('button', { name, exact: true });

async function expectCurrent(page: Page, { side, sub }: Current) {
  await expect(entry(sidebar(page), side)).toHaveAttribute('aria-current', 'page');
  await expect(sidebar(page).locator('[aria-current="page"]')).toHaveCount(1);
  if (sub) await expect(entry(subPages(page), sub)).toHaveAttribute('aria-current', 'page');
  else await expect(subPages(page)).toHaveCount(0);
}

// 覆盖窄窗、平板、AGENTS.md 要求的 1200/1280 走查宽度与宽屏。
const WIDTHS = [420, 768, 1200, 1280, 1440] as const;

for (const width of WIDTHS) {
  test.describe(`${width}px 宽`, () => {
    test.use({ viewport: { width, height: 860 } });

    for (const { hash, current, marker } of PAGES) {
      test(`#${hash} 正常渲染且无横向滚动`, async ({ page }) => {
        await openPage(page, hash);
        await expectCurrent(page, current);
        await expect(page.locator('main').first().getByText(marker, { exact: false }).first()).toBeAttached();
        await expectNoHorizontalOverflow(page);
      });
    }

    // openPage 会先把「模型接入」预置为打开：这四页只在打开时存在。
    for (const { hash, current, marker } of MODEL_PAGES) {
      test(`#${hash} 正常渲染且无横向滚动`, async ({ page }) => {
        await openPage(page, hash);
        await expectCurrent(page, current);
        await expect(page.locator('main').first().getByText(marker, { exact: false }).first()).toBeAttached();
        await expectNoHorizontalOverflow(page);
      });
    }
  });
}

test('侧栏与页头分段在主要页面之间切换；回到一组时落在上次看的那一页', async ({ page }) => {
  await enableModelAccess(page);
  await entry(sidebar(page), '账目').click();
  await expectCurrent(page, { side: '账目', sub: '明细' });
  await entry(subPages(page), '会话').click();
  await expectCurrent(page, { side: '账目', sub: '会话' });
  await entry(sidebar(page), '接入').click();
  await expectCurrent(page, { side: '接入', sub: 'Agent' });
  await entry(subPages(page), '供应商').click();
  await entry(sidebar(page), '额度').click();
  await expectCurrent(page, { side: '额度' });
  await entry(sidebar(page), '账目').click();
  await expectCurrent(page, { side: '账目', sub: '会话' });
  await entry(sidebar(page), '接入').click();
  await expectCurrent(page, { side: '接入', sub: '供应商' });
  await entry(sidebar(page), '设置与云端').click();
  await expectCurrent(page, { side: '设置与云端' });
});

test.describe('搜索或跳转', () => {
  const palette = (page: Page) => page.getByRole('dialog', { name: '搜索或跳转' });

  test('快捷键打开，输入几个字回车就到；再按一次收起，焦点还回原处', async ({ page }) => {
    await openPage(page, 'dashboard');
    const launcher = page.getByRole('button', { name: /搜索或跳转/ });
    await launcher.focus();
    await page.keyboard.press('Control+k');
    await expect(palette(page).getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Control+k');
    await expect(palette(page)).toHaveCount(0);
    await expect(launcher).toBeFocused();

    await launcher.click();
    await palette(page).getByRole('combobox').fill('会话');
    await page.keyboard.press('Enter');
    await expectCurrent(page, { side: '账目', sub: '会话' });
  });

  test('旧说法也找得到；没有对上的就直说', async ({ page }) => {
    await openPage(page, 'dashboard');
    await page.keyboard.press('Control+k');
    await palette(page).getByRole('combobox').fill('壁纸');
    await expect(palette(page).getByRole('option').first()).toContainText('壁纸');
    await palette(page).getByRole('combobox').fill('没有这一项');
    await expect(palette(page).getByRole('option')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(palette(page)).toHaveCount(0);
  });
});

test.describe('模型接入关闭时（默认）', () => {
  for (const width of [640, 1280]) {
    test(`侧栏没有「接入」，其余入口都在（${width}px）`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 640 ? 520 : 860 });
      await openPage(page, 'dashboard');
      await expect(page.getByTestId('overview-total')).toBeVisible();
      await expect(sidebar(page).getByRole('button')).toHaveText(['概览', '额度', '账目', '设置与云端']);
      for (const button of await sidebar(page).getByRole('button').all()) await expect(button).toBeInViewport({ ratio: 1 });
      await expectNoHorizontalOverflow(page);
    });
  }

  for (const hash of ['agents', 'providers', 'gateway', 'gatewaylog', 'routing']) {
    test(`深链 #${hash} 落到设置的模型接入分区并说明原因`, async ({ page }) => {
      await openPage(page, hash, '', { modelAccess: false });
      await expect(page.getByRole('switch', { name: '模型接入' })).toHaveAttribute('aria-checked', 'false');
      await expect(page.locator('.toast')).toContainText('模型接入已关闭');
      await expect(page).toHaveURL(/#settings-model-access$/);
      await expect(entry(sidebar(page), '接入')).toHaveCount(0);
    });
  }

  test('打开总开关后「接入」出现，再关掉就消失', async ({ page }) => {
    await enableModelAccess(page);
    await expect(sidebar(page).getByRole('button')).toHaveText(['概览', '额度', '账目', '接入', '设置与云端']);
    await entry(sidebar(page), '接入').click();
    await entry(subPages(page), '网关').click();
    await expect(page.locator('main').getByText('http://127.0.0.1:3462/v1').first()).toBeVisible();
    await entry(sidebar(page), '设置与云端').click();
    await page.getByRole('switch', { name: '模型接入' }).click();
    // 还有 Agent 指向本地网关时会先问一句；这里只关总开关。
    const closeOnly = page.getByRole('button', { name: '仅关闭', exact: true });
    await expect(closeOnly.or(page.getByRole('switch', { name: '模型接入', checked: false }))).toBeVisible();
    if (await closeOnly.isVisible()) await closeOnly.click();
    await expect(entry(sidebar(page), '接入')).toHaveCount(0);
  });
});
