import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { StatsData } from '../../types';
import type { SplitDimension, SplitFocus } from '../../utils/usageSplit';
import { UsageSplitPanel, type UsageSplitPanelProps } from './UsageSplitPanel';

const stats = {
  summary: { totalTokens: 1000, inputTokens: 800, outputTokens: 200, cachedTokens: 0, totalCost: 3, totalRequests: 10, avgTokensPerReq: 100 },
  tools: {
    codex: { name: 'codex', input: 500, output: 100, cached: 0, total: 600, cost: 2, requests: 6, models: { 'gpt-5': 600 } },
    claude: { name: 'claude', input: 300, output: 100, cached: 0, total: 400, cost: 1, requests: 4, models: { sonnet: 400 } },
  },
  models: {
    'gpt-5': { name: 'gpt-5', total: 600, requests: 6, input: 500, output: 100, cost: 2 },
    sonnet: { name: 'sonnet', total: 400, requests: 4, input: 300, output: 100, cost: 1 },
  },
  trends: [], heatmap: {}, history: [],
} as unknown as StatsData;

function Harness({ onOpenEntity = vi.fn(), deviceAvailable = false, data = stats, metric = 'tokens', ...rest }: Pick<Partial<UsageSplitPanelProps>, 'metric' | 'selectionRows' | 'colors' | 'onHover'> & { onOpenEntity?: (kind: 'tool' | 'model', id: string) => void; deviceAvailable?: boolean; data?: StatsData }) {
  const [dimension, setDimension] = useState<SplitDimension>('agent');
  const [focus, setFocus] = useState<SplitFocus | null>(null);
  return (
    <UsageSplitPanel stats={data} dimension={dimension} metric={metric} focus={focus} deviceAvailable={deviceAvailable}
      onDimensionChange={setDimension} onFocusChange={setFocus} onOpenEntity={onOpenEntity} {...rest} />
  );
}

const rowNames = () => [...screen.getByRole('list').querySelectorAll('.usage-split-name > span:last-child')]
  .map((name) => name.textContent);

describe('UsageSplitPanel', () => {
  it('点一行只看这一项，切到模型时列表随之收窄，并写明只看谁', () => {
    render(<Harness />);
    expect(rowNames()).toEqual(['Codex', 'Claude']);
    fireEvent.click(screen.getByRole('button', { name: /Claude/, pressed: false }));
    // 选的就是眼前这一行，不再另写一句把列表往下推。
    expect(screen.getByRole('button', { name: /Claude/, pressed: true })).toBeInTheDocument();
    expect(screen.queryByText(/只看Agent/)).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('group', { name: '拆分维度' })).getByRole('button', { name: '模型' }));
    expect(rowNames()).toEqual(['sonnet']);
    expect(screen.getByText(/只看Agent/).closest('[role="status"]')).toHaveTextContent('只看Agent Claude');
    fireEvent.click(screen.getByRole('button', { name: '显示全部' }));
    expect(rowNames()).toEqual(['gpt-5', 'sonnet']);
  });

  it('跟着上面的图排：图看费用就按费用；用不上的维度不出现，也不解释', () => {
    render(<Harness metric="cost" />);
    expect(screen.getByRole('list', { name: '按Agent拆分的费用排行' })).toBeInTheDocument();
    const dimensions = within(screen.getByRole('group', { name: '拆分维度' }));
    expect(dimensions.queryByRole('button', { name: '设备' })).not.toBeInTheDocument();
    expect(dimensions.queryByRole('button', { name: '账号' })).not.toBeInTheDocument();
    expect(screen.queryByText(/云端汇总|网关供应商/)).not.toBeInTheDocument();
  });

  it('图上选了一段：按那一段的量重排；这一维度没有逐段数据时照列全部并说明', () => {
    const { rerender } = render(<Harness selectionRows={[{ id: 'claude', value: 90 }, { id: 'codex', value: 10 }]} />);
    expect(rowNames()).toEqual(['Claude', 'Codex']);
    expect(screen.getByRole('button', { name: /Claude/, pressed: false })).toHaveTextContent('90%');
    rerender(<Harness selectionRows={null} />);
    expect(rowNames()).toEqual(['Codex', 'Claude']);
    expect(screen.getByText(/Agent.*(没有|整段|全部)/)).toBeInTheDocument();
  });

  it('横条与图里的柱子同色；鼠标停在一行上告诉图只亮它', () => {
    const onHover = vi.fn();
    const { container } = render(<Harness colors={new Map([['codex', 'rgb(1, 2, 3)']])} onHover={onHover} />);
    expect(container.querySelector('.usage-split-bar')!.innerHTML).toContain('rgb(1, 2, 3)');
    fireEvent.pointerEnter(container.querySelectorAll('.usage-split-row')[1]);
    expect(onHover).toHaveBeenLastCalledWith('claude');
    fireEvent.pointerLeave(container.querySelectorAll('.usage-split-row')[1]);
    expect(onHover).toHaveBeenLastCalledWith(null);
  });

  it('有网关供应商时能按账号拆分，且不带看板入口', () => {
    const local = {
      ...stats,
      providers: { openai: { name: 'openai', input: 200, output: 80, cached: 0, total: 280, cost: 0.8, requests: 1 } },
    } as unknown as StatsData;
    render(<Harness data={local} onOpenEntity={vi.fn()} />);
    fireEvent.click(within(screen.getByRole('group', { name: '拆分维度' })).getByRole('button', { name: '账号' }));
    expect(rowNames()).toEqual(['openai']);
    expect(screen.getByText(/账号即网关供应商/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /专属看板/ })).not.toBeInTheDocument();
  });

  it('看板按钮打开原有专属看板', () => {
    const onOpenEntity = vi.fn();
    render(<Harness onOpenEntity={onOpenEntity} />);
    fireEvent.click(screen.getByRole('button', { name: '打开 Codex 专属看板' }));
    expect(onOpenEntity).toHaveBeenCalledWith('tool', 'codex');
  });
});
