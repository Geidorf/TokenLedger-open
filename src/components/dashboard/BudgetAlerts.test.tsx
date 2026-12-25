import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import type { BudgetLevel, BudgetRule } from '../../utils/contracts/budget';
import { BudgetAlerts } from './BudgetAlerts';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const rule = (id: string, scopeId: string, enabled = true): BudgetRule => ({
  id, enabled, period: 'month', metric: 'cost', scopeKind: 'tool', scopeId, limit: 50, warnPercent: 80,
});
const status = (ruleId: string, percent: number, level: BudgetLevel, limit = 50) => ({
  ruleId, periodStart: '2026-12-01', used: percent / 2, limit, percent, level,
});
let rules: BudgetRule[];
let statuses: unknown[];

beforeEach(() => {
  vi.mocked(invoke).mockImplementation(async (command) => (
    command === 'get_budget_settings' ? { notify: false, rules } : { generatedAt: '', statuses }
  ));
});
afterEach(() => { cleanup(); vi.mocked(invoke).mockClear(); });

const settled = () => waitFor(() => expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === 'get_budget_status').length).toBeGreaterThan(1));

describe('概览上接近或超出的预算', () => {
  it('没到提醒线、已停用或读数对不上时什么都不画', async () => {
    rules = [rule('a', 'codex'), rule('b', 'claude', false), rule('c', 'gemini')];
    statuses = [status('a', 40, 'ok'), status('b', 120, 'over'), status('c', 120, 'over', 60)];
    const { container } = render(<BudgetAlerts scope="local" />);
    await settled();
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('先超出再接近，最多三条，其余写数量，点开去设置；提醒关着也照样显示', async () => {
    rules = ['codex', 'claude', 'gemini', 'grok'].map((id) => rule(id, id));
    statuses = [status('codex', 85, 'warn'), status('claude', 102, 'over'), status('gemini', 300, 'over'), status('grok', 90, 'warn')];
    const onOpen = vi.fn();
    render(<BudgetAlerts scope="local" onOpenSettings={onOpen} />);
    await screen.findByRole('region', { name: '接近或超出的预算' });
    const rows = [...document.querySelectorAll('.budget-alerts-row')].map((row) => row.textContent);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/已超出.*Gemini.*300%/);
    expect(rows[1]).toMatch(/已超出.*Claude.*102%/);
    expect(rows[2]).toMatch(/接近上限.*Grok.*90%/);
    fireEvent.click(screen.getByRole('button', { name: '还有 1 条' }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('预算卡片摆上来就收起，期间不读数；卡片拿掉后重新读', async () => {
    rules = [rule('claude', 'claude')];
    statuses = [status('claude', 102, 'over')];
    const reads = () => vi.mocked(invoke).mock.calls.filter(([name]) => name === 'get_budget_status').length;
    const { container, rerender } = render(<BudgetAlerts scope="local" covered />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('get_budget_settings'));
    await act(async () => {});
    expect(reads()).toBe(0);
    expect(container).toBeEmptyDOMElement();

    rerender(<BudgetAlerts scope="local" covered={false} />);
    await screen.findByRole('region', { name: '接近或超出的预算' });
    const before = reads();
    rerender(<BudgetAlerts scope="local" covered />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(reads()).toBe(before);
  });
});
