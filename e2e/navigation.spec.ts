import type { Page } from '@playwright/test';
import { enableModelAccess, expect, expectNoHorizontalOverflow, openPage, switchPage, test } from './fixtures';

// 主要页面：hash 锚点 → 应标为当前页的入口与页内应出现的文案。锚点与 src/hooks/useHashNavigation.ts 一致。
//
// 用量子页的落点随「模型接入」总开关变化（内置网关已改为默认关闭）：
//   - 总开关打开：页头另有一行「用量子页」分段；
//   - 总开关关闭：子页直接并进顶栏「主要页面导航」，不再重复渲染二级分段。
// 因此这里只断言「该入口在主容器的导航里被标成当前页」，不绑定它住在哪一个 nav 下——
// 否则每次调整外壳层级，这条与层级无关的契约都会假失败。
type Current = { label: string };
const PAGES: { hash: string; current: Current; marker: string }[] = [
  { hash: 'dashboard', current: { label: '概览' }, marker: '有效 Token' },
  { hash: 'records', current: { label: '请求' }, marker: '精确筛选' },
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

    // 网关四页只在「模型接入」打开时存在：总开关关闭时，导航里根本没有它们的入口，
    // 直接访问 hash 会落回概览。这一组先用设置页把开关打开，再在站点内切页。
    for (const { hash, current, marker } of MODEL_PAGES) {
      test(`模型接入打开后 #${hash} 正常渲染且无横向滚动`, async ({ page }) => {
        await enableModelAccess(page);
        await switchPage(page, hash);
        await expect(currentEntry(page, current)).toHaveAttribute('aria-current', 'page');
        await expect(page.locator('main').first().getByText(marker, { exact: false }).first()).toBeAttached();
        await expectNoHorizontalOverflow(page);
      });
    }
  });
}

test('顶栏与用量页头分段在主要页面之间切换', async ({ page }) => {
  await enableModelAccess(page);
  await switchPage(page, 'dashboard');
  const steps: Current[] = [
    { label: '请求' },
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
