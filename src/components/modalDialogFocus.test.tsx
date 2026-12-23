import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import type { ReactElement } from 'react';
import type { StatsData } from '../types';
import { DashboardDisplayPreferencesDialog } from './DashboardDisplayPreferencesDialog';
import { EntityDashboardModal } from './EntityDashboardModal';
import { ModelsDevImportDialog } from './ModelsDevImportDialog';
import { ShareCardModal } from './ShareCardModal';

/**
 * 四个业务弹窗接线后的焦点行为：同一组断言跑四遍。
 *
 * 事件都发在当前焦点元素上，让它像真实按键一样冒泡，不依赖监听挂在 document 还是 window。
 */
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('../utils/shareCardRenderer', async (importOriginal) => ({
  ...await importOriginal<typeof import('../utils/shareCardRenderer')>(),
  ensureShareCardAssetsReady: vi.fn(async () => undefined),
  renderShareCardToCanvas: vi.fn(() => document.createElement('canvas')),
}));

const STATS: StatsData = {
  summary: { totalTokens: 120, inputTokens: 100, outputTokens: 20, cachedTokens: 30, totalCost: 1, totalRequests: 2, avgTokensPerReq: 60 },
  tools: {}, models: {}, trends: [], heatmap: {}, history: [],
};
const noop = () => {};

interface DialogCase {
  name: string;
  close: string;
  /** 用户把焦点移过去的另一个控件。 */
  other: () => HTMLElement;
  element: (open: boolean, onClose: () => void) => ReactElement | null;
}

const CASES: DialogCase[] = [
  {
    name: '专属看板',
    close: '关闭专属看板',
    other: () => screen.getByRole('button', { name: '在明细中查看' }),
    element: (open, onClose) => open ? (
      <EntityDashboardModal selection={{ kind: 'tool', name: 'codex' }} range="today" scope="local" data={null} loading
        error={null} onClose={onClose} onRetry={noop} onOpenDetails={noop} onOpenEntity={noop} />
    ) : null,
  },
  {
    name: '模型价格导入',
    close: '关闭',
    other: () => screen.getByRole('textbox'),
    element: (open, onClose) => open ? (
      <ModelsDevImportDialog modelKey="gpt-5" observedModel="gpt-5" tools={['codex']}
        currentPrice={{ input: 1, output: 2, cache_input: 0.1, cache_write: 0.2 }} pricesDirty={false} saving={false}
        onClose={onClose} onImport={async () => true} />
    ) : null,
  },
  {
    name: '战报分享',
    close: '关闭弹窗',
    other: () => screen.getByRole('button', { name: '复制图片' }),
    element: (open, onClose) => open ? (
      <ShareCardModal isOpen onClose={onClose} stats={STATS} range="week" scope="local" />
    ) : null,
  },
  {
    name: '显示偏好',
    close: '关闭调整显示',
    other: () => screen.getByRole('button', { name: '完成' }),
    element: (open, onClose) => (
      <DashboardDisplayPreferencesDialog open={open}
        modules={[{ id: 'metrics', label: '统计条', visible: true, width: 'full', widths: ['full', 'half'] }]} sources={[]}
        onClose={onClose} onReset={noop} onModuleVisible={noop} onModuleMove={noop} onModuleWidth={noop}
        onSourceVisible={noop} onSourceMove={noop} />
    ),
  },
];

let main: HTMLElement;
let opener: HTMLButtonElement;

beforeEach(() => {
  vi.mocked(invoke).mockResolvedValue({ query: 'gpt-5', fetchedAt: '2026-08-21T02:10:00.000Z', cacheStatus: 'fresh', warning: null, candidates: [] });
  main = document.createElement('section');
  main.id = 'main-content';
  main.tabIndex = -1;
  opener = document.createElement('button');
  main.append(opener);
  document.body.append(main);
  opener.focus();
});

afterEach(() => main.remove());

function press(key: string, init: KeyboardEventInit = {}) {
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });
}

describe.each(CASES)('$name的焦点', ({ close, other, element }) => {
  /** 像 App 一样：每次渲染都给一个新的内联 onClose，关闭后由父组件收起弹窗。 */
  async function openDialog() {
    const closed = vi.fn();
    const view = render(<div>{element(true, () => closed(1))}</div>);
    const show = (open: boolean, version: number) => view.rerender(<div>{element(open, () => closed(version))}</div>);
    await waitFor(() => expect(screen.getByRole('button', { name: close })).toHaveFocus());
    // 等异步内容落定，免得控件还禁用着。
    await waitFor(() => expect(other()).toBeEnabled());
    return { closed, show };
  }

  it('父组件重新渲染不抢走焦点，Escape 调用最新的关闭回调', async () => {
    const { closed, show } = await openDialog();
    act(() => other().focus());
    show(true, 2);
    await act(() => new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); }));
    expect(other()).toHaveFocus();
    press('Escape');
    expect(closed.mock.calls).toEqual([[2]]);
  });

  it('关闭后焦点回到打开它的元素', async () => {
    const { show } = await openDialog();
    show(false, 1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('打开它的元素已脱离文档时，关闭后焦点退回主内容区', async () => {
    const { show } = await openDialog();
    opener.remove();
    show(false, 1);
    expect(main).toHaveFocus();
  });
});

it('专属看板下钻到另一个对象时焦点回到关闭按钮，关闭后仍还给最初的元素', async () => {
  const board = (name: string) => (
    <EntityDashboardModal selection={{ kind: 'model', name }} range="today" scope="local" data={null} loading
      error={null} onClose={noop} onRetry={noop} onOpenDetails={noop} onOpenEntity={noop} />
  );
  const view = render(<div>{board('gpt-5')}</div>);
  const close = screen.getByRole('button', { name: '关闭专属看板' });
  await waitFor(() => expect(close).toHaveFocus());
  act(() => screen.getByRole('button', { name: '在明细中查看' }).focus());
  view.rerender(<div>{board('gpt-5-codex')}</div>);
  await waitFor(() => expect(close).toHaveFocus());
  view.rerender(<div />);
  expect(opener).toHaveFocus();
});
