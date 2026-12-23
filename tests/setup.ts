import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';

// findBy / waitFor 默认只等 1 秒。整页组件的首次渲染加一次按角色查询，在满载机器上就会超过它：
// 用例单独跑全绿、全量跑偶发红。等待只在条件不成立时才耗时，放宽不会拖慢通过的用例；
// 仍小于 vitest.config.ts 的 testTimeout，真卡住时报的还是「找不到什么」而不是整条超时。
configure({ asyncUtilTimeout: 8_000 });

/**
 * `@tauri-apps/api/event` 的 `unlisten()` 是异步的：`clearMocks()` 之后才落地的取消订阅会调到
 * `window.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener`，而那个对象已被清掉，于是抛出未处理的
 * rejection（实测出现过两条：`unregisterListener is not a function`）。
 *
 * 它不会让任何用例失败，只会让汇总多出「Errors」——**假噪音比假红更难查**，因为它看起来像代码有问题。
 * 这里在每个用例前后各补一次空实现，让「测试拆掉 mock」与「监听器稍后取消订阅」的先后顺序不再影响结果。
 */
const EVENT_INTERNALS = '__TAURI_EVENT_PLUGIN_INTERNALS__';

function ensureUnlisten(): void {
  const holder = globalThis as unknown as Record<string, unknown>;
  const internals = (holder[EVENT_INTERNALS] ??= {}) as Record<string, unknown>;
  if (typeof internals.unregisterListener !== 'function') {
    internals.unregisterListener = () => {};
  }
}

beforeEach(ensureUnlisten);
afterEach(ensureUnlisten);
