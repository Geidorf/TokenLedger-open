import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useModalDialogFocus } from './useModalDialogFocus';

/**
 * 模态框焦点生命周期的唯一实现。
 *
 * 这些断言对应只在边角上出错的规则：初始焦点落在取消按钮、Escape 调用**最新的**回调、
 * 卸载时**恰好恢复一次**原焦点、原元素不在时退回主内容区。各弹窗接线后的行为见
 * `components/modalDialogFocus.test.tsx`。
 */

function Dialog({ onEscape, tabScope }: { onEscape: () => void; tabScope?: string }) {
  const { dialogRef, cancelRef } = useModalDialogFocus({ onEscape, tabScope });
  return (
    <section ref={dialogRef} role="dialog" tabIndex={-1} data-testid="dialog">
      <button type="button" data-testid="first">第一</button>
      <button type="button" ref={cancelRef} data-testid="cancel">取消</button>
      <button type="button" data-testid="last">最后</button>
    </section>
  );
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  // 每一帧立即执行，避免测试里等 rAF。
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

function render(element: React.ReactElement) {
  act(() => root.render(element));
}

function press(key: string) {
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
}

describe('useModalDialogFocus', () => {
  it('初始焦点落在取消按钮上（默认的最安全选择）', () => {
    render(<Dialog onEscape={() => {}} />);
    expect(document.activeElement?.getAttribute('data-testid')).toBe('cancel');
  });

  it('Escape 调用最新一次传入的回调，而不是挂载时那个闭包', () => {
    const first = vi.fn();
    const second = vi.fn();
    render(<Dialog onEscape={first} />);
    render(<Dialog onEscape={second} />);
    press('Escape');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('卸载时把焦点还给打开对话框之前的元素', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    render(<Dialog onEscape={() => {}} />);
    expect(document.activeElement).not.toBe(opener);
    act(() => root.render(<div />));
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('打开它的元素已脱离文档时，卸载后焦点退回主内容区', () => {
    const main = document.createElement('section');
    main.id = 'main-content';
    main.tabIndex = -1;
    const opener = document.createElement('button');
    main.append(opener);
    document.body.append(main);
    opener.focus();
    render(<Dialog onEscape={() => {}} />);
    opener.remove();
    act(() => root.render(<div />));
    expect(document.activeElement).toBe(main);
    main.remove();
  });

  it.each([['内层在后', false], ['内层在前', true]])('两层对话框一起关（%s）：焦点还给最初的按钮，不被内层带去主内容区', (_name, innerFirst) => {
    const page = (outer: boolean, inner: boolean) => {
      const confirm = inner && <Dialog key="inner" onEscape={() => {}} />;
      return (
        <>
          <section id="main-content" tabIndex={-1} />
          <button type="button" data-testid="opener">导入</button>
          {innerFirst && confirm}
          {outer && <Dialog key="outer" onEscape={() => {}} />}
          {!innerFirst && confirm}
        </>
      );
    };
    render(page(false, false));
    const opener = host.querySelector<HTMLButtonElement>('[data-testid="opener"]')!;
    opener.focus();
    render(page(true, false));
    render(page(true, true));
    render(page(false, false));
    expect(document.activeElement).toBe(opener);
  });

  it('打开它的按钮暂时禁用时先退回主内容区，恢复可用后还给按钮', () => {
    let nextFrame: FrameRequestCallback = () => {};
    const page = (open: boolean, disabled: boolean) => (
      <>
        <section id="main-content" tabIndex={-1} />
        <button type="button" data-testid="opener" disabled={disabled}>重置</button>
        {open && <Dialog onEscape={() => {}} />}
      </>
    );
    render(page(false, false));
    host.querySelector<HTMLButtonElement>('[data-testid="opener"]')!.focus();
    render(page(true, false));
    render(page(true, true));
    vi.mocked(window.requestAnimationFrame).mockImplementation((callback) => { nextFrame = callback; return 0; });
    render(page(false, true));
    expect(document.activeElement?.id).toBe('main-content');
    render(page(false, false));
    act(() => nextFrame(0));
    expect(document.activeElement?.getAttribute('data-testid')).toBe('opener');
  });

  it('Tab 在 tabScope 指定的元素之间环绕，不会跑到背后页面', () => {
    render(<Dialog onEscape={() => {}} tabScope="button" />);
    const last = document.querySelector<HTMLButtonElement>('[data-testid="last"]')!;
    last.focus();
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    act(() => {
      document.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement?.getAttribute('data-testid')).toBe('first');
  });
});
