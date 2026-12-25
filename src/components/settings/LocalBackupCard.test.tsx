import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requestBackupRestoreFocus } from '../../utils/ledgerRepair';
import { LocalBackupCard, defaultSections, type LocalBackupPreview, type LocalBackupStatus } from './LocalBackupCard';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const status: LocalBackupStatus = {
  defaultDir: '/backups',
  auto: { enabled: false, dir: '/backups', intervalHours: 24, keep: 7, lastRunAt: null, lastFile: null, lastError: null, hasPassphrase: false, nextDue: null, hold: null },
};

const preview: LocalBackupPreview = {
  digest: 'cd'.repeat(32),
  created: '2026-10-23T01:00:00Z',
  appVersion: '2.0.0',
  machine: 'old-pc',
  sameMachine: false,
  gatewayRequestsRestorable: false,
  ledger: { total: 3, new: 2, known: 1, otherComputerPending: 0, cleanedUp: 0, first: null, last: null },
  gatewayRequests: { total: 0, new: 0, known: 0, otherComputerPending: 0, cleanedUp: 0, first: null, last: null },
  providers: [{ id: 'p1', name: 'P1', status: 'new' }],
  providersWithoutKey: ['p1'],
  routingGroups: [],
  budgets: [{ id: 'daily', name: 'daily', status: 'same' }],
  settings: 'differs',
  settingDiffs: { changedHere: 1, untouchedHere: 2 },
  prices: 'same',
  quotaAlerts: null,
  quotaAlertDiffs: { changedHere: 0, untouchedHere: 0 },
  fillUntouched: true,
};

describe('LocalBackupCard', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
  });

  it('两次密码一致且够长才能导出', async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === 'local_backup_export') return { path: '/backups/TokenLedger-1.tlbackup', bytes: 4096, ledgerRows: 3, gatewayRequests: 0, providers: 1, routingGroups: 0 };
      return status;
    });
    render(<LocalBackupCard />);
    const exportButton = await screen.findByRole('button', { name: '导出加密备份' });
    await waitFor(() => expect(screen.getAllByLabelText('备份文件夹')[0]).toHaveValue('/backups'));
    const [pass] = screen.getAllByLabelText('备份密码');
    fireEvent.change(pass, { target: { value: 'long enough' } });
    fireEvent.change(screen.getByLabelText('再输一次密码'), { target: { value: 'long enougX' } });
    expect(exportButton).toBeDisabled();
    expect(screen.getByText('两次输入的密码不一致。')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('再输一次密码'), { target: { value: 'long enough' } });
    fireEvent.click(exportButton);
    expect(await screen.findByText(/已导出到 \/backups\/TokenLedger-1.tlbackup/)).toBeInTheDocument();
    expect(vi.mocked(invoke)).toHaveBeenCalledWith('local_backup_export', { input: { dir: '/backups', passphrase: 'long enough' } });
    expect(pass).toHaveValue('');
  });

  it('三处路径都有「浏览…」：选中的路径填进各自的文本框，文本框仍可手输', async () => {
    const picked = ['/mnt/usb/backups', '/mnt/usb/backups/TokenLedger-9.tlbackup', '/mnt/cloud/auto'];
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === 'pick_local_path') return picked.shift();
      return status;
    });
    render(<LocalBackupCard />);
    await waitFor(() => expect(screen.getAllByLabelText('备份文件夹')[0]).toHaveValue('/backups'));

    fireEvent.click(screen.getByRole('button', { name: '为「备份文件夹」选择文件夹' }));
    await waitFor(() => expect(screen.getAllByLabelText('备份文件夹')[0]).toHaveValue('/mnt/usb/backups'));
    expect(vi.mocked(invoke)).toHaveBeenCalledWith('pick_local_path', { kind: 'folder' });

    fireEvent.click(screen.getByRole('button', { name: '为「备份文件」选择文件' }));
    await waitFor(() => expect(screen.getByLabelText('备份文件')).toHaveValue('/mnt/usb/backups/TokenLedger-9.tlbackup'));
    expect(vi.mocked(invoke)).toHaveBeenCalledWith('pick_local_path', { kind: 'file' });

    fireEvent.click(screen.getByRole('button', { name: '为「自动备份的文件夹」选择文件夹' }));
    await waitFor(() => expect(screen.getAllByLabelText('备份文件夹')[1]).toHaveValue('/mnt/cloud/auto'));
    // 自动备份的文件夹与导出的文件夹各管各的。
    expect(screen.getAllByLabelText('备份文件夹')[0]).toHaveValue('/mnt/usb/backups');

    fireEvent.change(screen.getAllByLabelText('备份文件夹')[0], { target: { value: '/typed/by/hand' } });
    expect(screen.getAllByLabelText('备份文件夹')[0]).toHaveValue('/typed/by/hand');
  });

  it('预览后默认只勾有变化的部分，恢复时交回预览摘要', async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === 'local_backup_preview') return preview;
      if (cmd === 'local_backup_apply') {
        return {
          snapshot: '/app/backups/pre-restore-1', ledgerAdded: 2, gatewayAdded: 0, providersAdded: 1, providersReplaced: 0,
          providersNeedKey: ['p1'], groupsAdded: 0, groupsReplaced: 0, groupsSkipped: [], budgetsAdded: 0, budgetsReplaced: 0,
          settings: { changed: 2, kept: 1 }, pricesRestored: false, quotaAlerts: null, restartSuggested: true,
        };
      }
      return status;
    });
    render(<LocalBackupCard />);
    fireEvent.change(await screen.findByLabelText('备份文件'), { target: { value: '/backups/TokenLedger-1.tlbackup' } });
    fireEvent.change(screen.getAllByLabelText('备份密码')[1], { target: { value: 'long enough' } });
    fireEvent.click(screen.getByRole('button', { name: '预览备份' }));
    expect(await screen.findByText('共 3 行，新增 2 行，本机已有 1 行（跳过）')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /用量账本/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /网关请求记账/ })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /预算/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^设置/ })).toBeChecked();
    expect(screen.getByText(/本机还没有 API key.*p1/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '恢复选中的部分' }));
    expect(await screen.findByText(/已恢复：账本 2 行/)).toBeInTheDocument();
    expect(screen.getByText('设置：改了 2 项，保留本机 1 项。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '退出 TokenLedger' })).toBeInTheDocument();
    expect(vi.mocked(invoke)).toHaveBeenCalledWith('local_backup_apply', {
      input: {
        path: '/backups/TokenLedger-1.tlbackup',
        passphrase: 'long enough',
        digest: 'cd'.repeat(32),
        sections: defaultSections(preview),
        conflict: 'keepLocal',
        fillUntouched: true,
      },
    });
  });

  it.each([
    ['导出加密备份', 'local_backup_export', ['备份密码', '再输一次密码']],
    ['预览备份', 'local_backup_preview', ['恢复密码']],
    ['保存自动备份设置', 'local_backup_save_auto', ['自动备份密码']],
    [null, null, ['备份密码', '再输一次密码', '恢复密码', '自动备份密码']],
  ] as const)('清理备份口令草稿（%s 失败或离开）', async (action, failedCommand, labels) => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === failedCommand) throw new Error('模拟备份操作失败');
      return status;
    });
    const { rerender } = render(<LocalBackupCard />);
    const [dir] = screen.getAllByLabelText('备份文件夹');
    await waitFor(() => expect(dir).toHaveValue('/backups'));
    const path = screen.getByLabelText('备份文件');
    fireEvent.change(dir, { target: { value: '/drafts' } });
    fireEvent.change(path, { target: { value: '/backups/test.tlbackup' } });
    const fields = labels.map((label) => label === '恢复密码'
      ? screen.getAllByLabelText('备份密码')[1]
      : screen.getAllByLabelText(label, { exact: true })[0]);
    fields.forEach((field) => fireEvent.change(field, { target: { value: 'fixture-draft' } }));
    if (action) {
      fireEvent.click(screen.getByRole('button', { name: action }));
      const reason = await screen.findByRole('alert');
      expect(reason).toHaveTextContent('模拟备份操作失败');
      // 三组各写各的：原因和按下的按钮在同一组里，不落到整张卡的最后。
      expect(reason.closest('.settings-group')).toContainElement(screen.getByRole('button', { name: action }));
    } else {
      rerender(<LocalBackupCard isActive={false} />);
      rerender(<LocalBackupCard />);
    }
    fields.forEach((field) => expect(field).toHaveValue(''));
    expect(dir).toHaveValue('/drafts');
    expect(path).toHaveValue('/backups/test.tlbackup');
  });

  it('离开再返回后丢弃迟到的恢复预览，保留文件路径', async () => {
    let resolvePreview!: (value: LocalBackupPreview) => void;
    vi.mocked(invoke).mockImplementation(async (command) => command === 'local_backup_preview'
      ? new Promise((resolve) => { resolvePreview = resolve; }) : status);
    const { rerender } = render(<LocalBackupCard />);
    const path = screen.getByLabelText('备份文件');
    fireEvent.change(path, { target: { value: '/backups/test.tlbackup' } });
    const pass = screen.getAllByLabelText('备份密码')[1];
    fireEvent.change(pass, { target: { value: 'fixture-draft' } });
    fireEvent.click(screen.getByRole('button', { name: '预览备份' }));
    rerender(<LocalBackupCard isActive={false} />);
    rerender(<LocalBackupCard />);
    await act(async () => resolvePreview(preview));
    expect(screen.queryByRole('button', { name: '恢复选中的部分' })).not.toBeInTheDocument();
    expect(path).toHaveValue('/backups/test.tlbackup');
    expect(pass).toHaveValue('');
  });

  it('在用的电脑默认不补没改过的设置；选用备份覆盖时不再问', async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => cmd === 'local_backup_preview'
      ? { ...preview, fillUntouched: false, ledger: { ...preview.ledger, cleanedUp: 2 } } : status);
    render(<LocalBackupCard />);
    fireEvent.change(await screen.findByLabelText('备份文件'), { target: { value: '/b.tlbackup' } });
    fireEvent.change(screen.getAllByLabelText('备份密码')[1], { target: { value: 'long enough' } });
    fireEvent.click(screen.getByRole('button', { name: '预览备份' }));
    const fill = await screen.findByRole('checkbox', { name: '本机没改过的 2 项设置，用备份里的补上' });
    expect(fill).not.toBeChecked();
    expect(screen.getByText('3 项与本机不同，其中 1 项你在本机改过')).toBeInTheDocument();
    expect(screen.getByText(/其中 2 行是你清理过的旧记录/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: '用备份里的覆盖' }));
    expect(screen.queryByRole('checkbox', { name: /用备份里的补上/ })).not.toBeInTheDocument();
  });

  it('旧备份暂停清理时说明原因，可以手动恢复', async () => {
    const hold = { reason: 'fewerRows' as const, since: '2026-10-20T00:00:00Z', before: '20261020-080000', missing: 1200 };
    vi.mocked(invoke).mockImplementation(async (cmd: string) => cmd === 'local_backup_resume_pruning'
      ? status.auto : { ...status, auto: { ...status.auto, hold } });
    render(<LocalBackupCard />);
    expect(await screen.findByText(/账本比之前的备份少了 1,200 行/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '不用留了，照常清理' }));
    await waitFor(() => expect(screen.queryByText(/账本比之前的备份少了/)).not.toBeInTheDocument());
  });

  it('从概览的重建提示过来时聚焦到恢复', async () => {
    vi.mocked(invoke).mockResolvedValue(status);
    requestBackupRestoreFocus();
    render(<LocalBackupCard />);
    await waitFor(() => expect(screen.getByLabelText('备份文件')).toHaveFocus());
  });

  it('defaultSections 不勾与本机相同或备份里没有的部分', () => {
    expect(defaultSections(preview)).toEqual({
      ledger: true, gatewayRequests: false, providers: true, routingGroups: false,
      budgets: false, settings: true, prices: false, quotaAlerts: false,
    });
  });
});
