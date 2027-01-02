import { test as base, expect, type Locator, type Page } from '@playwright/test';
// 引入类型同时带入 window.__TOKENLEDGER_E2E__ 的全局声明。
import type { E2eIpcCall, E2eIpcOverride } from '../src/devMockE2e';
import type { IpcCommand, IpcResponses } from './ipcResponses';

/**
 * 所有 E2E 用例共用的夹具。
 *
 * - 时钟固定在 devMockTauri 的 mockNow（2026-07-15 14:30，Asia/Shanghai），
 *   「今日 / 更新于」等文案与截图因此可重复。
 * - 网络封闭：除 Vite 开发服务器外的请求一律中止并记下，用例结束时断言为空，
 *   防止页面悄悄依赖外部服务。
 * - 页面未捕获异常与 console.error 让用例失败。
 * - `ipc` 夹具在页面脚本运行前写入 window.__TOKENLEDGER_E2E__，按命令覆盖
 *   mock 回包或制造错误，并读回前端实际发出的 IPC 调用（见 src/devMockE2e.ts）。
 */
export const MOCK_NOW = '2026-07-15T14:30:00+08:00';

export type IpcOverride<C extends IpcCommand> = { value: IpcResponses[C] } | { error: string };
export type IpcCall = E2eIpcCall;

export interface IpcFixture {
  /** 在 page.goto 之前调用对首次加载生效；页面已打开时也会立即改当前页。 */
  override<C extends IpcCommand>(cmd: C, override: IpcOverride<C>): Promise<void>;
  /** 去掉某命令的覆盖，回到 devMockTauri 的内置回包。 */
  restore(cmd: IpcCommand): Promise<void>;
  /** 读回到目前为止的 IPC 调用，可按命令过滤。 */
  calls(cmd?: string): Promise<IpcCall[]>;
  /** 模拟后端推送事件，例如 `stats-updated`。 */
  emit(event: string, payload?: unknown): Promise<void>;
  /** 打开页面前调用：之后这条命令先不回包，停在「进行中」，直到 `release`。 */
  hold(cmd: string): Promise<void>;
  /** 放行被 `hold` 按住的命令（只作用于当前页面，重新加载后又会按住）。 */
  release(cmd: string): Promise<void>;
}

// 已知、与用例无关的控制台噪声。新增条目必须写明来源。
const IGNORED_CONSOLE_ERRORS: RegExp[] = [];

/** WebKit 在文档被丢弃时给未落定的动态 import 的报错。 */
const ABORTED_IMPORT = /Importing a module script failed/;
/** 正处在 `reloadSettled` 里的页面。 */
const reloading = new WeakSet<Page>();

export const test = base.extend<{ ipc: IpcFixture; guard: void }>({
  ipc: async ({ page }, use) => {
    await use({
      async override(cmd, override) {
        const install = ([name, value]: readonly [string, E2eIpcOverride]) => {
          const harness = (window.__TOKENLEDGER_E2E__ ??= {});
          (harness.overrides ??= {})[name] = value;
        };
        // 之后每次加载都生效；init script 按注册顺序执行，后写的覆盖先写的。
        await page.addInitScript(install, [cmd, override] as const);
        // 页面已打开时同步改当前页，用来模拟「重试后恢复」之类的状态切换。
        if (page.url() !== 'about:blank') await page.evaluate(install, [cmd, override] as const);
      },
      async restore(cmd) {
        const remove = (name: string) => { delete window.__TOKENLEDGER_E2E__?.overrides?.[name]; };
        await page.addInitScript(remove, cmd);
        if (page.url() !== 'about:blank') await page.evaluate(remove, cmd);
      },
      async hold(cmd) {
        await page.addInitScript((name) => { ((window.__TOKENLEDGER_E2E__ ??= {}).holds ??= {})[name] = true; }, cmd);
      },
      async release(cmd) {
        await page.evaluate((name) => { delete window.__TOKENLEDGER_E2E__?.holds?.[name]; }, cmd);
      },
      async calls(cmd) {
        const all = await page.evaluate(() => window.__TOKENLEDGER_E2E__?.calls ?? []);
        return cmd ? all.filter(call => call.cmd === cmd) : all;
      },
      async emit(event, payload) {
        await page.evaluate(([name, data]) => window.__TOKENLEDGER_E2E__?.emit?.(name as string, data), [event, payload] as const);
      },
    });
  },

  guard: [async ({ page, baseURL }, use) => {
    const origin = new URL(baseURL!).origin;
    const blocked: string[] = [];
    const errors: string[] = [];

    await page.clock.setFixedTime(new Date(MOCK_NOW));
    await page.addInitScript(() => {
      window.__TOKENLEDGER_E2E__ ??= {};
    });
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith(origin) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
      blocked.push(url);
      return route.abort('blockedbyclient');
    });
    page.on('pageerror', (error) => {
      // 重新加载会丢弃旧文档；WebKit 把旧文档里还没落定的动态 import 报成这条异常，不是页面的问题。
      // 只在 reloadSettled 进行期间放过，其余时候照常算页面异常。
      if (reloading.has(page) && ABORTED_IMPORT.test(error.message)) return;
      errors.push(`pageerror: ${error.message}`);
    });
    page.on('console', message => {
      if (message.type() !== 'error') return;
      const text = message.text();
      if (IGNORED_CONSOLE_ERRORS.some(pattern => pattern.test(text))) return;
      errors.push(`console.error: ${text}`);
    });

    await use();

    expect(blocked, '页面不应请求开发服务器以外的地址').toEqual([]);
    expect(errors, '页面不应有未捕获异常或 console.error').toEqual([]);
  }, { auto: true }],
});

export { expect };

const MODEL_PAGE_HASHES = ['agents', 'providers', 'gateway', 'gatewaylog', 'routing'];

/**
 * 让之后的每次整页加载都以「模型接入」打开（或关闭）的状态起步。dev mock 的设置只存在内存里，
 * 一次整页加载就回到默认的关闭，所以要在页面脚本运行前写进接缝。
 */
export async function presetModelAccess(page: Page, enabled: boolean) {
  await page.addInitScript((value) => { (window.__TOKENLEDGER_E2E__ ??= {}).modelAccess = value; }, enabled);
}

/**
 * 打开某个 hash 页面并等主区域渲染完成；`query` 如 `?lang=en`。
 *
 * Agent、供应商、网关、路由四页只在「模型接入」打开时存在（关闭时落到设置的模型接入分区），
 * 所以直接打开它们时先把总开关预置为打开；要看关闭时的落点传 `{ modelAccess: false }`。
 */
export async function openPage(page: Page, hash: string, query = '', options: { modelAccess?: boolean } = {}) {
  if (options.modelAccess !== undefined) await presetModelAccess(page, options.modelAccess);
  else if (MODEL_PAGE_HASHES.includes(hash)) await presetModelAccess(page, true);
  await page.goto(`/${query}#${hash}`);
  await expect(page.locator('main').first()).toBeVisible();
}

/** 让概览的「更多分析」一打开就是展开的：打开页面前调用。 */
export async function expandOverview(page: Page) {
  await page.addInitScript(() => localStorage.setItem('tokenledger.overview.more', 'true'));
}

/** 让会话页的「更多分析」一打开就是展开的：打开页面前调用。 */
export async function expandSessions(page: Page) {
  await page.addInitScript(() => localStorage.setItem('tokenledger.sessions.more', 'true'));
}

/** 打开托盘面板视图：它是独立窗口，没有主区域，等额度条画出来为止。 */
export async function openWidget(page: Page) {
  await page.goto('/?view=widget');
  await expect(page.locator('.wl-qbar').first()).toBeVisible();
}

/**
 * 在设置里亲手打开「模型接入」总开关（内置网关默认关闭），并等侧栏出现「接入」。
 *
 * 之后要用站点内的 hash 导航而不是 `page.goto`：dev mock 的设置只存在内存里，
 * 一次整页加载就会回到默认值（需要跨加载保持时用 `presetModelAccess`）。
 */
export async function enableModelAccess(page: Page) {
  await openPage(page, 'settings-model-access');
  const toggle = page.getByRole('switch', { name: '模型接入' });
  if ((await toggle.getAttribute('aria-checked')) === 'true') return;
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('navigation', { name: '主要页面导航' })).toBeVisible();
}

/**
 * 重新加载并等主区域渲染完成。
 *
 * 先等网络空闲，让懒加载的分区模块尽量取完。即便如此，WebKit 仍会把重新加载那一刻旧文档里
 * 没落定的动态 import 报成「Importing a module script failed」（图表运行时每次换数据都会
 * 再 import 一次），所以守卫在这段时间里放过这一条，新文档加载完成后恢复。
 */
export async function reloadSettled(page: Page) {
  await page.waitForLoadState('networkidle');
  reloading.add(page);
  try {
    await page.reload();
  } finally {
    reloading.delete(page);
  }
  await expect(page.locator('main').first()).toBeVisible();
}

/**
 * 断言控件的文字没有被裁掉。
 *
 * 只查页面宽度看不出两种情况：文字被定宽的弹性子项截断，或者落在没有可见滚动条的横向滚动区外。
 * 用软断言：一次运行列出同一画面里所有被裁的控件。
 */
export async function expectLabelFits(control: Locator, context = '') {
  await expect(control).toBeVisible();
  const { overflow, text } = await control.evaluate((node) => {
    const box = node.getBoundingClientRect();
    let left = Math.max(0, box.left);
    let right = Math.min(innerWidth, box.right);
    for (let parent: Element | null = node; parent && parent !== document.body; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowX === 'visible') continue;
      const info = parent.getBoundingClientRect();
      left = Math.max(left, info.left + parent.clientLeft);
      right = Math.min(right, info.left + parent.clientLeft + parent.clientWidth);
    }
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let worst = 0;
    while (walker.nextNode()) {
      if (!walker.currentNode.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(walker.currentNode);
      for (const rect of range.getClientRects()) {
        if (!rect.width || !rect.height) continue;
        worst = Math.max(worst, left - rect.left, rect.right - right);
      }
    }
    return { overflow: worst, text: node.textContent };
  });
  expect.soft(overflow, `文字被裁：${text}${context && `（${context}）`}`).toBeLessThanOrEqual(1);
}

/** 断言页面在当前视口宽度下没有横向滚动。 */
export async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, '页面不应出现横向滚动').toBeLessThanOrEqual(1);
}

/**
 * 读 devMockTauri 对某命令的内置回包（页面已打开、该命令尚未覆盖时调用），
 * 用例在它上面改几个字段再 `ipc.override`，不必手写整份统计。
 */
export async function builtInIpc<C extends IpcCommand>(page: Page, cmd: C, args?: Record<string, unknown>): Promise<IpcResponses[C]> {
  return page.evaluate(([name, payload]) => {
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    return internals.invoke(name as string, payload ?? {});
  }, [cmd, args] as const) as Promise<IpcResponses[C]>;
}
