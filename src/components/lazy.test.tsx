import { act, render, screen } from '@testing-library/react';
import { Component, Suspense, useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazy } from './lazy';

const mounted = vi.fn();
function Page({ title }: { title: string }) {
  useEffect(() => { mounted(); }, []);
  return <h1>{title}</h1>;
}

/** 分包由用例决定何时到、到不到。 */
function chunk() {
  let arrive!: () => void;
  let fail!: (cause: Error) => void;
  const load = vi.fn(() => new Promise<{ default: typeof Page }>((resolve, reject) => {
    arrive = () => resolve({ default: Page });
    fail = reject;
  }));
  return { load, arrive: () => act(async () => arrive()), fail: (cause: Error) => act(async () => fail(cause)) };
}

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const inSlot = (page: ReactNode) => <Suspense fallback={<p>占位</p>}>{page}</Suspense>;

beforeEach(() => {
  vi.useFakeTimers();
  mounted.mockClear();
});
afterEach(() => { vi.useRealTimers(); });

describe('lazy', () => {
  it('很快取到时直接出现，占位从不露面', async () => {
    const { load, arrive } = chunk();
    const Lazy = lazy(load);
    const { container } = render(inSlot(<Lazy title="报告" />));
    await wait(60);
    expect(container).toBeEmptyDOMElement();
    await arrive();
    expect(screen.getByRole('heading', { name: '报告' })).toBeInTheDocument();
    expect(screen.queryByText('占位')).toBeNull();
    await wait(1000);
    expect(mounted).toHaveBeenCalledOnce();
  });

  it('取得久了才画占位，到了换成页面', async () => {
    const { load, arrive } = chunk();
    const Lazy = lazy(load);
    render(inSlot(<Lazy title="报告" />));
    await wait(200);
    expect(screen.getByText('占位')).toBeInTheDocument();
    await arrive();
    await wait(400);
    expect(screen.getByRole('heading', { name: '报告' })).toBeInTheDocument();
    expect(screen.queryByText('占位')).toBeNull();
    expect(mounted).toHaveBeenCalledOnce();
  });

  it('取过一次之后，再打开当场就在', async () => {
    const { load, arrive } = chunk();
    const Lazy = lazy(load);
    const first = render(inSlot(<Lazy title="报告" />));
    await arrive();
    first.unmount();
    render(inSlot(<Lazy title="报告" />));
    expect(screen.getByRole('heading', { name: '报告' })).toBeInTheDocument();
    expect(load).toHaveBeenCalledOnce();
  });

  it('取不到时错误照旧交给上层', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    class Boundary extends Component<{ children: ReactNode }, { message: string }> {
      state = { message: '' };
      static getDerivedStateFromError(cause: Error) { return { message: cause.message }; }
      render() { return this.state.message ? <p role="alert">{this.state.message}</p> : this.props.children; }
    }
    const { load, fail } = chunk();
    const Lazy = lazy(load);
    render(<Boundary>{inSlot(<Lazy title="报告" />)}</Boundary>);
    await fail(new Error('分包缺失'));
    await wait(400);
    expect(screen.getByRole('alert')).toHaveTextContent('分包缺失');
    quiet.mockRestore();
  });
});
