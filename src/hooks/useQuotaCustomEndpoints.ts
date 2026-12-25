import { invoke } from '@tauri-apps/api/core';
import { type FormEvent, useEffect, useState } from 'react';
import type { CustomQuotaEndpointView } from '../types';
import type { RequestConfirmation } from '../utils/confirmation';
import { t } from '../i18n';
import { causeText } from '../utils/errorText';

export type CustomEndpointAction = { kind: 'toggle' | 'delete'; id: string } | null;

const DEFAULT_CUSTOM_URL = 'https://your-gateway.example.com/v1/me/quota';

export interface UseQuotaCustomEndpointsProps {
  /** 设置分区是否当前可见；隐藏时清理未提交的密钥草稿。 */
  isActive?: boolean;
  /** 上层正在保存设置时，所有改动入口都要先锁住。 */
  settingsBusy: boolean;
  /** 删除本地配置前的统一确认流程。 */
  confirm: RequestConfirmation;
  /** 任一改动成功后通知上层重读额度来源。 */
  onChanged: () => void;
}

/**
 * 公司自定义额度端点这一摊：已存列表、草稿编辑、增删改与它们的忙碌/错误状态。
 * 与快照删除那一摊没有共享写入——云端删除按钮的忙碌态由组件在渲染时拼装。
 */
export function useQuotaCustomEndpoints({
  isActive,
  settingsBusy,
  confirm,
  onChanged,
}: UseQuotaCustomEndpointsProps) {
  const [customEndpoints, setCustomEndpoints] = useState<CustomQuotaEndpointView[]>([]);
  const [customEndpointError, setCustomEndpointError] = useState('');
  const [customEndpointBusy, setCustomEndpointBusy] = useState(false);
  const [activeCustomEndpointAction, setActiveCustomEndpointAction] = useState<CustomEndpointAction>(null);
  const [customEditingId, setCustomEditingId] = useState<string | null>(null);
  const [customName, setCustomName] = useState('');
  const [customUrl, setCustomUrl] = useState(DEFAULT_CUSTOM_URL);
  const [customApiKey, setCustomApiKey] = useState('');

  useEffect(() => {
    if (isActive === false) setCustomApiKey('');
  }, [isActive]);

  const loadCustomEndpoints = async () => {
    try {
      const endpoints = await invoke<CustomQuotaEndpointView[]>('list_custom_quota_endpoints');
      setCustomEndpoints(endpoints);
      setCustomEndpointError('');
    } catch (error) {
      setCustomEndpointError(causeText(error));
    }
  };

  useEffect(() => {
    void loadCustomEndpoints();
  }, []);

  const resetCustomEditor = () => {
    setCustomEditingId(null);
    setCustomName('');
    setCustomUrl(DEFAULT_CUSTOM_URL);
    setCustomApiKey('');
  };

  const saveCustomEndpoint = async (event: FormEvent) => {
    event.preventDefault();
    if (isActive === false || customEndpointBusy || settingsBusy) return;
    setCustomEndpointBusy(true);
    setCustomEndpointError('');
    setCustomApiKey('');
    try {
      const endpoints = await invoke<CustomQuotaEndpointView[]>('upsert_custom_quota_endpoint', {
        input: {
          ...(customEditingId ? { id: customEditingId } : {}),
          displayName: customName,
          url: customUrl,
          ...(customApiKey ? { apiKey: customApiKey } : {}),
          enabled: customEditingId
            ? customEndpoints.find((endpoint) => endpoint.id === customEditingId)?.enabled ?? true
            : true,
        },
      });
      setCustomEndpoints(endpoints);
      resetCustomEditor();
      onChanged();
    } catch (error) {
      setCustomEndpointError(causeText(error));
    } finally {
      setCustomEndpointBusy(false);
    }
  };

  const editCustomEndpoint = (endpoint: CustomQuotaEndpointView) => {
    setCustomEditingId(endpoint.id);
    setCustomName(endpoint.displayName);
    setCustomUrl(endpoint.url);
    setCustomApiKey('');
    setCustomEndpointError('');
  };

  const toggleCustomEndpoint = async (endpoint: CustomQuotaEndpointView) => {
    setActiveCustomEndpointAction({ kind: 'toggle', id: endpoint.id });
    setCustomEndpointBusy(true);
    setCustomEndpointError('');
    try {
      const endpoints = await invoke<CustomQuotaEndpointView[]>('upsert_custom_quota_endpoint', {
        input: {
          id: endpoint.id,
          displayName: endpoint.displayName,
          url: endpoint.url,
          enabled: !endpoint.enabled,
        },
      });
      setCustomEndpoints(endpoints);
      onChanged();
    } catch (error) {
      setCustomEndpointError(causeText(error));
    } finally {
      setCustomEndpointBusy(false);
      setActiveCustomEndpointAction(null);
    }
  };

  const deleteCustomEndpoint = async (endpoint: CustomQuotaEndpointView) => {
    if (!(await confirm({
      title: t('qs.custom.deleteTitle', { name: endpoint.displayName }),
      description: t('qs.custom.deleteBody'),
      confirmLabel: t('qs.custom.deleteConfirm'),
      tone: 'danger',
    }))) return;
    setActiveCustomEndpointAction({ kind: 'delete', id: endpoint.id });
    setCustomEndpointBusy(true);
    setCustomEndpointError('');
    try {
      const endpoints = await invoke<CustomQuotaEndpointView[]>('delete_custom_quota_endpoint', {
        id: endpoint.id,
      });
      setCustomEndpoints(endpoints);
      if (customEditingId === endpoint.id) resetCustomEditor();
      onChanged();
    } catch (error) {
      setCustomEndpointError(causeText(error));
    } finally {
      setCustomEndpointBusy(false);
      setActiveCustomEndpointAction(null);
    }
  };

  const endpointActionBusy = (kind: Exclude<CustomEndpointAction, null>['kind'], id: string) =>
    customEndpointBusy && activeCustomEndpointAction?.kind === kind && activeCustomEndpointAction.id === id;

  return {
    /** 已存的端点列表；空数组表示还没读到或确实没有。 */
    endpoints: customEndpoints,
    error: customEndpointError,
    /** 任一新增/改动/删除请求在途。 */
    busy: customEndpointBusy,
    /** 正在编辑的端点 id；null 表示新增。 */
    editingId: customEditingId,
    /** 草稿字段。 */
    name: customName,
    url: customUrl,
    apiKey: customApiKey,
    setName: setCustomName,
    setUrl: setCustomUrl,
    setApiKey: setCustomApiKey,
    /** 某个行内动作（启用/停用、删除）是否在途。 */
    actionBusy: endpointActionBusy,
    /** 保存草稿（表单提交）。 */
    save: saveCustomEndpoint,
    /** 草稿保存本身在途（没有行内动作在跑）。 */
    saveBusy: customEndpointBusy && activeCustomEndpointAction === null,
    edit: editCustomEndpoint,
    cancelEdit: resetCustomEditor,
    toggle: toggleCustomEndpoint,
    remove: deleteCustomEndpoint,
  };
}
