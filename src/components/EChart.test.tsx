import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stubWebAnimations } from '../../tests/webAnimations';
import { EChart } from './EChart';

const { calls, finished, made } = vi.hoisted(() => ({
  calls: [] as string[],
  finished: vi.fn(),
  made: [] as Array<{ canvas: HTMLCanvasElement; width: number; height: number }>,
}));
vi.mock('../echartsRuntime', () => ({
  init: (host: HTMLElement) => {
    const chart = { canvas: document.createElement('canvas'), width: 0, height: 0 };
    chart.canvas.width = 300;
    chart.canvas.height = 150;
    host.append(document.createElement('div'));
    host.firstElementChild!.append(chart.canvas);
    made.push(chart);
    return {
      setOption: (option: { name: string }) => { calls.push(`设 ${option.name}`); },
      resize: (size: { width: number; height: number }) => { Object.assign(chart, size); calls.push(`画 ${size.width}×${size.height}`); },
      getZr: () => ({ storage: { traverse: (visit: (element: object) => void) => visit({ stopAnimation: finished }) }, flush: () => { calls.push('上屏'); } }),
      dispatchAction: ({ type, x, y }: { type: string; x: number; y: number }) => { calls.push(`${type} ${x},${y}`); },
      getWidth: () => chart.width,
      getHeight: () => chart.height,
      on: vi.fn(),
      off: vi.fn(),
      dispose: vi.fn(),
    };
  },
}));

const animations = stubWebAnimations();
let place = { top: 0, bottom: 200 };
let sizeChanged: (width: number, height: number) => void;

beforeEach(() => {
  place = { top: 0, bottom: 200 };
  calls.length = 0;
  made.length = 0;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => place as DOMRect);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(200);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ fillRect: vi.fn(), drawImage: vi.fn() }) as unknown as null);
  vi.stubGlobal('ResizeObserver', class {
    constructor(report: (entries: Array<{ contentRect: { width: number; height: number } }>) => void) {
      sizeChanged = (width, height) => report([{ contentRect: { width, height } }]);
    }
    observe() {}
    disconnect() {}
  });
});

afterEach(() => {
  document.documentElement.removeAttribute('data-theme');
  animations.restore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  finished.mockClear();
});

const outgoing = () => animations.live().filter(({ target }) => (target as HTMLElement).dataset.outgoing);

it('第一次画出来就是画完的样子，不先画空坐标轴再补', async () => {
  render(<EChart option={{ name: '今日' }} />);
  await waitFor(() => expect(calls).toEqual(['设 今日', '画 400×200', '上屏']));
  expect(finished).toHaveBeenCalledWith(undefined, true);
});

it('图表库在了之后，换数据当场就画，旧图盖在上面淡出', async () => {
  animations.install();
  const { rerender } = render(<EChart option={{ name: '今日' }} />);
  await waitFor(() => expect(calls).toHaveLength(3));

  rerender(<EChart option={{ name: '本月' }} />);
  expect(calls.slice(3)).toEqual(['设 本月', '画 400×200', '上屏']);
  expect(outgoing().map(({ frames }) => frames)).toEqual([{ opacity: [1, 0] }]);

  // 没淡完又换：两张叠在一起的样子接着淡，始终只有一张盖着。
  rerender(<EChart option={{ name: '今年' }} />);
  expect(document.querySelectorAll('canvas[data-outgoing]')).toHaveLength(1);
  act(() => { outgoing()[1].onfinish?.(); });
  expect(document.querySelectorAll('canvas[data-outgoing]')).toHaveLength(0);
});

it('换主题整页一帧换完，图不拖着旧颜色', async () => {
  animations.install();
  const { rerender } = render(<EChart option={{ name: '浅色' }} />);
  await waitFor(() => expect(calls).toHaveLength(3));

  document.documentElement.dataset.theme = 'dark';
  rerender(<EChart option={{ name: '深色' }} />);
  expect(calls.slice(3)).toEqual(['设 深色', '画 400×200', '上屏']);
  expect(outgoing()).toHaveLength(0);
});

it('停在图上读数时来了新数据，提示框在原位置接着开；移开了就不再开', async () => {
  const { rerender, getByRole } = render(<EChart option={{ name: '旧' }} />);
  await waitFor(() => expect(calls).toHaveLength(3));

  const move = new MouseEvent('pointermove', { bubbles: true });
  Object.defineProperties(move, { offsetX: { value: 120 }, offsetY: { value: 80 } });
  fireEvent(getByRole('img'), move);
  rerender(<EChart option={{ name: '新' }} />);
  expect(calls.slice(3)).toEqual(['设 新', '画 400×200', 'showTip 120,80', '上屏']);

  fireEvent.pointerLeave(getByRole('img'));
  rerender(<EChart option={{ name: '更新' }} />);
  expect(calls.slice(7)).toEqual(['设 更新', '画 400×200', '上屏']);
});

it('大小没变不重画，变了当帧画好', async () => {
  render(<EChart option={{ name: '今日' }} />);
  await waitFor(() => expect(calls).toHaveLength(3));

  sizeChanged(400.4, 200);
  expect(calls).toHaveLength(3);
  sizeChanged(500, 200);
  expect(calls.slice(3)).toEqual(['画 500×200', '上屏']);
});

it('屏幕外的图一帧画一张，等着的时候又换了只画最新的，没人看见就不淡', async () => {
  animations.install();
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
  const chart = (name: string) => <EChart key={name[0]} option={{ name }} />;
  const { rerender } = render(<>{chart('甲')}</>);
  await waitFor(() => expect(calls).toHaveLength(3));
  rerender(<>{chart('甲')}{chart('乙')}</>);
  await waitFor(() => expect(calls).toHaveLength(9));
  calls.length = 0;
  const faded = outgoing().length;

  place = { top: 5000, bottom: 5200 };
  rerender(<>{chart('甲一')}{chart('乙一')}</>);
  rerender(<>{chart('甲二')}{chart('乙一')}</>);
  expect(calls).toEqual([]);
  frames.shift()!(0);
  frames.shift()!(0);
  expect(calls.filter((call) => call.startsWith('设')).sort()).toEqual(['设 乙一', '设 甲二']);
  expect(frames).toHaveLength(0);
  expect(outgoing()).toHaveLength(faded);
});
