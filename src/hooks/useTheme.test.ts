import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTheme } from './useTheme';

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ setTheme: vi.fn().mockRejectedValue(new Error('native theme unavailable')) }),
}));

afterEach(() => {
  delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  delete (document as { getAnimations?: unknown }).getAnimations;
  vi.restoreAllMocks();
});

describe('换主题', () => {
  it('这一次带起来的颜色过渡直接到终点，别处正在走的动效不碰', () => {
    const running = { transitionProperty: 'transform', finish: vi.fn() };
    const colour = { transitionProperty: 'color', finish: vi.fn() };
    const spinner = { animationName: 'tl-pulse', finish: vi.fn() };
    const { result } = renderHook(() => useTheme());
    act(() => result.current.set('light'));
    let theme = '';
    (document as { getAnimations?: () => unknown[] }).getAnimations = () => {
      const now = document.documentElement.dataset.theme ?? '';
      const started = theme && theme !== now ? [colour, spinner] : [];
      theme = now;
      return [running, ...started];
    };

    act(() => result.current.set('dark'));
    expect(colour.finish).toHaveBeenCalledTimes(1);
    expect(running.finish).not.toHaveBeenCalled();
    expect(spinner.finish).not.toHaveBeenCalled();
  });
});

describe('useTheme native synchronization failure', () => {
  it('keeps the selected document theme while reporting native-window failure in development', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { metadata: { currentWindow: { label: 'main' } } };
    const { result } = renderHook(() => useTheme());

    act(() => result.current.set('light'));
    await waitFor(() => expect(warning).toHaveBeenCalledWith('[native-window-theme]', expect.any(Error)));
    expect(result.current.effective).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});
