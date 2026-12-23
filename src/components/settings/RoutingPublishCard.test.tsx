import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type BusyState } from '../../types';
import { RoutingPublishCard, routingPublishStatusText, type RoutingPublishStatus } from './RoutingPublishCard';

const base: RoutingPublishStatus = { state: 'ok', lastPublishedAt: null, flows: 0, error: null };

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

const idle: BusyState = { scan: false, sync: false, wallpaper: false, auth: false, config: false, settings: false, prices: false, db: false };

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
}

function card(enabled: boolean) {
  return <RoutingPublishCard appSettings={{ ...DEFAULT_SETTINGS, routing_publish_enabled: enabled }} busy={idle} onSettingChange={vi.fn()} />;
}

describe('RoutingPublishCard 的状态轮询', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({ ...base, state: 'signed-out' });
  });

  afterEach(() => {
    setVisibility('visible');
    vi.useRealTimers();
  });

  it('关着时不读；打开后立刻读，隐藏时停，回到窗口立刻补读一次', async () => {
    const view = render(card(false));
    await act(async () => { vi.advanceTimersByTime(20_000); });
    expect(invokeMock).not.toHaveBeenCalled();

    view.rerender(card(true));
    await act(async () => { await Promise.resolve(); });
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/登录/)).toBeInTheDocument();

    setVisibility('hidden');
    await act(async () => { vi.advanceTimersByTime(20_000); });
    expect(invokeMock).toHaveBeenCalledTimes(1);
    await act(async () => { setVisibility('visible'); });
    expect(invokeMock).toHaveBeenCalledTimes(2);
  });

  it('关掉以后，在途的读取不再写回；重新打开先显示准备中', async () => {
    let finish!: (value: RoutingPublishStatus) => void;
    invokeMock.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const view = render(card(true));
    view.rerender(card(false));
    await act(async () => { finish({ ...base, state: 'signed-out' }); });
    invokeMock.mockImplementationOnce(() => new Promise(() => undefined));
    view.rerender(card(true));
    expect(screen.getByText(/准备/)).toBeInTheDocument();
    expect(screen.queryByText(/登录/)).not.toBeInTheDocument();
  });
});

describe('routingPublishStatusText', () => {
  it('says nothing is uploaded while off', () => {
    expect(routingPublishStatusText({ ...base, state: 'ok' }, false)).toContain('不上传');
  });

  it('reports each state honestly', () => {
    expect(routingPublishStatusText({ ...base, state: 'signed-out' }, true)).toContain('登录');
    expect(routingPublishStatusText({ ...base, state: 'not-deployed' }, true)).toContain('尚未部署');
    expect(routingPublishStatusText({ ...base, state: 'error', error: 'HTTP 502' }, true)).toContain('HTTP 502');
    expect(routingPublishStatusText(null, true)).toContain('准备');
  });

  it('shows how long ago the last publish was', () => {
    const now = Date.parse('2026-10-24T07:00:00Z');
    const text = routingPublishStatusText({ ...base, lastPublishedAt: '2026-10-24T06:59:30Z', flows: 3 }, true, now);
    expect(text).toContain('30 秒前');
    expect(text).toContain('3 条');
  });
});
