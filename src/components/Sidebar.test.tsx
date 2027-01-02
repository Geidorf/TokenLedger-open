import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { cloudSidebarStatusCopy, Sidebar } from './Sidebar';

const baseProps = {
  activeTab: 'dashboard' as const, onTabChange: vi.fn(), busy: { scan: false, sync: false }, dataScope: 'local' as const,
  dataStatus: {
    loading: false, stale: false, lastRefreshedAt: '2026-07-15T14:30:00+08:00', unsyncedRecords: 0,
    cloudCapabilityVerified: true, cloudFirstSyncCompleted: true,
  },
  cloudConfigured: true, cloudAuthenticated: true, cloudCapabilityVerified: true, cloudReady: true, pendingUploads: 0,
  onScan: vi.fn(), onSync: vi.fn(), onCheckCloudStatus: vi.fn(), onOpenCloudSettings: vi.fn(), onOpenPalette: vi.fn(),
  appVersion: '1.2.72',
};

const navLabels = () => [...screen.getByRole('navigation', { name: '主要页面导航' }).querySelectorAll('button')]
  .map((button) => button.textContent);

describe('Sidebar', () => {
  // 评审 I1：此刻没用的就不出现。总开关关着（或设置还没读到）时没有「接入」，入口在设置的「模型接入」分区。
  it('「接入」只在模型接入明确打开时出现，其余一级入口始终在', () => {
    const { rerender } = render(<Sidebar {...baseProps} />);
    expect(navLabels()).toEqual(['概览', '额度', '账目', '设置与云端']);
    rerender(<Sidebar {...baseProps} modelAccessEnabled />);
    expect(navLabels()).toEqual(['概览', '额度', '账目', '接入', '设置与云端']);
    rerender(<Sidebar {...baseProps} modelAccessEnabled={false} />);
    expect(navLabels()).toEqual(['概览', '额度', '账目', '设置与云端']);
  });

  it.each([
    ['dashboard', '概览'], ['allowances', '额度'], ['logs', '账目'], ['behavior', '账目'], ['reports', '账目'],
    ['agents', '接入'], ['providers', '接入'], ['gateway', '接入'], ['routing', '接入'], ['settings', '设置与云端'],
  ] as const)('%s 页高亮「%s」，同时只有一处当前页', (tab, name) => {
    render(<Sidebar {...baseProps} modelAccessEnabled activeTab={tab} />);
    const current = screen.getByRole('navigation', { name: '主要页面导航' }).querySelectorAll('[aria-current="page"]');
    expect([...current].map((button) => button.textContent)).toEqual([name]);
  });

  it('回到一组时落在上次看的那一页；在本组里再点不换页', () => {
    const onTabChange = vi.fn();
    const { rerender } = render(<Sidebar {...baseProps} onTabChange={onTabChange} />);
    fireEvent.click(screen.getByRole('button', { name: '账目' }));
    expect(onTabChange).toHaveBeenLastCalledWith('logs');
    rerender(<Sidebar {...baseProps} activeTab="behavior" onTabChange={onTabChange} />);
    fireEvent.click(screen.getByRole('button', { name: '账目' }));
    expect(onTabChange).toHaveBeenLastCalledWith('behavior');
    rerender(<Sidebar {...baseProps} activeTab="settings" onTabChange={onTabChange} />);
    fireEvent.click(screen.getByRole('button', { name: '账目' }));
    expect(onTabChange).toHaveBeenLastCalledWith('behavior');
  });

  it('品牌使用随主题着色的装饰性矢量，悬停能看到版本', () => {
    const { container } = render(<Sidebar {...baseProps} />);
    const mark = container.querySelector('.side-brand svg');
    expect(mark).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('.side-brand img')).toBeNull();
    expect(container.querySelector('.side-brand')).toHaveAttribute('title', expect.stringContaining('v1.2.72'));
    // 浏览器里没有原生毛玻璃，用不透明底色。
    expect(container.querySelector('.app-sidebar')).not.toHaveAttribute('data-vibrancy');
  });

  it('「搜索或跳转」打开命令面板', () => {
    const onOpenPalette = vi.fn();
    render(<Sidebar {...baseProps} onOpenPalette={onOpenPalette} />);
    fireEvent.click(screen.getByRole('button', { name: /搜索或跳转/ }));
    expect(onOpenPalette).toHaveBeenCalledOnce();
  });

  it('扫描进行中显示动作级反馈并锁定重复入口', () => {
    const { rerender } = render(<Sidebar {...baseProps} />);
    fireEvent.click(screen.getByRole('button', { name: '扫描本地日志' }));
    expect(baseProps.onScan).toHaveBeenCalledOnce();
    rerender(<Sidebar {...baseProps} busy={{ scan: true, sync: false }} />);
    const scan = screen.getByRole('button', { name: '正在扫描本地各 AI 工具日志' });
    expect(scan).toBeDisabled();
    expect(scan).toHaveAttribute('aria-busy', 'true');
    expect(scan.querySelector('.animate-spin')).toBeTruthy();
  });

  it('没连过云端的人看不到云端那一行', () => {
    render(<Sidebar {...baseProps} cloudConfigured={false} />);
    expect(screen.queryByRole('button', { name: /同步|云端状态/ })).not.toBeInTheDocument();
  });

  it('同步进行中显示动作级反馈并锁定重复入口', () => {
    render(<Sidebar {...baseProps} busy={{ scan: false, sync: true }} />);
    const sync = screen.getByRole('button', { name: '正在同步云端数据' });
    expect(sync).toBeDisabled();
    expect(sync).toHaveAttribute('aria-busy', 'true');
    expect(sync.querySelector('.animate-spin')).toBeTruthy();
  });

  // 同一枚按钮：能同步就同步，差一步就去补那一步，不摆一枚按不了的按钮再另给出路。
  it.each([
    [{}, '立即同步云端', 'onSync'],
    [{ cloudCapabilityVerified: false, cloudReady: false }, '去设置与云端验证 Stats v2', 'onOpenCloudSettings'],
    [{ cloudAuthenticated: false, cloudReady: false }, /登录/, 'onOpenCloudSettings'],
    [{ cloudStatusKnown: false }, '去设置与云端检查云端状态', 'onCheckCloudStatus'],
  ] as const)('云端 %o 时按钮做的是「%s」', (state, name, callback) => {
    const run = vi.fn();
    render(<Sidebar {...baseProps} {...state} {...{ [callback]: run }} />);
    fireEvent.click(screen.getByRole('button', { name }));
    expect(run).toHaveBeenCalledOnce();
  });

  it('待上传数未知（数据库信息未读到或读取失败）时显示「待上传数未知」，不当作 0（GLB-01，T10.180）', () => {
    render(<Sidebar {...baseProps} pendingUploads={null} />);
    expect(document.getElementById('sidebar-cloud-status')).toHaveTextContent('云端可用 · 待上传数未知');
    expect(screen.queryByText(/0 条待上传/)).not.toBeInTheDocument();
  });
});

describe('cloudSidebarStatusCopy 待上传数未知（GLB-01，T10.180）', () => {
  it('待上传数为 null 时显示「待上传数未知」，不落到 0 条或已就绪文案', () => {
    expect(cloudSidebarStatusCopy({
      authenticated: true, capabilityVerified: true, ready: true, pendingUploads: null,
    })).toEqual({ label: '云端可用 · 待上传数未知', compactLabel: '待确认' });
  });

  it('待上传数已知为 0 时仍显示已就绪文案，与未知区分开', () => {
    expect(cloudSidebarStatusCopy({
      authenticated: true, capabilityVerified: true, ready: true, pendingUploads: 0,
    })).toEqual({ label: '本地就绪 · 云端可用', compactLabel: '云端可用' });
  });
});
