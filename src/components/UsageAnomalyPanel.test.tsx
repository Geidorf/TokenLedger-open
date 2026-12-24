import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLangPreference } from '../i18n';
import type { AnomalyReport } from '../utils/usageAnomaly';
import { UsageAnomalyView } from './UsageAnomalyPanel';

const today = new Date(2026, 9, 24, 15, 30);

const report = (findings: AnomalyReport['findings'], checks: AnomalyReport['checks'] = []): AnomalyReport => ({
  generatedAt: '2026-10-24T07:30:00Z',
  baselineDays: 14,
  recentDays: 7,
  recentHours: 24,
  findings,
  checks,
});

const spike = {
  id: 'tokenSpike:2026-10-24 15:00:',
  kind: 'tokenSpike' as const,
  granularity: 'hour' as const,
  bucket: '2026-10-24 15:00',
  subject: null,
  tool: null,
  value: 2_400_000,
  baseline: 300_000,
  ratio: 8,
  unit: 'tokens' as const,
  inProgress: false,
  sample: null,
};

function renderView(props: Partial<Parameters<typeof UsageAnomalyView>[0]> = {}) {
  const onNotifyChange = vi.fn();
  const onSelectDate = vi.fn();
  render(
    <UsageAnomalyView
      report={report([])}
      error=""
      notify={false}
      notifySaving={false}
      notifyError=""
      onNotifyChange={onNotifyChange}
      onSelectDate={onSelectDate}
      now={today}
      {...props}
    />,
  );
  return { onNotifyChange, onSelectDate };
}

describe('UsageAnomalyView', () => {
  it('says nothing unusual happened, with the comparison window', () => {
    renderView();
    expect(screen.getByRole('status')).toHaveTextContent('最近 24 小时与 7 天没有发现异常（与此前 14 天比较）');
  });

  it('shows a finding and drills into its day', () => {
    const { onSelectDate } = renderView({ report: report([spike]) });
    const card = screen.getByRole('button', { name: /Token 突增，今天 15:00/ });
    fireEvent.click(card);
    expect(onSelectDate).toHaveBeenCalledWith('2026-10-24', undefined, false);
  });

  it('passes the model filter when a model surge is opened', () => {
    const { onSelectDate } = renderView({
      report: report([{ ...spike, id: 'm', kind: 'modelSurge', granularity: 'day', bucket: '2026-10-23', subject: 'model-b' }]),
      dayStartHour: 4,
    });
    fireEvent.click(screen.getByRole('button', { name: /model-b 放量/ }));
    expect(onSelectDate).toHaveBeenCalledWith('2026-10-23', { tools: [], models: ['model-b'] }, true);
  });

  it('lists checks that could not run', () => {
    renderView({ report: report([], [{ kind: 'gatewayErrors', state: 'unavailable' }, { kind: 'cacheHitDrop', state: 'insufficientBaseline' }]) });
    expect(screen.getByText('网关错误率突增：本机没有这类数据；缓存命中率骤降：历史不足，暂不评估')).toBeInTheDocument();
  });

  it('toggles notifications through a labelled switch, off by default', () => {
    const { onNotifyChange } = renderView();
    const toggle = screen.getByRole('switch', { name: '异常时系统通知' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    expect(onNotifyChange).toHaveBeenCalledWith(true);
  });

  it('collapses long lists behind a more button', () => {
    const many = Array.from({ length: 8 }, (_, index) => ({ ...spike, id: `s${index}`, bucket: `2026-10-24 0${index}:00` }));
    renderView({ report: report(many) });
    expect(screen.getAllByRole('button', { name: /Token 突增/ })).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: '再显示 2 项' }));
    expect(screen.getAllByRole('button', { name: /Token 突增/ })).toHaveLength(8);
    const less = screen.getByRole('button', { name: '收起' });
    expect(less).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(less);
    expect(screen.getAllByRole('button', { name: /Token 突增/ })).toHaveLength(6);
  });

  it('marks a retained report as stale when a refresh fails', () => {
    renderView({ error: '异常检测读取失败' });
    expect(screen.getByRole('alert')).toHaveTextContent('刷新失败，下面是上一次检查的结果');
    expect(screen.getByRole('status')).not.toHaveClass('is-healthy');
  });

  describe('English', () => {
    afterEach(() => setLangPreference('zh'));

    it('switches every label, card and skipped check without reloading', () => {
      renderView({
        report: report(
          [spike, { ...spike, id: 'm', kind: 'modelSurge', granularity: 'day', bucket: '2026-10-23', subject: 'model-b', ratio: 3 }],
          [{ kind: 'gatewayErrors', state: 'unavailable' }],
        ),
      });
      expect(screen.getByRole('button', { name: /Token 突增，今天 15:00/ })).toBeInTheDocument();
      act(() => setLangPreference('en'));
      expect(screen.getByText('Usage anomalies')).toBeInTheDocument();
      expect(screen.getByText('2 found')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Token spike, Today 15:00, 2\.40M Tokens, Usually 300\.0K Tokens per hour, 8×/ })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^model-b surge, Yesterday, .*Usually .* per day, 3×/ })).toBeInTheDocument();
      expect(screen.getByRole('switch', { name: 'System notification for anomalies' })).toBeInTheDocument();
      expect(screen.getByText('Gateway error rate spike: No local data of this kind')).toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(/[\u4e00-\u9fff]/);
    });

    it('describes a clean window in English', () => {
      setLangPreference('en');
      renderView();
      expect(screen.getByRole('status')).toHaveTextContent('No anomalies in the last 24 hours or 7 days (compared with the previous 14 days).');
    });
  });
});
