import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { isEstimatedLogItem } from '../../types';
import { UsagePage } from './UsagePage';
import { usageSubForTab, type UsageSub } from '../../utils/usageNavigation';
import { provenCacheReuse } from '../../utils/cacheDisplay';
import { recordSourceLabelKey } from './usageSummary';

const summary = {
  totalTokens: 1000, inputTokens: 800, outputTokens: 200, cachedTokens: 3500,
  cacheReadTokens: 3200, cacheWriteTokens: 300, totalCost: 1.5, totalRequests: 10, avgTokensPerReq: 100,
};

function renderPage(sub: UsageSub, toolbar?: ReactNode) {
  return render(
    <UsagePage
      sub={sub}
      toolbar={toolbar}
      overview={<div>概览内容</div>}
      requests={<div>请求列表</div>}
      sessions={<div>旧行为分析</div>}
      allowances={<div>额度详情</div>}
      reports={<div>报告内容</div>}
    />,
  );
}

describe('UsagePage', () => {
  it.each([
    ['overview', '概览', '概览内容'], ['requests', '明细', '请求列表'], ['sessions', '会话', '旧行为分析'],
    ['allowances', '额度', '额度详情'], ['reports', '报告', '报告内容'],
  ] as const)('%s 只渲染当前子页；内容区以子页名称为可访问名称（U-101）', (sub, name, text) => {
    const { container } = renderPage(sub);
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    const panel = screen.getByRole('region', { name });
    expect(panel).toHaveTextContent(text);
    expect(container.querySelector('.usage-panel')!.children).toHaveLength(1);
  });

  it('子页工具行是内容区第一行（T10.276）', () => {
    renderPage('overview', <div data-testid="usage-toolbar">工具行</div>);
    const panel = screen.getByRole('region', { name: '概览' });
    expect(panel.firstElementChild).toBe(screen.getByTestId('usage-toolbar'));
    expect(panel.parentElement?.firstElementChild).toBe(screen.getByRole('heading', { level: 1, name: '概览' }));
  });

  it('每个用量 Tab 对应一个子页，非用量页不给', () => {
    expect(usageSubForTab('dashboard')).toBe('overview');
    expect(usageSubForTab('logs')).toBe('requests');
    expect(usageSubForTab('behavior')).toBe('sessions');
    expect(usageSubForTab('allowances')).toBe('allowances');
    expect(usageSubForTab('settings')).toBeNull();
    expect(usageSubForTab('gateway')).toBeNull();
  });

  it('读写拆分不可证明时复用率不可得，不显示 0', () => {
    expect(provenCacheReuse({ ...summary, cacheReadTokens: undefined })).toBeNull();
  });
});

describe('请求明细的来源与估算标记', () => {
  it('来源标签函数遵守契约 §2.5', () => {
    expect(recordSourceLabelKey({})).toBe('logs.source.scan');
    expect(recordSourceLabelKey({ source: 'scan' })).toBe('logs.source.scan');
    expect(recordSourceLabelKey({ source: 'gateway' })).toBe('logs.source.gateway');
    expect(recordSourceLabelKey({ source: 'imported-external-ledger' })).toBe('logs.source.imported');
    expect(recordSourceLabelKey({ source: `imported-${'mag'}${'pie'}` })).toBe('logs.source.imported');
    expect(recordSourceLabelKey({ source: 'x' })).toBe('logs.source.unknown');
  });

  it('按显式来源区分真实与估算行，零缓存真实行也不标约数', () => {
    expect(isEstimatedLogItem({ tool: 'antigravity', cachedTokens: 0, usageProvenance: 'reported' })).toBe(false);
    expect(isEstimatedLogItem({ tool: 'antigravity', cachedTokens: 1200, usageProvenance: 'estimated' })).toBe(true);
    expect(isEstimatedLogItem({ tool: 'antigravity', cachedTokens: 0, source: 'gateway' })).toBe(false);
  });

  it('兼容未提供来源字段的旧明细响应', () => {
    expect(isEstimatedLogItem({ tool: 'antigravity', cachedTokens: 0 })).toBe(true);
    expect(isEstimatedLogItem({ tool: 'antigravity', cachedTokens: 1200 })).toBe(false);
    expect(isEstimatedLogItem({ tool: 'Antigravity', cachedTokens: 0, cacheReadTokens: 450 })).toBe(false);
    expect(isEstimatedLogItem({ tool: 'trae', cachedTokens: 0 })).toBe(true);
    expect(isEstimatedLogItem({ tool: 'codex', cachedTokens: 0 })).toBe(false);
  });
});
