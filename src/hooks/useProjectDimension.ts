import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  PROJECT_DIMENSION_CONSENT_VERSION,
  parseProjectDimensionStatus,
  projectCommandError,
  type ProjectDimensionStatus,
} from '../utils/projectDimension';
import { reportError } from '../utils/reportError';
import { t } from '../i18n';

/**
 * 本机项目索引的开关与进度。不走 `save_settings`：开启、关闭与清除在数据库事务里完成
 * （T10.165 / ADR-016）。
 */
export function useProjectDimension(active = true) {
  const [status, setStatus] = useState<ProjectDimensionStatus | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const apply = useCallback((raw: unknown) => {
    const next = parseProjectDimensionStatus(raw);
    if (!next) {
      setError(t('projectDim.statusUnknown'));
      return null;
    }
    setStatus(next);
    setError('');
    return next;
  }, []);

  const refresh = useCallback(async () => {
    try {
      apply(await invoke('get_project_dimension_status'));
    } catch (cause) {
      const { message } = reportError(cause, 'project-dimension', String(cause));
      setError(projectCommandError(message));
    } finally {
      setLoaded(true);
    }
  }, [apply]);

  useEffect(() => {
    if (!active) return undefined;
    let disposed = false;
    const stops: Array<() => void> = [];
    void refresh();
    void listen<unknown>('project-index-updated', (event) => {
      if (!disposed) apply(event.payload);
    }).then((stop) => {
      if (disposed) stop();
      else stops.push(stop);
    }).catch((cause: unknown) => { reportError(cause, 'project-dimension-status-listener'); });
    void listen<{ done?: number; total?: number }>('project-index-progress', (event) => {
      if (disposed) return;
      const done = event.payload?.done;
      const total = event.payload?.total;
      if (typeof done !== 'number' || typeof total !== 'number') return;
      setStatus((current) => (current ? { ...current, backfill: { ...current.backfill, done, total, status: 'running' } } : current));
    }).then((stop) => {
      if (disposed) stop();
      else stops.push(stop);
    }).catch((cause: unknown) => { reportError(cause, 'project-dimension-progress-listener'); });
    return () => {
      disposed = true;
      stops.forEach((stop) => stop());
    };
  }, [active, apply, refresh]);

  /**
   * 跑一条项目维度命令：忙碌 → 清错 → 应用响应 → 失败时把后端消息翻成用户能读的一句话。
   *
   * 两个入口（开关、重建索引）此前各写一遍这段，只有 `invoke` 的那条命令不同。
   */
  const runCommand = useCallback(async (command: Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      return apply(await command) ?? null;
    } catch (cause) {
      const { message } = reportError(cause, 'project-dimension', String(cause));
      setError(projectCommandError(message));
      return null;
    } finally {
      setBusy(false);
    }
  }, [apply]);

  const setEnabled = useCallback((enabled: boolean) => runCommand(invoke('set_project_dimension', {
    enabled,
    consentVersion: enabled ? PROJECT_DIMENSION_CONSENT_VERSION : null,
  })), [runCommand]);

  const rebuild = useCallback(() => runCommand(invoke('rebuild_project_index')), [runCommand]);

  return { status, loaded, busy, error, refresh, setEnabled, rebuild };
}
