import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { consumeBackupRestoreFocus, type DatabaseRepairNotice } from '../utils/ledgerRepair';
import { LedgerRebuiltNotice } from './LedgerRebuiltNotice';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const notice: DatabaseRepairNotice = {
  at: '2026-10-24T01:00:00.000Z', automatic: true, rowsRecovered: 0, rowsUnreadable: null, damagedCopy: '/app/tokenboard.db.damaged-1',
};

describe('LedgerRebuiltNotice', () => {
  beforeEach(() => vi.mocked(invoke).mockReset());

  it('写清找回多少、丢失未知、原文件在哪，并直达恢复', async () => {
    vi.mocked(invoke).mockResolvedValue(notice);
    const onOpenBackup = vi.fn();
    render(<LedgerRebuiltNotice onOpenBackup={onOpenBackup} />);
    expect(await screen.findByRole('region', { name: '账本文件坏过，已重建' })).toBeInTheDocument();
    expect(screen.getByText(/找回 0 行记录，丢失行数未知/)).toBeInTheDocument();
    expect(screen.getByText('/app/tokenboard.db.damaged-1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '从备份恢复' }));
    expect(onOpenBackup).toHaveBeenCalledOnce();
    expect(consumeBackupRestoreFocus()).toBe(true);
    expect(consumeBackupRestoreFocus()).toBe(false);
  });

  it('关闭按这一次重建记住；没关成就留着并说明', async () => {
    let fail = true;
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === 'local_backup_repair_notice') return { ...notice, rowsRecovered: 90, rowsUnreadable: 1500 };
      if (fail) throw new Error('磁盘已满');
      return null;
    });
    render(<LedgerRebuiltNotice onOpenBackup={() => {}} />);
    expect(await screen.findByText(/找回 90 行记录，最多丢失 1,500 行/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '知道了' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('磁盘已满');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '知道了' }));
    await waitFor(() => expect(screen.queryByRole('region')).not.toBeInTheDocument());
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('local_backup_dismiss_repair', { at: notice.at });
  });

  it('没有重建过就什么都不显示', async () => {
    vi.mocked(invoke).mockResolvedValue(null);
    const { container } = render(<LedgerRebuiltNotice onOpenBackup={() => {}} />);
    await waitFor(() => expect(vi.mocked(invoke)).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
