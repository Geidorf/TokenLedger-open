import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emit } from '@tauri-apps/api/event';
import { clearProviderDraft, readProviderDraft } from './providerDrafts';
import { balanceEntryHint, ProvidersPage } from './ProvidersPage';
import * as api from './api';
import type { ProviderView } from './types';

vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn().mockResolvedValue(undefined) }));

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return {
    ...actual,
    listProviders: vi.fn(),
    upsertProvider: vi.fn(),
    setProviderKey: vi.fn(),
    deleteProvider: vi.fn(),
  };
});

const deepseek: ProviderView = { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', wire: 'chat', models: ['deepseek-chat'], enabled: true, hasKey: true };
const relay: ProviderView = { id: 'relay', name: '公司中转', baseUrl: 'https://relay.example.com/v1', wire: 'responses', models: [], enabled: true, hasKey: false };

function renderPage(confirm = vi.fn().mockResolvedValue(true)) {
  const notify = vi.fn();
  render(<ProvidersPage onNotify={notify} onConfirm={confirm} />);
  return { notify, confirm };
}

describe('ProvidersPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listProviders).mockResolvedValue([deepseek, relay]);
    vi.mocked(api.upsertProvider).mockImplementation(async (record) => [{ ...record, hasKey: false }]);
    vi.mocked(api.setProviderKey).mockResolvedValue(undefined);
    vi.mocked(api.deleteProvider).mockResolvedValue([relay]);
  });

  it('只显示 key 是否已设置，不读取 key 本身', async () => {
    renderPage();
    expect(await screen.findByText('DeepSeek', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByText('已设置 key')).toBeInTheDocument();
    expect(screen.getByText('未设置 key')).toBeInTheDocument();
  });

  it('缺 key 提示依据实际认证模式，旧本地记录不会因品牌被豁免', async () => {
    vi.mocked(api.listProviders).mockResolvedValue([
      { id: 'ollama', name: '旧本地', baseUrl: 'http://127.0.0.1:11434/v1', wire: 'chat', models: [], enabled: true, hasKey: false },
      { id: 'local-none', name: '明确免密', baseUrl: 'http://127.0.0.1:1234/v1', wire: 'chat', models: [], enabled: true, hasKey: true, authMode: 'none' },
    ]);
    renderPage();
    expect(await screen.findByText(/2 个启用 · 1 个未设置 key/)).toBeInTheDocument();
    expect(screen.getByText('无需 key')).toBeInTheDocument();
    expect(screen.getByText('未设置 key')).toBeInTheDocument();
    expect(screen.queryByText('已设置 key')).not.toBeInTheDocument();
  });

  it('本地预设显式保存免密模式，编辑与开关往返保留它', async () => {
    const local: ProviderView = { id: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', wire: 'chat', models: ['qwen'], enabled: true, hasKey: false, authMode: 'none' };
    vi.mocked(api.listProviders).mockResolvedValueOnce([]).mockResolvedValue([local]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /添加供应商/ }));
    fireEvent.click(screen.getByRole('button', { name: /Ollama/ }));
    expect(screen.getByLabelText(/上游认证/)).toHaveValue('none');
    expect(screen.queryByPlaceholderText('sk-…')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.upsertProvider).toHaveBeenCalledWith(expect.objectContaining({ id: 'ollama', authMode: 'none' })));
    expect(api.setProviderKey).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: /Ollama.*模型/ }));
    expect(screen.getByLabelText(/上游认证/)).toHaveValue('none');
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    fireEvent.click(await screen.findByRole('switch', { name: '启用 Ollama' }));
    await waitFor(() => expect(api.upsertProvider).toHaveBeenCalledWith(expect.objectContaining({ id: 'ollama', authMode: 'none', enabled: false })));
  });

  it('从预设添加：写入接口地址与模型，key 只写入钥匙串', async () => {
    vi.mocked(api.listProviders).mockResolvedValueOnce([]).mockResolvedValue([{ ...deepseek, id: 'deepseek' }]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /添加供应商/ }));
    fireEvent.click(screen.getByRole('button', { name: /DeepSeek/ }));
    // 预设已经填好名称和地址，光标直接停在 key 那一格。
    await waitFor(() => expect(screen.getByPlaceholderText('sk-…')).toHaveFocus());
    fireEvent.change(screen.getByPlaceholderText('sk-…'), { target: { value: 'sk-secret-1234' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.setProviderKey).toHaveBeenCalledWith('deepseek', 'sk-secret-1234'));
    expect(api.upsertProvider).toHaveBeenCalledWith(expect.objectContaining({
      id: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      wire: 'chat',
      models: ['deepseek-chat', 'deepseek-reasoner'],
      enabled: true,
    }));
    expect(vi.mocked(api.upsertProvider).mock.calls[0][0]).not.toHaveProperty('key');
    await waitFor(() => expect(screen.queryByPlaceholderText('sk-…')).toBeNull());
  });

  it('编辑时 key 留空则不改动钥匙串', async () => {
    renderPage();
    fireEvent.click(await screen.findByText('DeepSeek', { selector: 'strong' }));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.upsertProvider).toHaveBeenCalled());
    expect(api.setProviderKey).not.toHaveBeenCalled();
  });

  it('启用开关提交 enabled 变化', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('switch', { name: '启用 DeepSeek' }));
    await waitFor(() => expect(api.upsertProvider).toHaveBeenCalledWith(expect.objectContaining({ id: 'deepseek', enabled: false })));
  });

  it('删除 key 需确认并以空字符串调用', async () => {
    const { confirm } = renderPage();
    fireEvent.click(await screen.findByText('DeepSeek', { selector: 'strong' }));
    fireEvent.click(screen.getByRole('button', { name: '删除 key' }));
    await waitFor(() => expect(api.setProviderKey).toHaveBeenCalledWith('deepseek', ''));
    expect(confirm).toHaveBeenCalled();
  });

  it('取消确认则不删除供应商', async () => {
    renderPage(vi.fn().mockResolvedValue(false));
    fireEvent.click(await screen.findByText('DeepSeek', { selector: 'strong' }));
    fireEvent.click(screen.getByRole('button', { name: '删除供应商' }));
    await waitFor(() => expect(api.deleteProvider).not.toHaveBeenCalled());
  });

  it('编辑页给出余额入口：官方余额与中转同源地址分开提示，并跳到额度设置', async () => {
    expect(balanceEntryHint('https://api.deepseek.com/v1')).toContain('官方余额');
    expect(balanceEntryHint('https://openrouter.ai/api/v1')).toContain('官方余额');
    expect(balanceEntryHint('https://relay.example.com/v1')).toContain('同源余额地址');
    renderPage();
    fireEvent.click(await screen.findByText('DeepSeek', { selector: 'strong' }));
    fireEvent.click(screen.getByRole('button', { name: '查看 DeepSeek 余额' }));
    await waitFor(() => expect(emit).toHaveBeenCalledWith('open-settings', { anchor: 'settings-quota' }));
  });

  it('新增自定义供应商时按名称自动派生 ID，且 ID 字段默认折叠为高级项', async () => {
    clearProviderDraft('new:custom');
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /添加供应商/ }));
    fireEvent.click(screen.getByRole('button', { name: /自定义 OpenAI 兼容/ }));

    // 默认折叠，不直接铺开技术性 ID 输入框
    const toggle = screen.getByRole('button', { name: '展开或收起供应商 ID 高级设置' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText(/^ID/)).not.toBeInTheDocument();

    // 输入名称自动派生 ID，并实时显示在高级项摘要中
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'My Team Gateway' } });
    expect(toggle).toHaveTextContent('高级设置 · 标识：my-team-gateway');

    // 展开后可手工覆写 ID，手工覆写后改名称不再覆盖 ID
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const idInput = screen.getByLabelText(/^ID/);
    expect(idInput).toHaveValue('my-team-gateway');
    fireEvent.change(idInput, { target: { value: 'corp-relay' } });
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'Another Name' } });
    expect(idInput).toHaveValue('corp-relay');

    fireEvent.change(screen.getByLabelText(/^接口地址/), { target: { value: 'https://corp.example/v1' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.upsertProvider).toHaveBeenCalledWith(expect.objectContaining({
      id: 'corp-relay',
      name: 'Another Name',
    })));
  });

  it('延迟名单返回前阻断保存，名单到达后自动重算不撞已有 ID；手填重复或保留 ID 被拦截', async () => {
    clearProviderDraft('new:deepseek');
    clearProviderDraft('new:custom');
    let resolveList!: (items: ProviderView[]) => void;
    vi.mocked(api.listProviders).mockImplementationOnce(() => new Promise((resolve) => { resolveList = resolve; }));

    renderPage();
    // 1. 名单尚未返回时打开 DeepSeek 预设 -> 此时保存按钮禁用并提示等待名单
    fireEvent.click(screen.getByRole('button', { name: /添加供应商/ }));
    fireEvent.click(screen.getByRole('button', { name: /DeepSeek/ }));
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('正在读取现有供应商名单');

    // 2. 延迟名单返回（已有 id = deepseek）-> 自动重算为 deepseek-2，避免覆盖已有供应商
    await act(async () => { resolveList([deepseek, relay]); });
    const toggle = screen.getByRole('button', { name: '展开或收起供应商 ID 高级设置' });
    await waitFor(() => expect(toggle).toHaveTextContent('高级设置 · 标识：deepseek-2'));
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled();

    // 3. 手工输入已有 ID 或后端保留 ID ("group") -> 显示错误并禁用保存、阻止覆盖
    fireEvent.click(toggle);
    const idInput = screen.getByLabelText(/^ID/);
    fireEvent.change(idInput, { target: { value: 'deepseek' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/已存在/);
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();

    fireEvent.change(idInput, { target: { value: 'group' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/保留标识/);
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();

    fireEvent.submit(idInput.closest('form')!);
    expect(api.upsertProvider).not.toHaveBeenCalled();

    // 改为未冲突 ID 后可正常保存
    fireEvent.change(idInput, { target: { value: 'deepseek-alt' } });
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.upsertProvider).toHaveBeenCalledWith(expect.objectContaining({ id: 'deepseek-alt' })));
  });

  it('迟到旧读晚于写入成功与写后刷新返回空列表时不回退名单，随后再添中文供应商得到 provider-2', async () => {
    clearProviderDraft('new:custom');
    const savedA: ProviderView = {
      id: 'provider',
      name: '中文供应商甲',
      baseUrl: 'https://a.example/v1',
      wire: 'chat',
      models: [],
      enabled: true,
      hasKey: false,
      authMode: 'key',
    };

    let resolveStaleRead!: (items: ProviderView[]) => void;
    let callCount = 0;
    // 1) 首挂失败显示「重试」；2) 点「重试」发起慢速旧读（pending）；3) 再点「重试」返回 [] 使表单就绪；
    // 4) 写入成功返回 [savedA] 且写后刷新返回 [savedA]；5) 旧读此时才迟到 resolve([]) -> 必须被丢弃！
    vi.mocked(api.listProviders).mockImplementation(() => {
      callCount += 1;
      if (callCount === 1) return Promise.reject('临时读取失败');
      if (callCount === 2) return new Promise<ProviderView[]>((resolve) => { resolveStaleRead = resolve; });
      if (callCount === 3) return Promise.resolve([]);
      return Promise.resolve([savedA]);
    });
    vi.mocked(api.upsertProvider).mockImplementation(async (record) => (
      record.id === 'provider' ? [savedA] : [savedA, { ...record, hasKey: false }]
    ));

    renderPage();
    const retryBtn = await screen.findByRole('button', { name: '重试' });
    // 发起 call 2（慢速旧读，挂起中）与 call 3（快速返回 []，使新增就绪）
    fireEvent.click(retryBtn);
    fireEvent.click(retryBtn);
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());

    // 新增中文供应商甲（纯中文名经 slugId 派生为 provider）
    fireEvent.click(screen.getByRole('button', { name: /添加供应商/ }));
    fireEvent.click(screen.getByRole('button', { name: /自定义 OpenAI 兼容/ }));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '中文供应商甲' } });
    fireEvent.change(screen.getByLabelText(/^接口地址/), { target: { value: 'https://a.example/v1' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(api.upsertProvider).toHaveBeenCalledWith(expect.objectContaining({ id: 'provider', name: '中文供应商甲' })));
    expect(await screen.findByText('中文供应商甲', { selector: 'strong' })).toBeInTheDocument();

    // 迟到的旧读 call 2 在写入成功与写后刷新之后才返回空列表 -> 必须被丢弃，不得回退名单
    await act(async () => {
      resolveStaleRead([]);
      await Promise.resolve();
    });
    expect(screen.getByText('中文供应商甲', { selector: 'strong' })).toBeInTheDocument();

    // 随后再新增中文供应商乙 -> 自动派生必须避让已有 provider，得到 provider-2
    fireEvent.click(screen.getByRole('button', { name: /添加供应商/ }));
    fireEvent.click(screen.getByRole('button', { name: /自定义 OpenAI 兼容/ }));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '中文供应商乙' } });
    fireEvent.change(screen.getByLabelText(/^接口地址/), { target: { value: 'https://b.example/v1' } });
    const toggle = screen.getByRole('button', { name: '展开或收起供应商 ID 高级设置' });
    expect(toggle).toHaveTextContent('高级设置 · 标识：provider-2');
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.upsertProvider).toHaveBeenCalledWith(expect.objectContaining({ id: 'provider-2', name: '中文供应商乙' })));
  });

  it('跨页保存完成到新页写后刷新返回之间的窗口禁止用旧空快照提交，刷新到达后自动重算为 provider-2', async () => {
    clearProviderDraft('new:custom');
    clearProviderDraft('new:custom-anthropic');
    const savedA: ProviderView = {
      id: 'provider',
      name: '中文供应商甲',
      baseUrl: 'https://a.example/v1',
      wire: 'chat',
      models: [],
      enabled: true,
      hasKey: false,
      authMode: 'key',
    };

    let resolveWriteA!: (items: ProviderView[]) => void;
    let resolvePostWriteRefresh!: (items: ProviderView[]) => void;
    let listCalls = 0;
    vi.mocked(api.listProviders).mockImplementation(() => {
      listCalls += 1;
      // 1: 旧实例首挂读空；2: 新实例在 saving=true 期间重挂读到旧空快照；3: 甲落盘后新实例写后刷新（先挂起）
      if (listCalls <= 2) return Promise.resolve([]);
      return new Promise<ProviderView[]>((resolve) => { resolvePostWriteRefresh = resolve; });
    });
    vi.mocked(api.upsertProvider).mockImplementation((record) => {
      if (record.name === '中文供应商甲') {
        return new Promise<ProviderView[]>((resolve) => { resolveWriteA = resolve; });
      }
      return Promise.resolve([savedA, { ...record, hasKey: false }]);
    });

    const props = { onNotify: vi.fn(), onConfirm: vi.fn() };
    const view = render(<ProvidersPage {...props} />);
    await waitFor(() => expect(api.listProviders).toHaveBeenCalledTimes(1));

    // 1. 旧实例发起中文供应商甲（ID = provider）写入并挂起
    fireEvent.click(screen.getByRole('button', { name: /添加供应商/ }));
    fireEvent.click(screen.getByRole('button', { name: /自定义 OpenAI 兼容/ }));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '中文供应商甲' } });
    fireEvent.change(screen.getByLabelText(/^接口地址/), { target: { value: 'https://a.example/v1' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(api.upsertProvider).toHaveBeenCalledTimes(1);

    // 2. 切走并回到供应商页（卸载旧实例、挂载新实例），新实例在 saving=true 时拿到旧空名单
    view.rerender(<div>其他页面</div>);
    view.rerender(<ProvidersPage {...props} />);
    await waitFor(() => expect(api.listProviders).toHaveBeenCalledTimes(2));

    // 新实例打开另一预设（自定义 Anthropic 兼容）填写中文供应商乙
    fireEvent.click(screen.getByRole('button', { name: /添加供应商/ }));
    fireEvent.click(screen.getByRole('button', { name: /自定义 Anthropic 兼容/ }));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '中文供应商乙' } });
    fireEvent.change(screen.getByLabelText(/^接口地址/), { target: { value: 'https://b.example/v1' } });

    // 3. 甲落盘且 saving 变为 false，但新实例的写后刷新尚未返回：
    //    保存按钮必须同步保持禁用，直接 submit 也被拦截，绝不用旧空快照以 ID=provider 覆盖甲！
    await act(async () => {
      resolveWriteA([savedA]);
      await Promise.resolve();
    });
    await waitFor(() => expect(api.listProviders).toHaveBeenCalledTimes(3));
    const saveBtn = screen.getByRole('button', { name: '保存' });
    expect(saveBtn).toBeDisabled();
    fireEvent.submit(screen.getByLabelText('名称').closest('form')!);
    expect(api.upsertProvider).toHaveBeenCalledTimes(1);

    // 4. 写后刷新返回 [savedA] -> 自动重算为 provider-2 并恢复可提交
    await act(async () => {
      resolvePostWriteRefresh([savedA]);
      await Promise.resolve();
    });
    const toggle = screen.getByRole('button', { name: '展开或收起供应商 ID 高级设置' });
    await waitFor(() => expect(toggle).toHaveTextContent('高级设置 · 标识：provider-2'));
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.upsertProvider).toHaveBeenCalledWith(expect.objectContaining({
      id: 'provider-2',
      name: '中文供应商乙',
    })));
  });

  it('带 Key 新增时主体已落盘但 key 写入失败：表单转为编辑甲，原样重试只补写同一 ID，不新建 provider-2', async () => {
    clearProviderDraft('new:custom');
    let stored: ProviderView[] = [];
    vi.mocked(api.listProviders).mockImplementation(async () => stored);
    vi.mocked(api.upsertProvider).mockImplementation(async (record) => {
      stored = [...stored.filter((provider) => provider.id !== record.id), { ...record, hasKey: false }];
      return stored;
    });
    vi.mocked(api.setProviderKey).mockRejectedValueOnce('钥匙串暂不可用').mockResolvedValue(undefined);

    const { notify } = renderPage();
    await waitFor(() => expect(api.listProviders).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /添加供应商/ }));
    fireEvent.click(screen.getByRole('button', { name: /自定义 OpenAI 兼容/ }));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '中文供应商甲' } });
    fireEvent.change(screen.getByLabelText(/^接口地址/), { target: { value: 'https://a.example/v1' } });
    fireEvent.change(screen.getByPlaceholderText('sk-…'), { target: { value: 'sk-first-key' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('供应商已保存，但 key 未写入：钥匙串暂不可用');
    expect(notify).not.toHaveBeenCalled();
    // 主体已落盘：新增草稿作废，表单转为编辑同一条记录（不再有新增专属的 ID 高级项）
    expect(readProviderDraft('new:custom')).toBeUndefined();
    await waitFor(() => expect(screen.queryByRole('button', { name: '展开或收起供应商 ID 高级设置' })).not.toBeInTheDocument());
    expect(screen.getByLabelText('名称')).toHaveValue('中文供应商甲');

    // 错误和 key 都带到编辑表单，直接再点保存：只补写 provider，绝不新建 provider-2
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('sk-…')).toHaveValue('sk-first-key');
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.setProviderKey).toHaveBeenCalledTimes(2));
    expect(api.setProviderKey).toHaveBeenLastCalledWith('provider', 'sk-first-key');
    expect(vi.mocked(api.upsertProvider).mock.calls.map(([record]) => record.id)).toEqual(['provider', 'provider']);
    expect(stored.map((provider) => provider.id)).toEqual(['provider']);
  });

  it('带 Key 新增时主体已落盘但尾部 listProviders 失败：列表保留甲且给出重试，表单转为编辑甲，再添中文乙才得到 provider-2', async () => {
    clearProviderDraft('new:custom');
    const savedA: ProviderView = {
      id: 'provider',
      name: '中文供应商甲',
      baseUrl: 'https://a.example/v1',
      wire: 'chat',
      models: [],
      enabled: true,
      hasKey: false,
      authMode: 'key',
    };
    const savedAWithKey: ProviderView = { ...savedA, hasKey: true };

    let listCalls = 0;
    vi.mocked(api.listProviders).mockImplementation(() => {
      listCalls += 1;
      if (listCalls === 1) return Promise.resolve([]);
      if (listCalls === 2) return Promise.reject('尾部刷新临时失败');
      return Promise.resolve([savedAWithKey]);
    });
    vi.mocked(api.upsertProvider).mockImplementation(async (record) => (
      record.id === 'provider' ? [savedA] : [savedAWithKey, { ...record, hasKey: false }]
    ));

    const { notify } = renderPage();
    await waitFor(() => expect(api.listProviders).toHaveBeenCalledTimes(1));

    // 1. 首次空名单下带 Key 新增中文供应商甲 -> upsertProvider 与 setProviderKey 成功，尾部 listProviders reject
    fireEvent.click(screen.getByRole('button', { name: /添加供应商/ }));
    fireEvent.click(screen.getByRole('button', { name: /自定义 OpenAI 兼容/ }));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '中文供应商甲' } });
    fireEvent.change(screen.getByLabelText(/^接口地址/), { target: { value: 'https://a.example/v1' } });
    fireEvent.change(screen.getByPlaceholderText('sk-…'), { target: { value: 'sk-first-key' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('尾部刷新临时失败');
    expect(notify).not.toHaveBeenCalled();
    expect(api.setProviderKey).toHaveBeenCalledWith('provider', 'sk-first-key');
    // 已落盘的甲必须留在列表中（编辑面板标题也会显示同名），且页面暴露可重试提示
    expect(screen.getAllByText('中文供应商甲', { selector: 'strong' }).length).toBeGreaterThan(0);
    // 页面级重试提示仍在（编辑面板打开时位于被遮罩的底层页面）
    expect(screen.getByRole('button', { name: '重试', hidden: true })).toBeInTheDocument();

    // 2. 表单已转为编辑甲：原样再点保存只会重写 provider，不会被自动避让成 provider-2 另建一条
    await waitFor(() => expect(screen.queryByRole('button', { name: '展开或收起供应商 ID 高级设置' })).not.toBeInTheDocument());
    expect(screen.getByLabelText('名称')).toHaveValue('中文供应商甲');
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.upsertProvider).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.upsertProvider).mock.calls[1][0].id).toBe('provider');

    // 3. 重存成功即带回最新名单、清掉加载错误；关闭编辑后再新增中文供应商乙 -> 才发送 provider-2
    await waitFor(() => expect(screen.queryByRole('button', { name: '重试', hidden: true })).not.toBeInTheDocument());
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: /添加供应商/ }));
    fireEvent.click(screen.getByRole('button', { name: /自定义 OpenAI 兼容/ }));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '中文供应商乙' } });
    fireEvent.change(screen.getByLabelText(/^接口地址/), { target: { value: 'https://b.example/v1' } });
    await waitFor(() => expect(screen.getByRole('button', { name: '保存' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.upsertProvider).toHaveBeenCalledWith(expect.objectContaining({
      id: 'provider-2',
      name: '中文供应商乙',
    })));
    const submittedIds = vi.mocked(api.upsertProvider).mock.calls.map(([record]) => record.id);
    expect(submittedIds).toEqual(['provider', 'provider', 'provider-2']);
  });
});

describe('供应商草稿与迟到保存', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearProviderDraft('new:custom'); clearProviderDraft('edit:relay'); clearProviderDraft('edit:deepseek');
    vi.mocked(api.listProviders).mockResolvedValue([deepseek, relay]);
    vi.mocked(api.upsertProvider).mockImplementation(async (record) => [{ ...record, hasKey: false }]);
    vi.mocked(api.setProviderKey).mockResolvedValue(undefined);
  });
  async function openCustom() {
    fireEvent.click(await screen.findByRole('button', { name: /添加供应商/ }));
    fireEvent.click(screen.getByRole('button', { name: /自定义 OpenAI 兼容/ }));
  }
  it('Escape、返回预设、四页卸载往返保留非敏感草稿，key 不保留，放弃清空', async () => {
    const props = { onNotify: vi.fn(), onConfirm: vi.fn() };
    const view = render(<ProvidersPage {...props} />);
    await openCustom();
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '公司草稿' } });
    fireEvent.change(screen.getByLabelText(/^接口地址/), { target: { value: 'https://draft.example/v1' } });
    fireEvent.change(screen.getByLabelText(/^模型只有/), { target: { value: 'model-a\nmodel-b' } });
    fireEvent.change(screen.getByLabelText(/^上游协议/), { target: { value: 'responses' } });
    fireEvent.change(screen.getByPlaceholderText('sk-…'), { target: { value: 'secret' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    await openCustom();
    expect(screen.getByLabelText('名称')).toHaveValue('公司草稿'); expect(screen.getByPlaceholderText('sk-…')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: '返回' }));
    fireEvent.click(screen.getByRole('button', { name: /自定义 OpenAI 兼容/ }));
    expect(screen.getByLabelText(/^模型只有/)).toHaveValue('model-a\nmodel-b');
    for (const page of ['网关', 'Agent', '路由', '用量']) {
      view.rerender(<div>{page}</div>);
      view.rerender(<ProvidersPage {...props} />);
      await openCustom();
      expect(screen.getByLabelText('名称')).toHaveValue('公司草稿');
      expect(screen.getByLabelText(/^接口地址/)).toHaveValue('https://draft.example/v1');
      expect(screen.getByLabelText(/^上游协议/)).toHaveValue('responses');
      expect(screen.getByPlaceholderText('sk-…')).toHaveValue('');
    }
    fireEvent.click(screen.getByRole('button', { name: '放弃草稿' }));
    expect(readProviderDraft('new:custom')).toBeUndefined(); expect(screen.getByLabelText('名称')).toHaveValue('');
  });
  it('保存失败写在保存按钮旁并保留已填的 key；关掉重开只留下不敏感的内容', async () => {
    let fail!: (reason: string) => void;
    vi.mocked(api.upsertProvider).mockImplementation(() => new Promise((_, reject) => { fail = reject; }));
    const { notify } = renderPage();
    await openCustom();
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '失败草稿' } });
    fireEvent.change(screen.getByLabelText(/^接口地址/), { target: { value: 'https://fail.example/v1' } });
    fireEvent.change(screen.getByPlaceholderText('sk-…'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    // 正在保存的是自己，不是在等名单：不冒出那句话把按下的按钮往下推。
    expect(screen.getByRole('button', { name: '保存中…' })).toBeDisabled();
    expect(screen.queryByText(/正在读取现有供应商名单/)).not.toBeInTheDocument();
    await act(async () => { fail('暂时失败'); });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('暂时失败');
    expect(alert.closest('.tl-fold')?.nextElementSibling).toContainElement(screen.getByRole('button', { name: '保存' }));
    expect(notify).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText('sk-…')).toHaveValue('secret');
    expect(JSON.stringify(readProviderDraft('new:custom'))).not.toContain('secret');
    fireEvent.keyDown(document, { key: 'Escape' }); await openCustom();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByPlaceholderText('sk-…')).toHaveValue('');
    expect(screen.getByLabelText('名称')).toHaveValue('失败草稿');
    expect(screen.getByLabelText(/^接口地址/)).toHaveValue('https://fail.example/v1');
  });
  it('保存途中关掉抽屉，失败改用提示，不写进另一个对象的抽屉', async () => {
    let reject!: (reason: string) => void;
    vi.mocked(api.upsertProvider).mockImplementation(() => new Promise((_done, fail) => { reject = fail; }));
    const { notify } = renderPage();
    fireEvent.click(await screen.findByText('DeepSeek', { selector: 'strong' }));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(await screen.findByText('公司中转', { selector: 'strong' }));
    await act(async () => { reject('暂时失败'); });
    await waitFor(() => expect(notify).toHaveBeenCalledWith('error', '暂时失败'));
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('跨页在途保存锁住重开表单，迟到结果仅清对应草稿，不关闭另一对象', async () => {
    let resolve!: (providers: ProviderView[]) => void;
    vi.mocked(api.upsertProvider).mockImplementation(() => new Promise((done) => { resolve = done; }));
    const props = { onNotify: vi.fn(), onConfirm: vi.fn() };
    const view = render(<ProvidersPage {...props} />);
    fireEvent.click(await screen.findByText('DeepSeek', { selector: 'strong' }));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '已保存名称' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    view.rerender(<div>Agent 页</div>); view.rerender(<ProvidersPage {...props} />);
    fireEvent.click(await screen.findByText('DeepSeek', { selector: 'strong' }));
    expect(screen.getByRole('button', { name: '保存中…' })).toBeDisabled();
    fireEvent.submit(screen.getByLabelText('名称').closest('form')!);
    expect(api.upsertProvider).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(await screen.findByText('公司中转', { selector: 'strong' }));
    await act(async () => { resolve([deepseek, relay]); });
    await waitFor(() => expect(screen.getByRole('dialog', { name: '公司中转' })).toBeInTheDocument());
    expect(screen.getByLabelText('名称')).toHaveValue('公司中转');
    expect(readProviderDraft('edit:deepseek')).toBeUndefined();
    expect(props.onNotify).toHaveBeenCalledWith('success', '已保存名称 已保存');
  });
});
