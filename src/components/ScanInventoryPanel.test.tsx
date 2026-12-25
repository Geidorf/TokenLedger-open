import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanInventoryTool } from '../types/scanInventory';
import { parseScanInventory } from '../utils/scanInventory';
import { registeredToolDisplayNames } from '../utils/toolDisplayName';
import { ScanInventoryPanel } from './ScanInventoryPanel';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const CLAUDE: ScanInventoryTool = {
  id: 'claude', name: 'Claude', enabled: true, detected: true,
  locations: [{ path: '~/.claude/projects', exists: true }, { path: '~/.config/Claude/sessions', exists: false }],
};
const CODEX: ScanInventoryTool = {
  id: 'codex', name: 'Codex', enabled: false, detected: true,
  locations: [{ path: '~/.codex/sessions', exists: true }],
};
const CLINE: ScanInventoryTool = {
  id: 'cline', name: 'Cline / Roo Code / Kilo Code', enabled: true, detected: false,
  locations: Array.from({ length: 7 }, (_, index) => ({ path: `~/.config/Editor${index}/tasks`, exists: false })),
};
const GROK: ScanInventoryTool = {
  id: 'grok', name: 'Grok', enabled: true, detected: false, locations: [{ path: '~/.grok', exists: false }],
};

function renderPanel(props: Partial<Parameters<typeof ScanInventoryPanel>[0]> = {}) {
  return render(<ScanInventoryPanel ariaLabel="诊断" scanBusy={false} {...props} />);
}

describe('ScanInventoryPanel', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    window.location.hash = '';
  });
  afterEach(() => {
    window.location.hash = '';
  });

  it('列出本机找到的工具与存在的位置，没找到的收在折叠里', async () => {
    vi.mocked(invoke).mockResolvedValue([CLAUDE, CODEX, CLINE, GROK]);
    renderPanel();

    const found = await screen.findByRole('list', { name: '本机找到的工具与位置' });
    expect(screen.getByText('在本机找到 2 个工具的数据位置')).toBeInTheDocument();
    const rows = within(found).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Claude');
    expect(rows[0]).toHaveTextContent('~/.claude/projects');
    // 找到的工具只列存在的位置。
    expect(rows[0]).not.toHaveTextContent('~/.config/Claude/sessions');
    expect(rows[1]).toHaveTextContent('已在设置里关闭');

    const summary = screen.getByText('另外 2 个受支持的工具没有找到，会去这些位置找');
    expect(summary.closest('details')).not.toHaveAttribute('open');
    const missing = screen.getByRole('list', { name: '没有找到的工具与会去找的位置', hidden: true });
    expect(missing).toHaveTextContent('Cline / Roo Code / Kilo Code');
    // 位置很多的工具只直接列前几处。
    expect(missing).toHaveTextContent('~/.config/Editor3/tasks');
    expect(missing).not.toHaveTextContent('~/.config/Editor4/tasks');
    expect(missing).toHaveTextContent('还有 3 处');
    expect(invoke).toHaveBeenCalledWith('get_scan_inventory');
  });

  it('读取中：同一份清单，只列找到的位置，不给动作也不下「没找到」的结论', async () => {
    vi.mocked(invoke).mockResolvedValue([CLAUDE, CLINE, GROK]);
    renderPanel({ variant: 'reading' });

    expect(await screen.findByText('在本机找到 1 个工具的数据位置，正在读取')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: '本机找到的工具与位置' })).toHaveTextContent('~/.claude/projects');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText(/没有找到/)).not.toBeInTheDocument();
  });

  it('读取中、还一个都没找到：列清单里的工具名', async () => {
    vi.mocked(invoke).mockResolvedValue([CLINE, GROK]);
    renderPanel({ variant: 'reading' });

    await waitFor(() => expect(screen.getByText('Grok')).toBeInTheDocument());
    expect(screen.getByText('正在查找这些工具留在本机的日志')).toBeInTheDocument();
    expect(screen.queryByText('~/.grok')).not.toBeInTheDocument();
  });

  it('一个都没找到时说明会去哪里找，只给添加额外目录，扫描按钮留在页面上', async () => {
    vi.mocked(invoke).mockResolvedValue([CLINE, GROK]);
    renderPanel();

    expect(await screen.findByText('没有在本机找到受支持工具的数据')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: '本机找到的工具与位置' })).not.toBeInTheDocument();
    expect(screen.getByText('会去这些位置找（2 个受支持的工具）')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: '没有找到的工具与会去找的位置', hidden: true })).toHaveTextContent('~/.grok');

    expect(screen.queryByRole('button', { name: /扫描/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '添加额外目录' }));
    expect(window.location.hash).toBe('#settings-scan');
  });

  it('扫描结束后重读清单', async () => {
    vi.mocked(invoke).mockResolvedValueOnce([GROK]).mockResolvedValueOnce([{ ...GROK, detected: true, locations: [{ path: '~/.grok', exists: true }] }]);
    const { rerender } = renderPanel();
    expect(await screen.findByText('没有在本机找到受支持工具的数据')).toBeInTheDocument();

    rerender(<ScanInventoryPanel ariaLabel="诊断" scanBusy />);
    expect(invoke).toHaveBeenCalledTimes(1);
    rerender(<ScanInventoryPanel ariaLabel="诊断" scanBusy={false} />);

    expect(await screen.findByText('在本机找到 1 个工具的数据位置')).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('读不到清单时只列受支持的工具名，不写任何目录', async () => {
    vi.mocked(invoke).mockRejectedValue('unknown command');
    const onAddDirectory = vi.fn();
    renderPanel({ onAddDirectory });

    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    const region = screen.getByRole('region', { name: '诊断' });
    expect(within(region).getAllByRole('listitem').map((item) => item.textContent)).toEqual(registeredToolDisplayNames());
    expect(region.querySelector('code')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '添加额外目录' }));
    expect(onAddDirectory).toHaveBeenCalledTimes(1);
  });

  it('invoke 同步抛错（没有 Tauri 环境）也按读不到处理', async () => {
    vi.mocked(invoke).mockImplementation(() => { throw new TypeError('no ipc'); });
    renderPanel();
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('region', { name: '诊断' }).querySelector('code')).toBeNull();
  });
});

describe('parseScanInventory', () => {
  it('整体不是数组返回 null，坏掉的单项被丢掉', () => {
    expect(parseScanInventory({ message: 'mock' })).toBeNull();
    expect(parseScanInventory([
      GROK,
      { id: 'x' },
      { ...CODEX, locations: [{ path: '~/.codex/sessions', exists: true }, { path: 1 }, 'noise'] },
    ])).toEqual([GROK, CODEX]);
  });
});
