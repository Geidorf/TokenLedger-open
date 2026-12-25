import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import exportRust from '../../src-tauri/src/cloud_stats/export.rs?raw';
import type { ToastAction } from '../types';
import { announceUsageCsv } from './usageCsvExport';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const invokeMock = invoke as unknown as Mock;

describe('导出完成的提示', () => {
  const file = { fileName: 'tokenledger-records-all (2).csv', path: '/d/tokenledger-records-all (2).csv', records: 1240 };

  beforeEach(() => { invokeMock.mockReset(); });

  function announce() {
    const showMessage = vi.fn();
    announceUsageCsv(showMessage, file);
    const [type, text, options] = showMessage.mock.calls[0] as [string, string, { action: ToastAction }];
    return { showMessage, type, text, action: options.action };
  }

  it('写明条数与文件名，不写整条路径；按钮打开所在文件夹', () => {
    invokeMock.mockResolvedValue(null);
    const { type, text, action } = announce();
    expect(type).toBe('success');
    expect(text).toBe('已导出 1,240 条记录：tokenledger-records-all (2).csv');
    expect(action.label).toBe('打开所在文件夹');
    action.run();
    expect(invokeMock).toHaveBeenCalledWith('reveal_exported_file', { path: file.path });
  });

  it('打不开文件夹时说出来', async () => {
    invokeMock.mockRejectedValue('no handler');
    const { showMessage, action } = announce();
    action.run();
    await vi.waitFor(() => expect(showMessage).toHaveBeenLastCalledWith('error', '打不开文件夹：no handler'));
  });

  it('认的是后端的原因码', () => {
    for (const reason of ['export_session_changed', 'export_pages_inconsistent', 'export_unsupported']) {
      expect(exportRust).toContain(`"${reason}"`);
    }
  });
});
