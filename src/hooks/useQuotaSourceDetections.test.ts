import { act, renderHook, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useQuotaSourceDetections } from './useQuotaSourceDetections';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

describe('useQuotaSourceDetections', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
  });

  it('读到安装结果并按 providerId 取单项', async () => {
    vi.mocked(invoke).mockResolvedValue([
      { providerId: 'openai-codex-local', installed: false, candidatePaths: [] },
      { providerId: 'anthropic-claude-consumer', installed: true, candidatePaths: ['/usr/local/bin/claude'] },
    ]);

    const { result } = renderHook(() => useQuotaSourceDetections());

    expect(result.current.installedById('openai-codex-local')).toBeNull();
    await waitFor(() => expect(result.current.installedById('openai-codex-local')).toBe(false));
    expect(result.current.installedById('anthropic-claude-consumer')).toBe(true);
    expect(result.current.detections.size).toBe(2);
    expect(invoke).toHaveBeenCalledWith('detect_quota_sources');
  });

  it('检测失败或结果不完整时视为未知，不置灰开关', async () => {
    vi.mocked(invoke).mockResolvedValue([{ providerId: 'broken' }, 'noise']);

    const { result } = renderHook(() => useQuotaSourceDetections());

    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    expect(result.current.installedById('openai-codex-local')).toBeNull();
    expect(result.current.detections.size).toBe(0);
  });

  it('请求抛错时保持未知状态', async () => {
    vi.mocked(invoke).mockRejectedValue('检测失败');

    const { result } = renderHook(() => useQuotaSourceDetections());

    await act(async () => {});
    expect(result.current.installedById('openai-codex-local')).toBeNull();
    expect(result.current.detections.size).toBe(0);
  });
});
