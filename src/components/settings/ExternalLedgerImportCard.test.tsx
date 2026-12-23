import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExternalLedgerImportCard, externalLedgerImportSummary, type ExternalLedgerImportMeta } from './ExternalLedgerImportCard';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const meta: ExternalLedgerImportMeta = {
  importedAt: '2026-10-20T08:00:00Z',
  counts: { lines: 10, imported: 8, invalid: 0, zeroTokens: 2, rejected: 0, otherComputer: 0, repeated: 0 },
  earliest: '2026-10-01T00:00:00Z',
  latest: '2026-10-20T00:00:00Z',
  duplicateOfGateway: 0,
  matchedScans: 5,
  held: 1,
};

function status(patch: Record<string, unknown> = {}) {
  return {
    sourceFound: true,
    usageFound: true,
    usageBytes: 100,
    usageModifiedAt: '2026-10-20T00:00:00Z',
    imported: false,
    lastImport: null,
    ...patch,
  };
}

describe('ExternalLedgerImportCard', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
  });

  it('没有找到外部账本时禁用导入', async () => {
    vi.mocked(invoke).mockResolvedValue(status({ sourceFound: false, usageFound: false }));
    render(<ExternalLedgerImportCard />);
    expect(await screen.findByText('这台电脑上没有找到外部账本。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '一键导入' })).toBeDisabled();
  });

  it('一键导入后显示结果，可移除导入', async () => {
    let imported = false;
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === 'external_ledger_import_run') {
        imported = true;
        return meta;
      }
      if (cmd === 'external_ledger_import_clear') {
        imported = false;
        return null;
      }
      return status(imported ? { imported: true, lastImport: meta } : {});
    });
    render(<ExternalLedgerImportCard />);
    const button = await screen.findByRole('button', { name: '一键导入' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByText(/已导入 8 次调用/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重新导入' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '移除导入' }));
    fireEvent.click(await screen.findByRole('button', { name: '移除' }));
    await waitFor(() => expect(vi.mocked(invoke)).toHaveBeenCalledWith('external_ledger_import_clear'));
    expect(await screen.findByRole('button', { name: '一键导入' })).toBeInTheDocument();
  });

  it.each([
    ['external_ledger_import_run', '重新导入', null],
    ['external_ledger_import_clear', '移除导入', '移除'],
  ])('%s 失败后重读状态成功，错误仍留在卡片上，下次成功才消失', async (command, action, confirm) => {
    let failing = true;
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === command && failing) throw new Error('账本文件正被占用');
      return cmd === 'external_ledger_import_status' ? status({ imported: true, lastImport: meta }) : null;
    });
    render(<ExternalLedgerImportCard />);
    const press = async () => {
      fireEvent.click(await screen.findByRole('button', { name: action }));
      if (confirm) fireEvent.click(await screen.findByRole('button', { name: confirm }));
    };
    const statusReads = () => vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'external_ledger_import_status').length;
    await press();
    await waitFor(() => expect(statusReads()).toBe(2));
    await act(async () => {});
    expect(screen.getByRole('alert')).toHaveTextContent('账本文件正被占用');

    failing = false;
    await press();
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('结果文案说明重合与未合并的数量', () => {
    const text = externalLedgerImportSummary(meta);
    expect(text).toContain('5 条与本机日志重合');
    expect(text).toContain('1 次有多条相同用量的本机日志');
  });
});
