import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StatsData } from '../../types';
import type { SplitFocus, SplitMetric } from '../../utils/usageSplit';
import { OverviewStage, type OverviewStageProps, type StageSelection } from './OverviewStage';
import { buildStage } from './stageModel';

const tool = (name: string, extra: object) => ({ name, input: 0, output: 0, cached: 0, total: 0, cost: 0, requests: 0, ...extra });
const days = (value: number) => Object.fromEntries(Array.from({ length: 15 }, (_, day) => [`2026-07-${String(day + 1).padStart(2, '0')}`, value]));
const stats = {
  summary: { totalTokens: 3000, inputTokens: 2000, outputTokens: 1000, cachedTokens: 0, totalCost: 45, totalRequests: 30, avgTokensPerReq: 100 },
  tools: {
    codex: tool('codex', { input: 1500, total: 1500, cost: 30, requests: 15, heatmapCost: days(2), heatmapRequests: days(1) }),
    claude: tool('claude', { input: 1500, total: 1500, cost: 15, requests: 15, heatmapCost: days(1), heatmapRequests: days(1) }),
  },
  models: {},
  trends: Object.keys(days(0)).map((date) => ({ date, codex: 100, claude: 100 })),
  heatmap: {},
  history: [],
  comparison: {
    window: { kind: 'monthOverMonth', bucket: 'day' },
    current: { summary: { totalRequests: 30, totalTokens: 3000 }, series: [] },
    previous: { summary: { totalRequests: 20, totalTokens: 2500 }, series: [] },
    delta: {
      tokens: { absolute: 500, percent: 20, direction: 'up' }, cost: { absolute: -5, percent: -10, direction: 'down' },
      requests: { absolute: 10, percent: 50, direction: 'up' },
    },
  },
} as unknown as StatsData;
const now = new Date(2026, 6, 15, 14, 30);

function Harness(props: Partial<OverviewStageProps>) {
  const [metric, setMetric] = useState<SplitMetric>('cost');
  const [focus, setFocus] = useState<SplitFocus | null>(props.focus ?? null);
  const [selection, setSelection] = useState<StageSelection | null>(null);
  const data = props.stats ?? stats;
  return (
    <OverviewStage
      stats={data} model={buildStage(data, { range: 'month', metric, focus, order: ['codex', 'claude'], now })} scope="local" range="month" customRange={null}
      dayStartHour={0} now={now} metric={metric} onMetricChange={setMetric} selection={selection} onSelectionChange={setSelection}
      colors={new Map([['codex', '#111111'], ['claude', '#222222']])} lit={null} legend={false} onZoom={vi.fn()} zoomedFrom={null}
      onZoomOut={vi.fn()} onStep={vi.fn()} {...props} focus={focus} onFocusChange={setFocus}
    />
  );
}

const total = () => screen.getByTestId('overview-total').textContent;
const sentence = () => document.querySelector('.stage-sentence')!;
const box = () => document.querySelector<HTMLElement>('.stage-box')!;

describe('OverviewStage', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(620 + 46);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(292);
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    HTMLElement.prototype.setPointerCapture ??= () => undefined;
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('先给一个数字和它比上期怎样；换指标时数字、对比与图一起换', () => {
    render(<Harness />);
    expect(total()).toBe('≈$45.00');
    expect(sentence()).toHaveTextContent('较上月同期 −10.0%');
    expect(sentence()).toHaveTextContent('3.0K 有效 Token · 30 条');
    fireEvent.click(within(screen.getByRole('group', { name: '看哪个指标' })).getByRole('button', { name: 'Token' }));
    expect(total()).toBe('3.0K');
    expect(sentence()).toHaveTextContent('较上月同期 +20.0%');
  });

  it('只看的模型没有费用时写不可得，不写成零', () => {
    const models = { sonnet: { name: 'sonnet', input: 500, output: 0, cached: 0, total: 500, requests: 3 } };
    const view = render(<Harness stats={{ ...stats, models } as unknown as StatsData} focus={{ dimension: 'model', id: 'sonnet' }} />);
    expect(total()).toBe('不可得');
    expect(sentence()).not.toHaveTextContent('%');
    fireEvent.click(within(screen.getByRole('group', { name: '看哪个指标' })).getByRole('button', { name: 'Token' }));
    expect(total()).toBe('500');
    view.unmount();
    render(<Harness stats={{ ...stats, models: { sonnet: { ...models.sonnet, input: 0, cached: 500 } } } as unknown as StatsData} focus={{ dimension: 'model', id: 'sonnet' }} />);
    expect(total()).toBe('不可得');
  });

  it('只看的模型只有缓存、有效 Token 是零：换到 Token 写零，不换成全部', () => {
    const models = { cached: { name: 'cached', input: 0, output: 0, cached: 900, total: 900, cost: 2, requests: 1 } };
    render(<Harness stats={{ ...stats, models } as unknown as StatsData} focus={{ dimension: 'model', id: 'cached' }} />);
    expect(total()).toBe('≈$2.00');
    fireEvent.click(within(screen.getByRole('group', { name: '看哪个指标' })).getByRole('button', { name: 'Token' }));
    expect(total()).toBe('0');
    expect(sentence()).not.toHaveTextContent('100%');
  });

  it('没有可比的上期就不说涨跌；云端核实不了上期时写基线缺失，不写新增', () => {
    const { unmount } = render(<Harness stats={{ ...stats, comparison: null } as unknown as StatsData} />);
    expect(sentence()).not.toHaveTextContent('较');
    unmount();
    const comparison = {
      window: { kind: 'monthOverMonth', bucket: 'hour' }, current: { series: [] },
      previous: { summary: { totalRequests: 0, totalTokens: 0 }, series: [] },
      delta: { cost: { absolute: 45, percent: null, direction: 'new' } },
    };
    render(<Harness scope="cloud" stats={{ ...stats, comparison } as unknown as StatsData} />);
    expect(sentence()).toHaveTextContent('基线缺失');
    expect(sentence()).not.toHaveTextContent('新增');
  });

  it('只看一个 Agent：数字变成它的，写明占多少；条子按一下就去掉', () => {
    render(<Harness focus={{ dimension: 'agent', id: 'codex' }} />);
    expect(total()).toBe('≈$30.00');
    expect(sentence()).toHaveTextContent('占本月的 67%');
    fireEvent.click(screen.getByRole('button', { name: /去掉.*Codex/ }));
    expect(total()).toBe('≈$45.00');
  });

  it('拖动选一段：数字跟着变；点外面取消；点一根放大到那一天', () => {
    const onZoom = vi.fn();
    render(<Harness onZoom={onZoom} />);
    const at = (x: number) => ({ clientX: x, button: 0, pointerId: 1, pointerType: 'mouse' });
    fireEvent.pointerDown(box(), at(5));
    fireEvent.pointerMove(box(), at(30));
    fireEvent.pointerMove(box(), at(55));
    fireEvent.pointerUp(box(), at(55));
    expect(total()).toBe('≈$9.00');
    expect(screen.getByRole('button', { name: /放大这一段/ })).toBeInTheDocument();
    fireEvent.pointerDown(box(), at(200));
    fireEvent.pointerUp(box(), at(200));
    expect(total()).toBe('≈$45.00');
    expect(onZoom).not.toHaveBeenCalled();
    fireEvent.pointerDown(box(), at(45));
    fireEvent.pointerUp(box(), at(45));
    expect(onZoom).toHaveBeenCalledWith({ range: 'custom', bounds: { start: '2026-07-03', end: '2026-07-03' } });
  });

  it('全部用键盘也能做：方向键看读数，按住 Shift 选一段，Esc 先取消选区再退出放大', () => {
    const onZoomOut = vi.fn();
    render(<Harness zoomedFrom={{ range: 'year', bounds: null }} onZoomOut={onZoomOut} />);
    expect(screen.getByRole('button', { name: '今年' })).toBeInTheDocument();
    box().focus();
    fireEvent.keyDown(box(), { key: 'ArrowLeft' });
    fireEvent.keyDown(box(), { key: 'ArrowLeft', shiftKey: true });
    expect(total()).toBe('≈$6.00');
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(total()).toBe('≈$45.00');
    expect(onZoomOut).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(onZoomOut).toHaveBeenCalledOnce();
  });

  it('触控板左右滑换一段，竖着滑照常滚页面', () => {
    const onStep = vi.fn();
    render(<Harness onStep={onStep} />);
    act(() => { box().dispatchEvent(new WheelEvent('wheel', { deltaY: 200, cancelable: true })); });
    expect(onStep).not.toHaveBeenCalled();
    vi.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(5000);
    act(() => { box().dispatchEvent(new WheelEvent('wheel', { deltaX: -90, cancelable: true })); });
    expect(onStep).toHaveBeenCalledWith(-1);
  });

  it('费用没有逐段数据时，在图上拖不出零费用，也不提示怎么拖', () => {
    const bare = { ...stats, trendCosts: undefined, comparison: undefined, tools: { codex: tool('codex', { cost: 45 }) } } as unknown as StatsData;
    render(<Harness stats={bare} />);
    const before = total();
    fireEvent.pointerDown(box(), { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 50 });
    fireEvent.pointerMove(box(), { pointerId: 1, pointerType: 'mouse', clientX: 200 });
    fireEvent.pointerUp(box(), { pointerId: 1, pointerType: 'mouse', clientX: 200 });
    expect(total()).toBe(before);
    expect(screen.queryByText('点一下放大，拖动只看那一段')).not.toBeInTheDocument();
  });

  it('「总计」画不全时图下写明从哪天画起，画全了就不说', () => {
    const view = render(<Harness range="all" />);
    expect(screen.queryByText(/画起/)).not.toBeInTheDocument();
    view.rerender(<Harness range="all" stats={{ ...stats, summary: { ...stats.summary, totalCost: 900 } }} />);
    expect(screen.getByText(/^图从 7月1日.*画起，更早的只算进大数字。$/)).toBeInTheDocument();
  });
});
