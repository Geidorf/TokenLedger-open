import { act, fireEvent, render, screen } from '@testing-library/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToastMessage, ToastType } from '../types';
import { Toast, toastAutoDismissMs } from './Toast';

function ToastHostHarness() {
  const seqRef = useRef(0);
  const [message, setMessage] = useState<(ToastMessage & { id: number }) | null>({
    id: 1,
    type: 'info',
    text: '第一条通知',
  });
  const [paused, setPaused] = useState(false);

  const push = useCallback((type: ToastType, text: string) => {
    const id = ++seqRef.current + 1;
    setMessage({ id, type, text });
  }, []);

  useEffect(() => {
    if (!message || paused) return undefined;
    const activeId = message.id;
    const timer = window.setTimeout(() => {
      setMessage((current) => (current?.id === activeId ? null : current));
    }, toastAutoDismissMs(message.type));
    return () => window.clearTimeout(timer);
  }, [message, paused]);

  return (
    <div>
      <button type="button" onClick={() => push('error', '第二条错误通知')}>推送新通知</button>
      <section id="main-content" tabIndex={-1}>主内容</section>
      {message && (
        <Toast
          message={message}
          onDismiss={() => {
            setPaused(false);
            setMessage(null);
          }}
          onPauseChange={setPaused}
        />
      )}
    </div>
  );
}

describe('Toast', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders message with appropriate role and dismiss button when provided', () => {
    const onDismiss = vi.fn();
    render(<Toast message={{ type: 'error', text: '同步失败' }} onDismiss={onDismiss} />);
    expect(screen.getByRole('alert')).toHaveTextContent('同步失败');
    fireEvent.click(screen.getByRole('button', { name: '关闭提示' }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('tracks hover and focus independently so leaving one does not resume while the other is active', () => {
    const onPauseChange = vi.fn();
    render(
      <Toast
        message={{ type: 'info', text: '已刷新' }}
        onDismiss={vi.fn()}
        onPauseChange={onPauseChange}
      />,
    );
    const toast = screen.getByRole('status');
    const closeBtn = screen.getByRole('button', { name: '关闭提示' });

    // Hover + focus -> mouseLeave while still focused must stay paused
    fireEvent.mouseEnter(toast);
    expect(onPauseChange).toHaveBeenLastCalledWith(true);
    fireEvent.focus(closeBtn);
    expect(onPauseChange).toHaveBeenCalledTimes(1);
    fireEvent.mouseLeave(toast);
    expect(onPauseChange).toHaveBeenCalledTimes(1);
    fireEvent.blur(closeBtn);
    expect(onPauseChange).toHaveBeenLastCalledWith(false);

    // Focus + hover -> blur while still hovered must stay paused
    onPauseChange.mockClear();
    fireEvent.focus(closeBtn);
    expect(onPauseChange).toHaveBeenLastCalledWith(true);
    fireEvent.mouseEnter(toast);
    expect(onPauseChange).toHaveBeenCalledTimes(1);
    fireEvent.blur(closeBtn);
    expect(onPauseChange).toHaveBeenCalledTimes(1);
    fireEvent.mouseLeave(toast);
    expect(onPauseChange).toHaveBeenLastCalledWith(false);
  });

  it('keeps pause active when a newer notice replaces the current one and resets timer for the new id', () => {
    vi.useFakeTimers();
    render(<ToastHostHarness />);
    const toast = screen.getByRole('status');
    expect(toast).toHaveTextContent('第一条通知');

    // Hover to pause, then replace with an error notice -> must stay paused until pointer leaves
    fireEvent.mouseEnter(toast);
    fireEvent.click(screen.getByRole('button', { name: '推送新通知' }));
    expect(screen.getByRole('alert')).toHaveTextContent('第二条错误通知');

    act(() => { vi.advanceTimersByTime(10_000); });
    expect(screen.getByRole('alert')).toHaveTextContent('第二条错误通知');

    // Leave pointer -> error notice gets full 6000ms before auto-dismiss
    fireEvent.mouseLeave(screen.getByRole('alert'));
    act(() => { vi.advanceTimersByTime(5_900); });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('clears paused state on unmount so later notices are not stuck paused', () => {
    const onPauseChange = vi.fn();
    const { unmount } = render(
      <Toast message={{ type: 'info', text: '提示' }} onDismiss={vi.fn()} onPauseChange={onPauseChange} />,
    );
    fireEvent.mouseEnter(screen.getByRole('status'));
    expect(onPauseChange).toHaveBeenLastCalledWith(true);
    unmount();
    expect(onPauseChange).toHaveBeenLastCalledWith(false);
  });

  it('restores focus to previous control (or #main-content) when dismissed via keyboard', () => {
    render(<ToastHostHarness />);
    const triggerBtn = screen.getByRole('button', { name: '推送新通知' });
    const closeBtn = screen.getByRole('button', { name: '关闭提示' });

    // Move focus from triggerBtn into closeBtn
    act(() => {
      triggerBtn.focus();
      closeBtn.focus();
    });
    fireEvent.click(closeBtn);
    expect(screen.queryByRole('status')).toBeNull();
    expect(document.activeElement).toBe(triggerBtn);

    // Fallback to #main-content when no previous control was focused before entering toast
    fireEvent.click(triggerBtn);
    act(() => {
      triggerBtn.blur();
    });
    const nextCloseBtn = screen.getByRole('button', { name: '关闭提示' });
    act(() => {
      nextCloseBtn.focus();
    });
    fireEvent.click(nextCloseBtn);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.activeElement).toBe(document.getElementById('main-content'));
  });

  it('falls back to #main-content when the previously focused element is no longer focusable', () => {
    const onDismiss = vi.fn();
    render(
      <div>
        <div data-testid="transient-trigger" tabIndex={0}>临时可聚焦区域</div>
        <section id="main-content" tabIndex={-1}>主内容</section>
        <Toast message={{ type: 'info', text: '提示' }} onDismiss={onDismiss} />
      </div>,
    );
    const transient = screen.getByTestId('transient-trigger');
    const closeBtn = screen.getByRole('button', { name: '关闭提示' });

    act(() => {
      transient.focus();
      closeBtn.focus();
    });
    // 原元素仍在 DOM 中，但移除了 tabindex 不再可聚焦
    transient.removeAttribute('tabindex');

    fireEvent.click(closeBtn);
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(document.getElementById('main-content'));
  });
});
