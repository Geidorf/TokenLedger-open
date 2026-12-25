import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BusyState } from '../../types';
import { CloudAccountSection, secureStorageAuthorizationHint } from './CloudAccountSection';

function busyState(auth = false): BusyState {
  return {
    scan: false,
    sync: false,
    wallpaper: false,
    auth,
    config: false,
    settings: false,
    prices: false,
    db: false,
  };
}

function sectionProps() {
  return {
    cloudConfig: { supabase_url: '', supabase_key: '' },
    cloudStatus: { configured: false, authenticated: false, email: '', userId: '' },
    authForm: { email: 'user@example.com', password: 'secret' },
    busy: busyState(),
    onConfigChange: vi.fn(),
    onAuthFormChange: vi.fn(),
    onClearPassword: vi.fn(),
    onSaveConfig: vi.fn(),
    onSync: vi.fn(),
    onSignIn: vi.fn(),
    onSignUp: vi.fn(),
    onSignOut: vi.fn(),
    configError: '',
    authError: '',
    setup: {
      configured: false,
      authenticated: false,
      capabilityVerified: false,
      firstSyncCompleted: false,
      validating: false,
      lastError: '',
    },
    onValidateCapability: vi.fn(),
  };
}

describe('CloudAccountSection', () => {
  it('按平台给出不会误导用户的安全存储授权说明', () => {
    expect(secureStorageAuthorizationHint('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)'))
      .toContain('登录钥匙串密码');
    expect(secureStorageAuthorizationHint('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)'))
      .toContain('从同一安装包重新打开');
    expect(secureStorageAuthorizationHint('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'))
      .toContain('本机系统密码');
    expect(secureStorageAuthorizationHint('Mozilla/5.0 (X11; Linux x86_64)'))
      .toContain('按系统提示完成授权');
  });

  it('只让实际触发的账户动作显示进行中反馈', () => {
    const onSignIn = vi.fn();
    const props = { ...sectionProps(), onSignIn };
    const view = render(<CloudAccountSection {...props} />);

    fireEvent.click(screen.getByRole('button', { name: '登录' }));
    expect(onSignIn).toHaveBeenCalledOnce();

    view.rerender(<CloudAccountSection {...props} busy={busyState(true)} />);

    const signIn = screen.getByRole('button', { name: '正在登录云端账户' });
    expect(signIn).toBeDisabled();
    expect(signIn).toHaveAttribute('aria-busy', 'true');
    expect(signIn).toHaveAttribute('title', '正在登录云端账户');
    expect(signIn).toHaveTextContent('登录中…');
    expect(signIn.querySelector('.animate-spin')).toBeTruthy();

    const signUp = screen.getByRole('button', { name: '注册' });
    expect(signUp).toBeDisabled();
    expect(signUp).not.toHaveAttribute('aria-busy');
    expect(signUp).toHaveTextContent('注册');

    // 未登录态不渲染无效的「退出云端账户」按钮
    expect(screen.queryByRole('button', { name: '退出云端账户' })).not.toBeInTheDocument();

    view.rerender(<CloudAccountSection {...props} busy={busyState()} />);
    expect(screen.getByRole('button', { name: '登录' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '登录' })).not.toHaveAttribute('aria-busy');
    view.rerender(<CloudAccountSection {...props} busy={{ ...busyState(), config: true }} />);
    const duringConfigSave = screen.getByRole('button', { name: '登录' });
    expect(duringConfigSave).toBeDisabled();
    expect(screen.getByRole('button', { name: '注册' })).toBeDisabled();
    fireEvent.click(duringConfigSave);
    expect(onSignIn).toHaveBeenCalledOnce();
    view.rerender(<CloudAccountSection {...props} busy={busyState()} />);
    expect(screen.getByRole('button', { name: '登录' })).toBeEnabled();
    view.unmount();
  });

  it('填完密码按回车就登录；没登录上时原因写在按钮下面，两个输入框都指向它', () => {
    const onSignIn = vi.fn();
    const props = { ...sectionProps(), onSignIn };
    const view = render(<CloudAccountSection {...props} />);
    fireEvent.submit(screen.getByLabelText('密码').closest('form')!);
    expect(onSignIn).toHaveBeenCalledOnce();

    view.rerender(<CloudAccountSection {...props} authError="密码不对" />);
    const reason = screen.getByText('密码不对');
    expect(screen.getByRole('button', { name: '登录' }).compareDocumentPosition(reason) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByLabelText('密码')).toHaveAccessibleDescription('密码不对');
    expect(screen.getByLabelText('邮箱')).toHaveAccessibleDescription('密码不对');
  });

  it('还没查过登录状态时，配置状态按本机保存的配置显示，与左侧目录一致', () => {
    const signedOut = {
      cloudConfig: { supabase_url: 'https://project.supabase.co', supabase_key: 'publishable-key' },
      cloudStatus: { configured: false, authenticated: false, email: '', userId: '' },
      authForm: { email: 'user@example.com', password: 'secret' },
      busy: busyState(),
      onConfigChange: vi.fn(),
      onAuthFormChange: vi.fn(),
      onClearPassword: vi.fn(),
      onSaveConfig: vi.fn(),
      onSync: vi.fn(),
      onSignIn: vi.fn(),
      onSignUp: vi.fn(),
      onSignOut: vi.fn(),
      configError: '',
      authError: '',
      setup: { configured: true, authenticated: false, capabilityVerified: false, firstSyncCompleted: false, validating: false, lastError: '' },
      onValidateCapability: vi.fn(),
    };
    render(<CloudAccountSection {...signedOut} />);
    expect(screen.getByText('配置状态').closest('.settings-row')).toHaveTextContent('已配置');
  });

  it('注册、退出与保存配置各自显示进行中，不连带别的动作', () => {
    const signedOut = {
      cloudConfig: { supabase_url: 'https://project.supabase.co', supabase_key: 'publishable-key' },
      cloudStatus: { configured: true, authenticated: false, email: '', userId: '' },
      authForm: { email: 'user@example.com', password: 'secret' },
      busy: busyState(),
      onConfigChange: vi.fn(),
      onAuthFormChange: vi.fn(),
      onClearPassword: vi.fn(),
      onSaveConfig: vi.fn(),
      onSync: vi.fn(),
      onSignIn: vi.fn(),
      onSignUp: vi.fn(),
      onSignOut: vi.fn(),
      configError: '',
      authError: '',
      setup: { configured: true, authenticated: false, capabilityVerified: false, firstSyncCompleted: false, validating: false, lastError: '' },
      onValidateCapability: vi.fn(),
    };
    const expectBusy = (name: string, text: string) => {
      const button = screen.getByRole('button', { name });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('aria-busy', 'true');
      expect(button).toHaveAttribute('title', name);
      expect(button).toHaveTextContent(text);
      expect(button.querySelector('.animate-spin')).toBeTruthy();
      expect(button.closest('.settings-action-row')).toHaveAttribute('aria-busy', 'true');
    };

    const view = render(<CloudAccountSection {...signedOut} />);
    fireEvent.click(screen.getByRole('button', { name: '注册' }));
    view.rerender(<CloudAccountSection {...signedOut} busy={busyState(true)} />);
    expectBusy('正在注册云端账户', '注册中…');
    expect(screen.getByRole('button', { name: '登录' })).not.toHaveAttribute('aria-busy');

    view.rerender(<CloudAccountSection {...signedOut} busy={{ ...busyState(), config: true }} />);
    expectBusy('正在保存连接配置', '保存中…');

    const signedIn = {
      ...signedOut,
      cloudStatus: { configured: true, authenticated: true, email: 'user@example.com', userId: 'u1' },
      setup: { ...signedOut.setup, authenticated: true },
    };
    view.rerender(<CloudAccountSection {...signedIn} />);
    fireEvent.click(screen.getByRole('button', { name: '退出云端账户' }));
    view.rerender(<CloudAccountSection {...signedIn} busy={busyState(true)} />);
    expectBusy('正在退出云端账户', '退出中…');
  });

  it('云端同步期间锁定 Stats v2 验证入口', () => {
    const onValidateCapability = vi.fn();
    const mounted = render(
      <CloudAccountSection
        cloudConfig={{ supabase_url: 'https://project.supabase.co', supabase_key: 'publishable-key' }}
        cloudStatus={{ configured: true, authenticated: true, email: 'user@example.com', userId: 'user-1' }}
        authForm={{ email: 'user@example.com', password: '' }}
        busy={busyState(false)}
        onConfigChange={vi.fn()}
        onAuthFormChange={vi.fn()}
        onClearPassword={vi.fn()}
        onSaveConfig={vi.fn()}
        onSync={vi.fn()}
        onSignIn={vi.fn()}
        onSignUp={vi.fn()}
        onSignOut={vi.fn()}
        configError=""
        authError=""
        setup={{
          configured: true,
          authenticated: true,
          capabilityVerified: true,
          firstSyncCompleted: true,
          validating: false,
          lastError: '',
        }}
        onValidateCapability={onValidateCapability}
      />,
    );

    const ready = screen.getByRole('button', { name: '重新验证 Stats v2' });
    expect(ready).toBeEnabled();

    // Re-render through the public props to model a sync beginning after the view is mounted.
    mounted.rerender(
      <CloudAccountSection
        cloudConfig={{ supabase_url: 'https://project.supabase.co', supabase_key: 'publishable-key' }}
        cloudStatus={{ configured: true, authenticated: true, email: 'user@example.com', userId: 'user-1' }}
        authForm={{ email: 'user@example.com', password: '' }}
        busy={{ ...busyState(false), sync: true }}
        onConfigChange={vi.fn()}
        onAuthFormChange={vi.fn()}
        onClearPassword={vi.fn()}
        onSaveConfig={vi.fn()}
        onSync={vi.fn()}
        onSignIn={vi.fn()}
        onSignUp={vi.fn()}
        onSignOut={vi.fn()}
        configError=""
        authError=""
        setup={{
          configured: true,
          authenticated: true,
          capabilityVerified: true,
          firstSyncCompleted: true,
          validating: false,
          lastError: '',
        }}
        onValidateCapability={onValidateCapability}
      />,
    );

    const locked = screen.getByRole('button', { name: '重新验证 Stats v2' });
    expect(locked).toBeDisabled();
    fireEvent.click(locked);
    expect(onValidateCapability).not.toHaveBeenCalled();
    mounted.unmount();
  });

  it('已配置但还没读到状态时自动读一次，读到之前不展示后续动作', () => {
    const onCheckStatus = vi.fn();
    render(
      <CloudAccountSection
        cloudConfig={{ supabase_url: 'https://project.supabase.co', supabase_key: 'publishable-key' }}
        cloudStatus={{ configured: true, authenticated: false, email: '', userId: '' }}
        statusKnown={false}
        statusChecking={false}
        statusError=""
        onCheckStatus={onCheckStatus}
        authForm={{ email: '', password: '' }}
        busy={busyState(false)}
        onConfigChange={vi.fn()}
        onAuthFormChange={vi.fn()}
        onClearPassword={vi.fn()}
        onSaveConfig={vi.fn()}
        onSync={vi.fn()}
        onSignIn={vi.fn()}
        onSignUp={vi.fn()}
        onSignOut={vi.fn()}
        configError=""
        authError=""
        setup={{
          configured: true,
          authenticated: false,
          capabilityVerified: false,
          firstSyncCompleted: false,
          validating: false,
          lastError: '',
        }}
        onValidateCapability={vi.fn()}
      />,
    );

    // 已配置的人进到这一页就自动读一次（评审 I7），不用先点按钮。
    // 自动读取是静默的：失败只在分区内原位显示，不弹全局提示。
    expect(onCheckStatus).toHaveBeenCalledExactlyOnceWith({ silent: true });
    expect(screen.getByRole('button', { name: '检查云端账户状态' })).toBeEnabled();
    expect(screen.getByText('若系统弹出安全存储授权，请按系统提示完成授权；输入的是本机系统密码，不是云端账户密码。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '验证 Stats v2' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '检查云端账户状态' }));
    expect(onCheckStatus).toHaveBeenCalledTimes(2);
    // 用户亲手点的检查不带 silent。
    expect(onCheckStatus).toHaveBeenLastCalledWith();
  });

  it('安全存储读取失败时提供明确重试入口', () => {
    render(
      <CloudAccountSection
        cloudConfig={{ supabase_url: 'https://project.supabase.co', supabase_key: 'publishable-key' }}
        cloudStatus={{ configured: true, authenticated: false, email: '', userId: '' }}
        statusKnown={false}
        statusChecking={false}
        statusError="系统安全存储暂时无法访问。当前授权周期内不会重复读取本机钥匙串；请确认登录钥匙串已解锁后，主动重试。"
        onCheckStatus={vi.fn()}
        authForm={{ email: '', password: '' }}
        busy={busyState(false)}
        onConfigChange={vi.fn()}
        onAuthFormChange={vi.fn()}
        onClearPassword={vi.fn()}
        onSaveConfig={vi.fn()}
        onSync={vi.fn()}
        onSignIn={vi.fn()}
        onSignUp={vi.fn()}
        onSignOut={vi.fn()}
        configError=""
        authError=""
        setup={{
          configured: true,
          authenticated: false,
          capabilityVerified: false,
          firstSyncCompleted: false,
          validating: false,
          lastError: '',
        }}
        onValidateCapability={vi.fn()}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('系统安全存储暂时无法访问');
    const retryButton = screen.getByRole('button', { name: '重试检查云端账户状态' });
    expect(retryButton).toBeEnabled();
    expect(retryButton).toHaveAttribute('aria-describedby', 'cloud-status-gate-error');
    expect(screen.getByText(/当前授权周期内不会重复读取本机钥匙串/)).toHaveAttribute('id', 'cloud-status-gate-error');
  });

  it('按登录态条件渲染有效动作，消除无效的常驻禁用按钮', () => {
    const baseProps = {
      cloudConfig: { supabase_url: 'https://project.supabase.co', supabase_key: 'publishable-key' },
      cloudStatus: { configured: true, authenticated: false, email: '', userId: '' },
      authForm: { email: 'user@example.com', password: '' },
      busy: busyState(false),
      onConfigChange: vi.fn(),
      onAuthFormChange: vi.fn(),
      onClearPassword: vi.fn(),
      onSaveConfig: vi.fn(),
      onSync: vi.fn(),
      onSignIn: vi.fn(),
      onSignUp: vi.fn(),
      onSignOut: vi.fn(),
      configError: '',
      authError: '',
      setup: {
        configured: true,
        authenticated: false,
        capabilityVerified: false,
        firstSyncCompleted: false,
        validating: false,
        lastError: '',
      },
      onValidateCapability: vi.fn(),
    };
    const view = render(<CloudAccountSection {...baseProps} />);

    // 未登录态：只显示登录/注册/保存连接配置与登录云端账户，不出现禁用的退出、验证与同步按钮
    expect(screen.getByRole('button', { name: '登录云端账户' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存连接配置' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '登录' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '注册' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: '退出云端账户' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '验证 Stats v2' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '立即同步云端数据' })).not.toBeInTheDocument();

    // 已登录态：隐藏登录/注册/保存连接配置，只展示当前可用的退出、验证与同步动作
    view.rerender(
      <CloudAccountSection
        {...baseProps}
        cloudStatus={{ configured: true, authenticated: true, email: 'user@example.com', userId: 'u1' }}
        setup={{ ...baseProps.setup, authenticated: true, capabilityVerified: true, firstSyncCompleted: true }}
      />,
    );
    expect(screen.queryByRole('button', { name: '登录' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '注册' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '保存连接配置' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '退出云端账户' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '立即同步云端数据' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '重新验证 Stats v2' })).toBeEnabled();
  });

  it.each([[true, 'auto'], [false, 'smooth']] as const)('减弱动态效果为 %s 时，跳到登录框的滚动方式是 %s', (reduced, behavior) => {
    const scrollIntoView = vi.fn();
    vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const base = sectionProps();
      render(
        <CloudAccountSection
          {...base}
          cloudConfig={{ supabase_url: 'https://project.supabase.co', supabase_key: 'publishable-key' }}
          setup={{ ...base.setup, configured: true }}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: '登录云端账户' }));
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior, block: 'center' });
    } finally {
      Element.prototype.scrollIntoView = original;
      vi.unstubAllGlobals();
    }
  });
  describe('未配置时的引导与自动读取状态（评审 I7）', () => {
    const configured = { supabase_url: 'https://project.supabase.co', supabase_key: 'publishable-key' };

    it('没配置云端：给三步引导和「填写连接配置」，不读钥匙串，也不出现「检查账户状态」', () => {
      const onCheckStatus = vi.fn();
      render(<CloudAccountSection {...sectionProps()} statusKnown={false} onCheckStatus={onCheckStatus} />);

      const steps = within(screen.getByRole('list', { name: '连接云端的三个步骤' })).getAllByRole('listitem');
      expect(steps.map((step) => step.querySelector('strong')?.textContent)).toEqual([
        '1. 准备云端', '2. 保存连接配置', '3. 登录并完成首次同步',
      ]);
      expect(screen.getByText(/云端同步是可选的/)).toBeInTheDocument();
      expect(onCheckStatus).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: '检查云端账户状态' })).not.toBeInTheDocument();
      expect(screen.queryByText('云端状态尚未检查')).not.toBeInTheDocument();

      const original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = vi.fn();
      try {
        fireEvent.click(screen.getByRole('button', { name: '填写连接配置' }));
        expect(screen.getByRole('textbox', { name: 'Supabase URL' })).toHaveFocus();
      } finally {
        Element.prototype.scrollIntoView = original;
      }
    });

    it('引导里指向不需要云端的办法：打开「备份与同步」', () => {
      render(<CloudAccountSection {...sectionProps()} />);
      fireEvent.click(screen.getByRole('button', { name: '打开备份与同步' }));
      expect(window.location.hash).toBe('#settings-backup');
      window.history.replaceState(null, '', '#');
    });

    it('从空白填到一半不撤走引导、不读钥匙串；保存成功后换成连接进度', () => {
      const onCheckStatus = vi.fn();
      const base = { ...sectionProps(), statusKnown: false, onCheckStatus };
      const view = render(<CloudAccountSection {...base} />);
      fireEvent.change(screen.getByRole('textbox', { name: 'Supabase URL' }), { target: { value: 'https://project.supabase.co' } });
      // 父组件把草稿写回来：URL 与密钥都有了，但 configured 只认已保存的配置，仍是 false。
      view.rerender(<CloudAccountSection {...base} cloudConfig={configured} />);
      expect(screen.getByRole('list', { name: '连接云端的三个步骤' })).toBeInTheDocument();
      expect(onCheckStatus).not.toHaveBeenCalled();

      // 点保存：忙碌 → 配置存上（configured 变 true），保存流程自己在读状态 → 读到。
      const saved = { ...base.setup, configured: true };
      view.rerender(<CloudAccountSection {...base} cloudConfig={configured} busy={{ ...busyState(), config: true }} />);
      view.rerender(<CloudAccountSection {...base} cloudConfig={configured} setup={saved} busy={{ ...busyState(), config: true }} statusChecking />);
      view.rerender(<CloudAccountSection {...base} cloudConfig={configured} setup={saved} statusKnown />);
      expect(screen.queryByRole('list', { name: '连接云端的三个步骤' })).not.toBeInTheDocument();
      expect(screen.getByRole('list', { name: '云端连接四步进度' })).toBeInTheDocument();
      // 这一趟的读取由保存流程发起，分区没有再读一次。
      expect(onCheckStatus).not.toHaveBeenCalled();
    });

    it('保存配置失败时引导留在原处', () => {
      const base = sectionProps();
      const view = render(<CloudAccountSection {...base} />);
      fireEvent.change(screen.getByRole('textbox', { name: 'Supabase URL' }), { target: { value: 'https://project.supabase.co' } });
      view.rerender(<CloudAccountSection {...base} cloudConfig={configured} busy={{ ...busyState(), config: true }} />);
      view.rerender(<CloudAccountSection {...base} cloudConfig={configured} configError="连接失败" />);
      expect(screen.getByRole('list', { name: '连接云端的三个步骤' })).toBeInTheDocument();
    });

    it('读取失败后不自己重试；状态已知时不再读，只留「重新检查」', () => {
      const onCheckStatus = vi.fn();
      const base = { ...sectionProps(), cloudConfig: configured, onCheckStatus };
      const setup = { ...base.setup, configured: true };
      const failed = render(<CloudAccountSection {...base} setup={setup} statusKnown={false} statusError="钥匙串读不到" />);
      expect(onCheckStatus).not.toHaveBeenCalled();
      failed.unmount();

      render(<CloudAccountSection {...base} setup={setup} statusKnown />);
      expect(onCheckStatus).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
      expect(onCheckStatus).toHaveBeenCalledOnce();
    });

    it('自动读取进行中时如实显示，不让人再点一次', () => {
      const base = { ...sectionProps(), cloudConfig: configured, onCheckStatus: vi.fn() };
      render(<CloudAccountSection {...base} setup={{ ...base.setup, configured: true }} statusKnown={false} statusChecking />);
      expect(screen.getByText('正在读取云端状态')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '正在检查云端账户状态' })).toBeDisabled();
      expect(base.onCheckStatus).not.toHaveBeenCalled();
    });

    it('连接配置的保存按钮旁说明为什么要手动保存', () => {
      render(<CloudAccountSection {...sectionProps()} />);
      expect(screen.getByText('含密钥，保存时会校验并读取登录状态，所以需要点保存。')).toBeInTheDocument();
    });
  });
});
