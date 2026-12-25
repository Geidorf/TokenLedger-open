import { act, renderHook } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfirmationRequest } from '../utils/confirmation';
import { useDataMaintenance } from './useDataMaintenance';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

async function askToClean(preview: { affected: number; total: number } | Error, answer: boolean) {
  vi.mocked(invoke).mockReset().mockImplementation(async (cmd: string) => {
    if (cmd !== 'preview_cleanup_db') return { message: 'ok' };
    if (preview instanceof Error) throw preview;
    return preview;
  });
  const confirm = vi.fn(async (_request: ConfirmationRequest) => answer);
  const showMessage = vi.fn();
  const { result } = renderHook(() => useDataMaintenance({ showMessage, confirm, setBusy: vi.fn(), loadStats: async () => {}, currentTimezone: () => 'Asia/Shanghai' }));
  act(() => result.current.setCleanupDate('2026-12-01'));
  await act(() => result.current.runCleanup());
  const cleaned = vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === 'cleanup_db');
  return { request: confirm.mock.calls[0]?.[0], showMessage, cleaned };
}

describe('清理旧数据的确认', () => {
  beforeEach(() => vi.mocked(invoke).mockReset());

  it('写明会删多少条、留多少条', async () => {
    const { request, cleaned } = await askToClean({ affected: 1204, total: 5204 }, true);
    expect(request).toMatchObject({ title: '永久清理 2026-12-01 之前的本地记录？', confirmLabel: '永久删除', tone: 'danger' });
    expect(request?.description).toContain('会删除 1,204 条，留下 4,000 条');
    expect(cleaned).toBe(true);
  });

  it('会删光时单独警告，取消就不删', async () => {
    const { request, cleaned } = await askToClean({ affected: 12, total: 12 }, false);
    expect(request).toMatchObject({ title: '删除账本里的全部记录？', confirmLabel: '全部删除', tone: 'danger' });
    expect(request?.description).toContain('账本里的 12 条记录');
    expect(cleaned).toBe(false);
  });

  it('没有可删的也说清楚', async () => {
    const { request } = await askToClean({ affected: 0, total: 12 }, true);
    expect(request?.description).toContain('不会删除任何内容');
  });

  it('数不出条数就不往下走', async () => {
    const { request, showMessage, cleaned } = await askToClean(new Error('database is locked'), true);
    expect(request).toBeUndefined();
    expect(showMessage).toHaveBeenCalledWith('error', expect.stringContaining('database is locked'));
    expect(cleaned).toBe(false);
  });
});
