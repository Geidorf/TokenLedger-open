import { act, renderHook, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestConfirmation } from '../utils/confirmation';
import { type ClaudeQuotaSetup, useQuotaClaudeStatusline } from './useQuotaClaudeStatusline';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const baseSetup: ClaudeQuotaSetup = {
  settingsBlock: '{ "statusLine": { "type": "command", "command": "tokenledger --claude-statusline" } }',
  commandProperty: '"/usr/local/bin/tokenledger" --claude-statusline',
  settingsPath: '~/.claude/settings.json',
  statusLineWired: false,
  snapshotPresent: false,
  cliCandidates: ['claude'],
  backup: null,
};

const preview = {
  settingsPath: '~/.claude/settings.json',
  fileExists: true,
  changed: true,
  keepsOriginal: true,
  beforeVersion: 'v-original',
  diff: '- old\n+ new --claude-statusline',
};

const confirm = vi.fn<RequestConfirmation>(async () => true);

function renderStatusline() {
  return renderHook(() => useQuotaClaudeStatusline({ confirm }));
}

describe('useQuotaClaudeStatusline', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    confirm.mockReset();
    confirm.mockResolvedValue(true);
  });

  it('读取接入状态并暴露可直接复制的完整 statusLine 对象', async () => {
    vi.mocked(invoke).mockImplementation((async (command: string) => {
      if (command === 'get_claude_quota_setup') return baseSetup;
      throw new Error(`unexpected ${command}`);
    }) as never);

    const { result } = renderStatusline();

    expect(result.current.setup).toBeNull();
    expect(result.current.statuslineBlock).toBe('');
    expect(result.current.statuslineReady).toBe(false);

    await waitFor(() => expect(result.current.setup?.settingsPath).toBe('~/.claude/settings.json'));
    expect(result.current.statuslineCommand).toBe('"/usr/local/bin/tokenledger" --claude-statusline');
    expect(result.current.statuslineReady).toBe(true);
    expect(result.current.action).toBeNull();
    expect(result.current.error).toBe('');
  });

  it('读取失败只降级路径文案，不把错误抛到界面', async () => {
    vi.mocked(invoke).mockRejectedValue('读取失败');

    const { result } = renderStatusline();

    await waitFor(() => expect(result.current.statuslineCommand).toBe('无法读取当前客户端路径'));
    expect(result.current.setup).toBeNull();
    expect(result.current.error).toBe('');
    expect(result.current.statuslineReady).toBe(false);
  });

  it('预览成功后暴露预览结果，取消后关闭', async () => {
    vi.mocked(invoke).mockImplementation((async (command: string) => {
      if (command === 'get_claude_quota_setup') return baseSetup;
      if (command === 'preview_claude_statusline_setup') return preview;
      throw new Error(`unexpected ${command}`);
    }) as never);

    const { result } = renderStatusline();
    await waitFor(() => expect(result.current.setup).not.toBeNull());

    await act(async () => {
      await result.current.previewSetup();
    });

    expect(result.current.preview).toEqual(preview);
    expect(result.current.action).toBeNull();
    expect(result.current.error).toBe('');

    act(() => result.current.cancelPreview());
    expect(result.current.preview).toBeNull();
  });

  it('预览失败进入错误态且不打开预览', async () => {
    vi.mocked(invoke).mockImplementation((async (command: string) => {
      if (command === 'get_claude_quota_setup') return baseSetup;
      throw '预览失败原因';
    }) as never);

    const { result } = renderStatusline();
    await waitFor(() => expect(result.current.setup).not.toBeNull());

    await act(async () => {
      await result.current.previewSetup();
    });

    expect(result.current.preview).toBeNull();
    expect(result.current.error).toBe('预览失败原因');
    expect(result.current.action).toBeNull();
  });

  it('写入成功后给出提示，并按新接入状态重读', async () => {
    let wired = false;
    vi.mocked(invoke).mockImplementation((async (command: string) => {
      if (command === 'get_claude_quota_setup') {
        return wired ? { ...baseSetup, statusLineWired: true, chainPresent: true } : baseSetup;
      }
      if (command === 'preview_claude_statusline_setup') return preview;
      if (command === 'apply_claude_statusline_setup') {
        wired = true;
        return { changed: true, version: 'v-applied', backupCreated: true };
      }
      throw new Error(`unexpected ${command}`);
    }) as never);

    const { result } = renderStatusline();
    await waitFor(() => expect(result.current.setup).not.toBeNull());
    await act(async () => {
      await result.current.previewSetup();
    });

    await act(async () => {
      await result.current.applySetup();
    });

    expect(invoke).toHaveBeenCalledWith('apply_claude_statusline_setup', { expectedVersion: 'v-original' });
    expect(result.current.notice).toBe('已写入，新开 Claude Code 会话后生效');
    expect(result.current.preview).toBeNull();
    expect(result.current.action).toBeNull();
    await waitFor(() => expect(result.current.setup?.statusLineWired).toBe(true));
    expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === 'get_claude_quota_setup')).toHaveLength(2);
  });

  it('恢复先确认，取消后不写入', async () => {
    const backup = { createdAt: '2026-10-04T04:00:00Z', originalExisted: true, restorableWithoutForce: true };
    vi.mocked(invoke).mockImplementation((async (command: string) => {
      if (command === 'get_claude_quota_setup') return { ...baseSetup, statusLineWired: true, backup };
      if (command === 'restore_claude_statusline_setup') return { removed: false, version: 'v-original' };
      throw new Error(`unexpected ${command}`);
    }) as never);
    confirm.mockResolvedValue(false);

    const { result } = renderStatusline();
    await waitFor(() => expect(result.current.backup).toEqual(backup));

    await act(async () => {
      await result.current.restoreSetup();
    });

    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: '恢复 Claude 原配置？' }));
    expect(invoke).not.toHaveBeenCalledWith('restore_claude_statusline_setup', expect.anything());
    expect(result.current.notice).toBe('');
  });

  it('需要强制恢复时按危险语气确认，确认后写入并提示已恢复', async () => {
    const backup = { createdAt: '2026-10-04T04:00:00Z', originalExisted: true, restorableWithoutForce: false };
    vi.mocked(invoke).mockImplementation((async (command: string) => {
      if (command === 'get_claude_quota_setup') return { ...baseSetup, statusLineWired: true, backup };
      if (command === 'restore_claude_statusline_setup') return { removed: false, version: 'v-original' };
      throw new Error(`unexpected ${command}`);
    }) as never);

    const { result } = renderStatusline();
    await waitFor(() => expect(result.current.backup).toEqual(backup));

    await act(async () => {
      await result.current.restoreSetup();
    });

    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: '强制恢复 Claude 原配置？', tone: 'danger' }));
    expect(invoke).toHaveBeenCalledWith('restore_claude_statusline_setup', { force: true });
    expect(result.current.notice).toBe('已恢复原配置');
  });

  it('恢复失败进入错误态', async () => {
    const backup = { createdAt: '2026-10-04T04:00:00Z', originalExisted: false, restorableWithoutForce: true };
    vi.mocked(invoke).mockImplementation((async (command: string) => {
      if (command === 'get_claude_quota_setup') return { ...baseSetup, statusLineWired: true, backup };
      throw '恢复失败原因';
    }) as never);

    const { result } = renderStatusline();
    await waitFor(() => expect(result.current.backup).toEqual(backup));

    await act(async () => {
      await result.current.restoreSetup();
    });

    expect(result.current.error).toBe('恢复失败原因');
    expect(result.current.action).toBeNull();
  });
});
