import { renderHook, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { useProjectDimension } from './useProjectDimension';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

afterEach(() => { vi.clearAllMocks(); vi.restoreAllMocks(); });

describe('useProjectDimension', () => {
  it('keeps the project switch unavailable and exposes its existing generic error after status read fails', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(invoke).mockRejectedValue(new Error('database offline'));
    const { result } = renderHook(() => useProjectDimension());

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.status).toBeNull();
    expect(result.current.error).toBe(t('projectDim.err.generic'));
    expect(warning).toHaveBeenCalledWith('[project-dimension]', expect.any(Error));
    expect(listen).toHaveBeenCalledWith('project-index-updated', expect.any(Function));
  });
});
