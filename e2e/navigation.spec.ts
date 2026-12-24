import type { Page } from '@playwright/test';
import { enableModelAccess, expect, expectNoHorizontalOverflow, openPage, test } from './fixtures';

// 主要页面：hash 锚点 → 应标为当前页的入口与页内应出现的文案。锚点与 src/hooks/useHashNavigation.ts 一致。
//
// 一级分段（用量 / Agent / 供应商 / 网关 / 路由）只在「模型接入」打开时出现在顶栏；关着时只有用量
// 一页，分段不画，用量子页仍在页头（评审 I1）。
// 这里只断言「该入口在主容器里被标成当前页」，不绑定它住在哪一个 nav 下——
// 否则每次调整外壳层级，这条与层级无关的契约都会假失败。
type Current = { label: string };
const PAGES: { hash: string; current: Current; marker: string }[] = [
  { hash: 'dashboard', current: { label: '概览' }, marker: '有效 Token' },
  { hash: 'records', current: { label: '明细' }, marker: '精确筛选' },
  { hash: 'behavior', current: { label: '会话' }, marker: '会话数' },
  { hash: 'allowances', current: { label: '额度' }, marker: '订阅额度' },
  { hash: 'settings-scan', current: { label: '设置与云端' }, marker: '扫描与启动' },
];

// 需要「模型接入」打开才存在的页面（总开关关闭时顶栏不渲染它们）。
const MODEL_PAGES: { hash: string; current: Current; marker: string }[] = [
  { hash: 'agents', current: { label: 'Agent' }, marker: 'Codex' },
  { hash: 'providers', current: { label: '供应商' }, marker: '添加供应商' },
  { hash: 'gateway', current: { label: '网关' }, marker: 'http://127.0.0.1:3462/v1' },
  { hash: 'routing', current: { label: '路由' }, marker: '新建路由组' },
];

/** 主容器（顶栏 + 页头）里那个被标成当前页的入口；不限定它属于哪个 nav。 */
function currentEntry(page: Page, { label }: Current) {
  return page.locator('header').getByRole('button', { name: label, exact: true });
}

// 覆盖窄窗、平板、AGENTS.md 要求的 1200/1280 走查宽度与宽屏。
const WIDTHS = [420, 768, 1200, 1280, 1440] as const;

for (const width of WIDTHS) {
  test.describe(`${width}px 宽`, () => {
    test.use({ viewport: { width, height: 860 } });

    for (const { hash, current, marker } of PAGES) {
      test(`#${hash} 正常渲染且无横向滚动`, async ({ page }) => {
        await openPage(page, hash);
        await expect(currentEntry(page, current)).toHaveAttribute('aria-current', 'page');
        await expect(page.locator('main').first().getByText(marker, { exact: false }).first()).toBeAttached();
        await expectNoHorizontalOverflow(page);
      });
    }

    // openPage 会先把「模型接入」预置为打开：这四页只在打开时存在。
    for (const { hash, current, marker } of MODEL_PAGES) {
      test(`#${hash} 正常渲染且无横向滚动`, async ({ page }) => {
        await openPage(page, hash);
        await expect(currentEntry(page, current)).toHaveAttribute('aria-current', 'page');
        await expect(page.locator('main').first().getByText(marker, { exact: false }).first()).toBeAttached();
        await expectNoHorizontalOverflow(page);
      });
    }
  });
}

test('模型接入打开后：顶栏与用量页头分段在主要页面之间切换', async ({ page }) => {
  await enableModelAccess(page);
  await currentEntry(page, { label: '用量' }).click();
  const steps: Current[] = [
    { label: '明细' },
    { label: '会话' },
    { label: '额度' },
    { label: '供应商' },
    { label: '设置与云端' },
    { label: '用量' },
  ];
  for (const step of steps) {
    await currentEntry(page, step).click();
    await expect(currentEntry(page, step)).toHaveAttribute('aria-current', 'page');
  }
  // 从别处回到「用量」落在概览。
  await expect(currentEntry(page, { label: '概览' })).toHaveAttribute('aria-current', 'page');
});

test.describe('模型接入关闭时（默认）', () => {
  const primary = (page: Page) => page.getByRole('navigation', { name: '主要页面导航' });

  for (const width of [640, 1280]) {
    test(`顶栏没有一级分段，品牌名可见（${width}px）`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 640 ? 520 : 860 });
      await openPage(page, 'dashboard');
      await expect(page.locator('main').getByText('有效 Token').first()).toBeVisible();
      await expect(primary(page)).toHaveCount(0);
      for (const name of ['Agent', '供应商', '网关', '路由']) {
        await expect(page.locator('header').getByRole('button', { name, exact: true })).toHaveCount(0);
      }
      await expect(page.locator('.topbar-title')).toBeVisible();
      await expect(page.locator('.topbar-title')).toHaveText('TokenLedger');
      await expectNoHorizontalOverflow(page);
    });
  }

  for (const hash of ['agents', 'providers', 'gateway', 'gatewaylog', 'routing']) {
    test(`深链 #${hash} 落到设置的模型接入分区并说明原因`, async ({ page }) => {
      await openPage(page, hash, '', { modelAccess: false });
      await expect(page.getByRole('switch', { name: '模型接入' })).toHaveAttribute('aria-checked', 'false');
      await expect(page.locator('.toast')).toContainText('模型接入已关闭');
      await expect(page).toHaveURL(/#settings-model-access$/);
      await expect(primary(page)).toHaveCount(0);
    });
  }

  test('页面打开后再改 hash 到模型页，同样落到设置；设置页头的「用量」回到刚才的子页', async ({ page }) => {
    await openPage(page, 'records');
    await expect(currentEntry(page, { label: '明细' })).toHaveAttribute('aria-current', 'page');
    await page.evaluate(() => { window.location.hash = 'routing'; });
    await expect(page.getByRole('switch', { name: '模型接入' })).toBeVisible();
    await page.locator('.toolbar-back').click();
    await expect(currentEntry(page, { label: '明细' })).toHaveAttribute('aria-current', 'page');
  });

  test('打开总开关后分段出现且「用量」在最前，再关掉分段消失', async ({ page }) => {
    await enableModelAccess(page);
    await expect(primary(page).getByRole('button')).toHaveText(['用量', 'Agent', '供应商', '网关', '路由']);
    // 开着时设置页头不再重复一个「用量」回程。
    await expect(page.locator('.toolbar-back')).toHaveCount(0);
    await primary(page).getByRole('button', { name: '网关', exact: true }).click();
    await expect(page.locator('main').getByText('http://127.0.0.1:3462/v1').first()).toBeVisible();
    await page.getByRole('button', { name: '设置与云端', exact: true }).click();
    await page.getByRole('switch', { name: '模型接入' }).click();
    // 还有 Agent 指向本地网关时会先问一句；这里只关总开关。
    const closeOnly = page.getByRole('button', { name: '仅关闭', exact: true });
    await expect(closeOnly.or(page.getByRole('switch', { name: '模型接入', checked: false }))).toBeVisible();
    if (await closeOnly.isVisible()) await closeOnly.click();
    await expect(primary(page)).toHaveCount(0);
  });
});
