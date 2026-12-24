import { StrictMode, useRef, useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

  it('同一个组件里按条件渲染的浮层也有副本', async () => {
    render(<Conditional />);
    fireEvent.click(screen.getByRole('button', { name: '切换' }));
    expect(document.getElementById('live')).toBeNull();
    await flush();
    expect(document.querySelector('.menu[data-leaving]')).toHaveTextContent('菜单');
  });
});
