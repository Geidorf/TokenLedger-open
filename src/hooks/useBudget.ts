import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { beginRequest, isCurrentRequest } from '../utils/contracts/statsQuery';
import {
  DEFAULT_BUDGET_SETTINGS,
  parseBudgetSettings,
  parseBudgetStatusReport,
  type BudgetSettings,
  type BudgetStatusReport,
} from '../utils/contracts/budget';
import { t } from '../i18n';
import { reportError } from '../utils/reportError';

/**
 * 预算与超支提醒的 React 侧：读设置、存设置、按周期重读当前用量。
 *
 * 取值枚举、Wire 类型、默认值与解析函数在 `src/utils/contracts/budget.ts`（非 React 契约）。
 * 预算只看已经发生的用量，按今日 / 本周 / 本月的日历周期，与看板同一份本机统计；不做外推预测。
 */

export function useBudgetSettings() {
  const [settings, setSettings] = useState<BudgetSettings>(DEFAULT_BUDGET_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const saveId = useRef(0);
  const loadId = useRef(0);
  const mounted = useRef(true);

  const reload = useCallback(() => {
    if (!mounted.current) return;
    const requestId = beginRequest(loadId);
    setLoading(true);
    setError('');
    invoke<unknown>('get_budget_settings')
      .then((value) => {
        if (isCurrentRequest(loadId, requestId)) setSettings(parseBudgetSettings(value));
      })
      .catch((cause: unknown) => {
        reportError(cause, 'budget-settings');
        if (isCurrentRequest(loadId, requestId)) setError(t('budget.error.load'));
      })
      .finally(() => {
        if (!mounted.current || !isCurrentRequest(loadId, requestId)) return;
        setLoaded(true);
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    mounted.current = true;
    reload();
    return () => {
      mounted.current = false;
      loadId.current += 1;
    };
  }, [reload]);

  const save = useCallback(async (next: BudgetSettings): Promise<boolean> => {
    const requestId = beginRequest(saveId);
    const previous = settings;
    setSettings(next);
    setSaving(true);
    setError('');
    try {
      const response = await invoke<unknown>('set_budget_settings', { settings: next });
      if (isCurrentRequest(saveId, requestId)) setSettings(parseBudgetSettings(response));
      return true;
    } catch (cause) {
      reportError(cause, 'budget-settings');
      if (!isCurrentRequest(saveId, requestId)) return false;
      setSettings(previous);
      setError(t('budget.error.save'));
      return false;
    } finally {
      if (isCurrentRequest(saveId, requestId)) setSaving(false);
    }
  }, [settings]);

  return { settings, loaded, loading, saving, error, save, reload };
}

/** 读取当前各预算的用量；本机统计更新（`stats-updated`）或 `revision` 变化时重读。 */
export function useBudgetStatus(revision: unknown) {
  const [state, setState] = useState<{
    revision: unknown;
    report: BudgetStatusReport | null;
    pending: boolean;
    error: string;
  }>({ revision, report: null, pending: true, error: '' });
  const loadId = useRef(0);
  const mounted = useRef(false);

  const reload = useCallback(() => {
    if (!mounted.current) return;
    const requestId = beginRequest(loadId);
    setState(previous => ({
      revision,
      report: previous.revision === revision ? previous.report : null,
      pending: true,
      error: '',
    }));
    invoke<unknown>('get_budget_status')
      .then((value) => {
        if (!mounted.current || !isCurrentRequest(loadId, requestId)) return;
        const parsed = parseBudgetStatusReport(value);
        setState({ revision, report: parsed, pending: false, error: parsed ? '' : t('budget.error.status') });
      })
      .catch((cause: unknown) => {
        reportError(cause, 'budget-status');
        if (!mounted.current || !isCurrentRequest(loadId, requestId)) return;
        setState({ revision, report: null, pending: false, error: t('budget.error.status') });
      });
  }, [revision]);

  useEffect(() => {
    mounted.current = true;
    reload();
    return () => {
      mounted.current = false;
      loadId.current += 1;
    };
  }, [reload]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    listen('stats-updated', () => { if (!disposed) reload(); })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch((cause: unknown) => {
        // The status refresh has polling and visibility fallbacks, but a missing event subscription must remain diagnosable.
        reportError(cause, 'budget-status-listener');
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [reload]);

  // 周期按本地日历走：窗口重新可见、跨日、或每 5 分钟（网关用量不发 stats-updated）重读一次，
  // 页面不会停在昨天的读数上，与托盘一致。
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    let day = new Date().toDateString();
    let lastLoad = Date.now();
    const reconcile = (force: boolean) => {
      if (document.visibilityState !== 'visible') return;
      const today = new Date().toDateString();
      if (force || today !== day || Date.now() - lastLoad >= BUDGET_STATUS_REFRESH_MS) {
        day = today;
        lastLoad = Date.now();
        reload();
      }
    };
    const onVisibility = () => reconcile(true);
    const timer = setInterval(() => reconcile(false), 60_000);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [reload]);

  // 将读数与规则版本一起保存，首帧也不会把新规则与旧读数拼接。
  const current = state.revision === revision;
  const report = current ? state.report : null;
  const pending = !current || state.pending;
  return {
    report,
    loading: pending && report === null,
    refreshing: pending && report !== null,
    error: current ? state.error : '',
    reload,
  };
}

export const BUDGET_STATUS_REFRESH_MS = 5 * 60_000;
