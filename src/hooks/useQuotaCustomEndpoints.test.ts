import { act, renderHook, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import type { FormEvent } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomQuotaEndpointView } from '../types';
import type { RequestConfirmation } from '../utils/confirmation';
import { useQuotaCustomEndpoints } from './useQuotaCustomEndpoints';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const endpoint: CustomQuotaEndpointView = {
  id: 'company-1',
  providerId: 'company-openapi-company-1',
  displayName: '研发账号额度',
  url: 'https://quota.example.com/v1/me/quota',
  enabled: false,
  hasApiKey: true,
  schemaVerified: true,
};

const submitEvent = () => ({ preventDefault: vi.fn() }) as unknown as FormEvent;

interface Props {
  isActive: boolean;
  settingsBusy: boolean;
  confirm: RequestConfirmation;
  onChanged: () => void;
}

function renderEndpoints(overrides: Partial<Props> = {}) {
  const props: Props = {
    isActive: true,
    settingsBusy: false,
    confirm: vi.fn(async () => true),
    onChanged: vi.fn(),
    ...overrides,
  };
  const view = renderHook((current: Props) => useQuotaCustomEndpoints(current), { initialProps: props });
  return { ...view, props };
}

describe('useQuotaCustomEndpoints', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
  });

  it('挂载即读出已存来源，空列表就是没有配置', async () => {
    vi.mocked(invoke).mockImplementation((async (command: string) => {
      if (command === 'list_custom_quota_endpoints') return [endpoint];
      throw new Error(`unexpected ${command}`);
    }) as never);

    const { result } = renderEndpoints();

    expect(result.current.endpoints).toEqual([]);
    await waitFor(() => expect(result.current.endpoints).toEqual([endpoint]));
    expect(result.current.error).toBe('');
    expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === 'list_custom_quota_endpoints')).toHaveLength(1);
  });

  it('保存成功后列表更新、草稿清空并通知上层刷新额度', async () => {
    const added = { ...endpoint, id: 'company-2', enabled: true };
    vi.mocked(invoke).mockImplementation((async (command: string) => {
      if (command === 'list_custom_quota_endpoints') return [];
      if (command === 'upsert_custom_quota_endpoint') return [added];
      throw new Error(`unexpected ${command}`);
    }) as never);

    const { result, props } = renderEndpoints();
    await waitFor(() => expect(result.current.endpoints).toEqual([]));

    act(() => {
      result.current.setName('研发账号额度');
      result.current.setUrl(added.url);
      result.current.setApiKey('fixture-key');
    });

    await act(async () => {
      await result.current.save(submitEvent());
    });

    expect(invoke).toHaveBeenCalledWith('upsert_custom_quota_endpoint', {
      input: { displayName: '研发账号额度', url: added.url, apiKey: 'fixture-key', enabled: true },
    });
    expect(result.current.endpoints).toEqual([added]);
    expect(result.current.name).toBe('');
    expect(result.current.apiKey).toBe('');
    expect(result.current.editingId).toBeNull();
    expect(result.current.busy).toBe(false);
    expect(props.onChanged).toHaveBeenCalledTimes(1);
  });

  it('保存失败进入错误态，保留姓名与地址但清掉密钥', async () => {
    vi.mocked(invoke).mockImplementation((async (command: string) => {
      if (command === 'list_custom_quota_endpoints') return [];
      throw '模拟保存失败';
    }) as never);

    const { result, props } = renderEndpoints();
    await waitFor(() => expect(result.current.endpoints).toEqual([]));

    act(() => {
      result.current.setName('研发账号额度');
      result.current.setUrl(endpoint.url);
      result.current.setApiKey('fixture-key');
    });

    await act(async () => {
      await result.current.save(submitEvent());
    });

    expect(result.current.error).toBe('模拟保存失败');
    expect(result.current.name).toBe('研发账号额度');
    expect(result.current.url).toBe(endpoint.url);
    expect(result.current.apiKey).toBe('');
    expect(result.current.busy).toBe(false);
    expect(props.onChanged).not.toHaveBeenCalled();
  });

  it('行内启用只锁自己那一行，成功后按返回列表更新', async () => {
    let settleToggle!: (value: CustomQuotaEndpointView[]) => void;
    vi.mocked(invoke).mockImplementation(((command: string) => {
      if (command === 'list_custom_quota_endpoints') return Promise.resolve([endpoint]);
      if (command === 'upsert_custom_quota_endpoint') {
        return new Promise<CustomQuotaEndpointView[]>((resolve) => {
          settleToggle = resolve;
        });
      }
      return Promise.reject(new Error(`unexpected ${command}`));
    }) as never);

    const { result, props } = renderEndpoints();
    await waitFor(() => expect(result.current.endpoints).toEqual([endpoint]));

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.toggle(endpoint);
    });

    expect(result.current.actionBusy('toggle', endpoint.id)).toBe(true);
    expect(result.current.actionBusy('delete', endpoint.id)).toBe(false);
    expect(result.current.saveBusy).toBe(false);
    expect(result.current.busy).toBe(true);

    await act(async () => {
      settleToggle([{ ...endpoint, enabled: true }]);
      await pending;
    });

    expect(result.current.endpoints).toEqual([{ ...endpoint, enabled: true }]);
    expect(result.current.busy).toBe(false);
    expect(result.current.actionBusy('toggle', endpoint.id)).toBe(false);
    expect(props.onChanged).toHaveBeenCalledTimes(1);
  });

  it('删除要事先确认；取消则不发请求', async () => {
    const confirm = vi.fn<RequestConfirmation>(async () => false);
    vi.mocked(invoke).mockImplementation((async (command: string) => {
      if (command === 'list_custom_quota_endpoints') return [endpoint];
      throw new Error(`unexpected ${command}`);
    }) as never);

    const { result } = renderEndpoints({ confirm });
    await waitFor(() => expect(result.current.endpoints).toEqual([endpoint]));

    await act(async () => {
      await result.current.remove(endpoint);
    });

    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: '删除“研发账号额度”的本机额度来源？', tone: 'danger' }));
    expect(invoke).not.toHaveBeenCalledWith('delete_custom_quota_endpoint', expect.anything());
    expect(result.current.endpoints).toEqual([endpoint]);
  });

  it('删除当前正在编辑的来源后同时收起编辑器', async () => {
    vi.mocked(invoke).mockImplementation((async (command: string) => {
      if (command === 'list_custom_quota_endpoints') return [endpoint];
      if (command === 'delete_custom_quota_endpoint') return [];
      throw new Error(`unexpected ${command}`);
    }) as never);

    const { result } = renderEndpoints();
    await waitFor(() => expect(result.current.endpoints).toEqual([endpoint]));
    act(() => result.current.edit(endpoint));
    expect(result.current.editingId).toBe(endpoint.id);

    await act(async () => {
      await result.current.remove(endpoint);
    });

    expect(invoke).toHaveBeenCalledWith('delete_custom_quota_endpoint', { id: endpoint.id });
    expect(result.current.endpoints).toEqual([]);
    expect(result.current.editingId).toBeNull();
  });

  it('删除失败进入错误态并释放忙碌', async () => {
    vi.mocked(invoke).mockImplementation((async (command: string) => {
      if (command === 'list_custom_quota_endpoints') return [endpoint];
      throw '删除失败原因';
    }) as never);

    const { result } = renderEndpoints();
    await waitFor(() => expect(result.current.endpoints).toEqual([endpoint]));

    await act(async () => {
      await result.current.remove(endpoint);
    });

    expect(result.current.error).toBe('删除失败原因');
    expect(result.current.busy).toBe(false);
    expect(result.current.actionBusy('delete', endpoint.id)).toBe(false);
    expect(result.current.endpoints).toEqual([endpoint]);
  });

  it('切走分区只清未提交的密钥草稿', async () => {
    vi.mocked(invoke).mockImplementation((async (command: string) => {
      if (command === 'list_custom_quota_endpoints') return [];
      throw new Error(`unexpected ${command}`);
    }) as never);

    const { result, rerender, props } = renderEndpoints();
    await waitFor(() => expect(result.current.endpoints).toEqual([]));
    act(() => {
      result.current.setName('草稿名');
      result.current.setUrl('https://draft.example.com/v1/me/quota');
      result.current.setApiKey('fixture-draft');
    });

    rerender({ ...props, isActive: false });

    expect(result.current.apiKey).toBe('');
    expect(result.current.name).toBe('草稿名');
    expect(result.current.url).toBe('https://draft.example.com/v1/me/quota');
  });

  it('上层正在保存设置时保存与增改都不发送请求', async () => {
    vi.mocked(invoke).mockImplementation((async (command: string) => {
      if (command === 'list_custom_quota_endpoints') return [endpoint];
      throw new Error(`unexpected ${command}`);
    }) as never);

    const { result } = renderEndpoints({ settingsBusy: true });
    await waitFor(() => expect(result.current.endpoints).toEqual([endpoint]));

    await act(async () => {
      await result.current.save(submitEvent());
    });

    expect(invoke).not.toHaveBeenCalledWith('upsert_custom_quota_endpoint', expect.anything());
  });
});
