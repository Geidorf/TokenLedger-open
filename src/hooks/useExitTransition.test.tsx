import { StrictMode, useRef, useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useExitTransition } from './useExitTransition';

function Popover() {
  const ref = useRef<HTMLDivElement>(null);
  useExitTransition(ref);
  return <div ref={ref} className="toast" id="live">提示</div>;
}

function Harness() {
  const [open, setOpen] = useState(true);
  return <><button onClick={() => setOpen((value) => !value)}>切换</button>{open && <Popover />}</>;
}

function Conditional() {
  const [open, setOpen] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  useExitTransition(ref, open);
  return <><button onClick={() => setOpen((value) => !value)}>切换</button>{open && <div ref={ref} className="menu" id="live">菜单</div>}</>;
}

function Segment() {
  const ref = useRef<HTMLElement>(null);
  useExitTransition(ref, true, { pinned: true });
  return <nav ref={ref} className="strip">页签</nav>;
}

function Bar() {
  const [open, setOpen] = useState(true);
  return <header><button onClick={() => setOpen((value) => !value)}>切换</button>{open && <Segment />}<span>设置</span></header>;
}

const flush = () => act(async () => { await Promise.resolve(); });

describe('useExitTransition（评审 V1）', () => {
  beforeEach(() => {
    Object.defineProperty(Element.prototype, 'getAnimations', { configurable: true, value: () => [] });
  });
  afterEach(() => {
    delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
  });

  it('严格模式下挂载不会凭空放出副本；关闭时真节点立刻卸载，原位留一份副本', async () => {
    render(<StrictMode><Harness /></StrictMode>);
    await flush();
    expect(document.querySelector('[data-leaving]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '切换' }));
    // 真节点同步卸载：焦点归还与读屏树都不等动效。
    expect(document.getElementById('live')).toBeNull();
    await flush();
    const ghost = document.querySelector('[data-leaving]')!;
    expect(ghost).toHaveTextContent('提示');

    // 动效没播完又打开：新节点照常挂上，旧副本自己收尾，不会留下第二份。
    fireEvent.click(screen.getByRole('button', { name: '切换' }));
    await flush();
    expect(document.getElementById('live')).not.toBeNull();
    act(() => { ghost.dispatchEvent(new Event('animationend')); });
    expect(document.querySelectorAll('[data-leaving]')).toHaveLength(0);
    expect(document.querySelectorAll('.toast')).toHaveLength(1);
  });

  it('排在一行里的东西离开时，副本钉在它原来的位置，不占位', async () => {
    const where = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: Element) {
      return this.matches('.strip') ? new DOMRect(151, 4, 259, 44) : new DOMRect(0, 0, 800, 52);
    });
    // jsdom 不排版，offsetParent 恒为 null；浏览器里顶栏就是它的定位祖先。
    const frame = vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function parent(this: HTMLElement) {
      return this.isConnected ? this.closest('header') : null;
    });
    render(<Bar />);
    fireEvent.click(screen.getByRole('button', { name: '切换' }));
    await flush();
    const ghost = document.querySelector<HTMLElement>('.strip[data-leaving]')!;
    expect(ghost).toHaveTextContent('页签');
    expect(ghost).toHaveStyle({ position: 'absolute', left: '151px', top: '4px', width: '259px', height: '44px', margin: '0px' });
    expect(ghost.nextElementSibling).toHaveTextContent('设置');
    where.mockRestore();
    frame.mockRestore();
  });

  it('同一个组件里按条件渲染的浮层也有副本', async () => {
    render(<Conditional />);
    fireEvent.click(screen.getByRole('button', { name: '切换' }));
    expect(document.getElementById('live')).toBeNull();
    await flush();
    expect(document.querySelector('.menu[data-leaving]')).toHaveTextContent('菜单');
  });
});
