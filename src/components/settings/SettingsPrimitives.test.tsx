import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Power } from 'lucide-react';
import { stubWebAnimations } from '../../../tests/webAnimations';
import { DisclosurePanel, SettingsActionRow, SettingsEmptyRow, SettingsToggleRow, useInlineDeleteConfirm } from './SettingsPrimitives';

describe('DisclosurePanel', () => {
  it('只在展开时声明已挂载的控制目标', () => {
    render(
      <DisclosurePanel>
        <p>仅在展开后读取的权限边界。</p>
      </DisclosurePanel>,
    );

    const trigger = screen.getByRole('button', { name: '权限与数据边界' });
    expect(trigger).not.toHaveAttribute('aria-controls');

    fireEvent.click(trigger);
    const body = screen.getByText('仅在展开后读取的权限边界。');
    expect(trigger).toHaveAttribute('aria-controls', body.closest('[id]')?.id);

    fireEvent.click(trigger);
    expect(trigger).not.toHaveAttribute('aria-controls');
  });

  it('只在有人又打开一个来源时自己展开：第一次读到有几个开着、关掉一个都不动', () => {
    const panel = (enabled: number, ready = true) => <DisclosurePanel openSignal={enabled} ready={ready}><p>边界说明</p></DisclosurePanel>;
    const view = render(panel(0, false));
    const trigger = screen.getByRole('button', { name: '权限与数据边界' });
    view.rerender(panel(2));
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    view.rerender(panel(1));
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    view.rerender(panel(2));
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(trigger);
    view.rerender(panel(2));
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    view.rerender(panel(3));
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
  });

  it('里面有正在用的东西时读到就展开着；读到之前自己点开的不收回，最后一个关掉也不从手下收走', () => {
    const panel = (inUse: boolean, ready = true) => <DisclosurePanel defaultOpen={inUse} ready={ready}><p>套餐</p></DisclosurePanel>;
    const trigger = () => screen.getByRole('button', { name: '权限与数据边界' });
    const view = render(panel(false, false));
    view.rerender(panel(true));
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');
    view.rerender(panel(false));
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');
    view.unmount();

    const early = render(panel(false, false));
    fireEvent.click(trigger());
    early.rerender(panel(false));
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('SettingsToggleRow', () => {
  it('保存期间显示动作反馈并阻止重复切换', () => {
    const onChange = vi.fn();
    function Row() {
      const [busy, setBusy] = useState(false);
      return (
        <SettingsToggleRow
          label="开机自动启动"
          hint="保存到当前设备"
          icon={Power}
          checked={false}
          disabled={busy}
          busy={busy}
          onChange={(checked) => { onChange(checked); setBusy(true); }}
        />
      );
    }
    render(<Row />);
    const toggle = screen.getByRole('switch', { name: '开机自动启动' });
    fireEvent.click(toggle);

    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('保存中…');

    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('空闲时用可见标签命名、关联说明并如实报告开关状态', () => {
    const onChange = vi.fn();
    const row = (checked: boolean, hint?: string) => (
      <SettingsToggleRow label="开机自动启动" hint={hint} icon={Power} checked={checked} onChange={onChange} />
    );
    const view = render(row(false, '保存到当前设备'));
    const toggle = screen.getByRole('switch', { name: '开机自动启动' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(toggle).toHaveAccessibleDescription('保存到当前设备');
    expect(toggle).not.toHaveAttribute('aria-busy');
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true);

    view.rerender(row(true));
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(toggle).not.toHaveAttribute('aria-describedby');
  });

  it('开关后说明换了说法、行数变了，高度滑过去，下面的行不一下跳开', () => {
    const animations = stubWebAnimations();
    animations.install();
    // 每 10 个字占一行，一行 18 高。
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function place(this: Element) {
      const height = Math.ceil((this.textContent ?? '').length / 10) * 18;
      return { left: 0, right: 100, top: 0, bottom: height, width: 100, height } as DOMRect;
    });
    const row = (checked: boolean, hint: string) => <SettingsToggleRow label="会话列表" hint={hint} icon={Power} checked={checked} onChange={vi.fn()} />;
    try {
      const view = render(row(false, '已关闭，不会上传会话的任何信息'));
      view.rerender(row(true, '已关闭，不会上传会话的任何信息'));
      expect(animations.all()).toHaveLength(0);
      view.rerender(row(true, '每台设备各传一份'));
      expect(animations.live().map(({ target, frames }) => [target.textContent, frames.map((frame) => frame.height)])).toEqual([['每台设备各传一份', ['36px', '18px']]]);
    } finally {
      animations.restore();
      vi.restoreAllMocks();
    }
  });
});

function InlineDeleteHarness({
  initialIds,
  disabledNeighbors = [],
  onDelete,
}: {
  initialIds: string[];
  disabledNeighbors?: string[];
  onDelete: (id: string, removeFromList: () => void) => Promise<boolean>;
}) {
  const [ids, setIds] = useState(initialIds);
  const fallbackRef = useRef<HTMLButtonElement | null>(null);
  const confirm = useInlineDeleteConfirm(ids, fallbackRef);

  return (
    <div>
      <button type="button">外部操作</button>
      {ids.map((id) => (
        <div key={id} className="budget-rule">
          <button
            ref={confirm.bindRowFocus(id)}
            type="button"
            disabled={disabledNeighbors.includes(id)}
          >
            {`行动作 ${id}`}
          </button>
          {confirm.confirmId === id ? (
            <span {...confirm.confirmGroupProps(id)}>
              <button
                type="button"
                onClick={() => void confirm.confirm(id, () => onDelete(id, () => setIds((prev) => prev.filter((item) => item !== id))))}
              >
                {`确认删除 ${id}`}
              </button>
              <button ref={confirm.cancelRef} type="button" onClick={() => confirm.cancel(id)}>
                取消
              </button>
            </span>
          ) : (
            <button ref={confirm.bindTrigger(id)} type="button" onClick={() => confirm.request(id)}>
              {`删除 ${id}`}
            </button>
          )}
        </div>
      ))}
      <button ref={fallbackRef} type="button">稳定兜底控件</button>
    </div>
  );
}

describe('SettingsEmptyRow', () => {
  it('读到之前只占位置、不说「没有」；读到有内容就让出来', () => {
    const row = (loaded: boolean, empty: boolean) => <SettingsEmptyRow loaded={loaded} empty={empty} label="还没有预算" />;
    const view = render(row(false, true));
    expect(screen.getByText('还没有预算').closest('[aria-hidden="true"]')).toHaveClass('invisible');

    view.rerender(row(true, true));
    expect(screen.getByText('还没有预算').closest('[aria-hidden="true"]')).toBeNull();
    view.unmount();

    const listed = render(row(false, true));
    listed.rerender(row(true, false));
    expect(screen.queryByText('还没有预算')).not.toBeInTheDocument();
  });
});

describe('SettingsActionRow', () => {
  const animations = stubWebAnimations();
  afterEach(() => {
    animations.restore();
    vi.restoreAllMocks();
  });

  it('多出一个按钮时原来的滑到新位置、新的淡入；只换说法不动', () => {
    animations.install();
    // 靠右排：越靠前的离右边越远。
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function place(this: Element) {
      const after = this.parentElement!.childElementCount - Array.from(this.parentElement!.children).indexOf(this);
      return { left: 500 - after * 100, right: 600 - after * 100, top: 0, bottom: 40, width: 100, height: 40 } as DOMRect;
    });
    const row = (editing: boolean) => (
      <SettingsActionRow>
        <button type="button">{editing ? '保存修改' : '添加'}</button>
        {editing && <button type="button">取消编辑</button>}
      </SettingsActionRow>
    );
    const view = render(row(false));
    view.rerender(row(true));
    const starts = animations.live().map(({ target, frames }) => [target.textContent, frames[0].transform ?? `opacity ${frames[0].opacity}`]);
    expect(starts).toEqual([['保存修改', 'translate(100px, 0px)'], ['取消编辑', 'opacity 0']]);

    const played = animations.all().length;
    view.rerender(row(true));
    expect(animations.all()).toHaveLength(played);
  });
});

describe('SettingsActionRow 的结果', () => {
  const scrolled = vi.fn();
  afterEach(() => {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    scrolled.mockReset();
  });

  it('写在按钮下面；按出来的滚进窗口，打开页面时读到的不滚', () => {
    Element.prototype.scrollIntoView = scrolled;
    const row = (error: string, note = '') => <SettingsActionRow error={error} errorId="why" note={note}><button type="button">检查</button></SettingsActionRow>;
    const view = render(row('', '上次检查没有问题'));
    const button = screen.getByRole('button', { name: '检查' });
    expect(button.compareDocumentPosition(screen.getByRole('status')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(scrolled).not.toHaveBeenCalled();

    fireEvent.click(button);
    expect(scrolled).not.toHaveBeenCalled();
    view.rerender(row('没有权限'));
    expect(screen.getByRole('alert')).toHaveAttribute('id', 'why');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    // 滚到的是结果自己，不是按钮那一行：话有几行长都露得全。
    expect(scrolled).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', behavior: 'smooth' });
    expect(scrolled.mock.contexts[0]).toContainElement(screen.getByRole('alert'));

    view.rerender(row(''));
    view.rerender(row('没有网络'));
    expect(scrolled).toHaveBeenCalledOnce();

    fireEvent.click(button);
    view.rerender(row(''));
    view.rerender(row('没有网络'));
    expect(scrolled).toHaveBeenCalledTimes(2);

    // 按完已经滚去看别处的，不拉回来。
    fireEvent.click(button);
    view.rerender(row(''));
    button.parentElement!.getBoundingClientRect = () => ({ top: -300, bottom: -250 }) as DOMRect;
    view.rerender(row('磁盘已满'));
    expect(scrolled).toHaveBeenCalledTimes(2);
  });
});

describe('useInlineDeleteConfirm', () => {
  it('异步删除挂起期间用户把焦点移到外部控件时，完成后不抢焦点', async () => {
    let resolveDelete!: (ok: boolean) => void;
    let removeItem!: () => void;
    render(
      <InlineDeleteHarness
        initialIds={['a', 'b']}
        onDelete={(_id, remove) => {
          removeItem = remove;
          return new Promise<boolean>((resolve) => {
            resolveDelete = resolve;
          });
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '删除 a' }));
    fireEvent.click(screen.getByRole('button', { name: '确认删除 a' }));

    // 异步删除尚未返回期间，用户把焦点移至外部按钮
    const external = screen.getByRole('button', { name: '外部操作' });
    act(() => {
      external.focus();
    });
    expect(document.activeElement).toBe(external);

    await act(async () => {
      removeItem();
      resolveDelete(true);
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: '删除 a' })).toBeNull());
    expect(document.activeElement).toBe(external);
  });

  it('相邻行目标按钮不可聚焦（disabled）时自动降级到稳定兜底控件而非 BODY', async () => {
    render(
      <InlineDeleteHarness
        initialIds={['a', 'b']}
        disabledNeighbors={['b']}
        onDelete={async (_id, remove) => {
          remove();
          return true;
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '删除 a' }));
    const confirmBtn = screen.getByRole('button', { name: '确认删除 a' });
    act(() => {
      confirmBtn.focus();
    });
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(screen.queryByRole('button', { name: '删除 a' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '稳定兜底控件' })));
  });
});
