import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTheme } from './useTheme';

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ setTheme: vi.fn().mockRejectedValue(new Error('native theme unavailable')) }),
}));

afterEach(() => {
  delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  vi.restoreAllMocks();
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
