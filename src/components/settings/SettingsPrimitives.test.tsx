import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Power } from 'lucide-react';
import {
  DisclosurePanel,
  SettingsRow,
  SettingsSubmitNote,
  SettingsToggleRow,
  useInlineDeleteConfirm,
  useSettingAutoSave,
} from './SettingsPrimitives';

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
    expect(trigger).toHaveAttribute('aria-controls', body.parentElement?.id);

    fireEvent.click(trigger);
    expect(trigger).not.toHaveAttribute('aria-controls');
  });
});

describe('SettingsToggleRow', () => {
  it('保存期间显示动作反馈并阻止重复切换', () => {
    const onChange = vi.fn();
    render(
      <SettingsToggleRow
        label="开机自动启动"
        hint="保存到当前设备"
        icon={Power}
        checked={false}
        disabled
        busy
        onChange={onChange}
      />,
    );

    const toggle = screen.getByRole('switch', { name: '开机自动启动，保存中' });
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('保存中…');

    fireEvent.click(toggle);
    expect(onChange).not.toHaveBeenCalled();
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
});

describe('自动保存的原位回应（评审 I11）', () => {
  function ToggleHarness({ save }: { save: (next: boolean) => Promise<boolean> }) {
    const [checked, setChecked] = useState(false);
    const [busy, setBusy] = useState(false);
    return (
      <SettingsToggleRow
        label="启动时最小化到托盘"
        icon={Power}
        checked={checked}
        busy={busy}
        disabled={busy}
        onChange={(next) => {
          setChecked(next);
          setBusy(true);
          void save(next).then((ok) => {
            if (!ok) setChecked(!next);
            setBusy(false);
          });
        }}
      />
    );
  }

  it('开关存上后在控件旁说「已保存」，过一会儿自己消失', async () => {
    vi.useFakeTimers();
    try {
      render(<ToggleHarness save={async () => true} />);
      fireEvent.click(screen.getByRole('switch', { name: '启动时最小化到托盘' }));
      expect(screen.getByRole('status')).toHaveTextContent('保存中…');
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByRole('status')).toHaveTextContent('已保存');
      expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
      act(() => { vi.advanceTimersByTime(2500); });
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('开关没存上：值退回去，原位说「没有保存」并能重试', async () => {
    const save = vi.fn<(next: boolean) => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<ToggleHarness save={save} />);
    fireEvent.click(screen.getByRole('switch', { name: '启动时最小化到托盘' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('没有保存');
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(screen.getByRole('button', { name: '重试保存：启动时最小化到托盘' }));
    expect(save).toHaveBeenLastCalledWith(true);
    expect(await screen.findByText('已保存')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  });

  it('点了开关却没有发起保存（例如确认框被取消）时不乱报结果', () => {
    vi.useFakeTimers();
    try {
      const view = render(<SettingsToggleRow label="按项目统计" icon={Power} checked={false} onChange={() => undefined} />);
      fireEvent.click(screen.getByRole('switch'));
      act(() => { vi.advanceTimersByTime(2000); });
      // 很久以后别的动作让这张卡忙了一下，也不该算到这次点击头上。
      view.rerender(<SettingsToggleRow label="按项目统计" icon={Power} checked={false} busy onChange={() => undefined} />);
      view.rerender(<SettingsToggleRow label="按项目统计" icon={Power} checked={false} onChange={() => undefined} />);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText('已保存')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  function SelectHarness({ onSettingChange }: { onSettingChange: (key: string, value: number) => unknown }) {
    const save = useSettingAutoSave<'scan_interval_secs'>(onSettingChange);
    return (
      <SettingsRow label="扫描本地日志" saveFeedback={save.feedbackFor('scan_interval_secs')}>
        <button type="button" onClick={() => save.change('scan_interval_secs', 300)}>选 5 分钟</button>
      </SettingsRow>
    );
  }

  it('下拉这类控件：保存返回 true 说「已保存」，返回 false 留下「重试」并用同一个值再存', async () => {
    const onSettingChange = vi.fn<(key: string, value: number) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    render(<SelectHarness onSettingChange={onSettingChange} />);
    fireEvent.click(screen.getByRole('button', { name: '选 5 分钟' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('没有保存');

    fireEvent.click(screen.getByRole('button', { name: '重试保存：扫描本地日志' }));
    expect(onSettingChange).toHaveBeenCalledTimes(2);
    expect(onSettingChange).toHaveBeenLastCalledWith('scan_interval_secs', 300);
    expect(await screen.findByRole('status')).toHaveTextContent('已保存');
  });

  it('保存入口抛错也算没存上；不报告结果的入口不显示回应', async () => {
    const view = render(<SelectHarness onSettingChange={() => Promise.reject(new Error('boom'))} />);
    fireEvent.click(screen.getByRole('button', { name: '选 5 分钟' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('没有保存');
    view.unmount();

    render(<SelectHarness onSettingChange={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: '选 5 分钟' }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('较晚的一次保存顶掉较早那次的结果', async () => {
    let failFirst: (ok: boolean) => void = () => undefined;
    const onSettingChange = vi.fn<(key: string, value: number) => Promise<boolean>>()
      .mockImplementationOnce(() => new Promise<boolean>((resolve) => { failFirst = resolve; }))
      .mockResolvedValueOnce(true);
    render(<SelectHarness onSettingChange={onSettingChange} />);
    fireEvent.click(screen.getByRole('button', { name: '选 5 分钟' }));
    fireEvent.click(screen.getByRole('button', { name: '选 5 分钟' }));
    expect(await screen.findByRole('status')).toHaveTextContent('已保存');
    await act(async () => { failFirst(false); await Promise.resolve(); });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('设置行的两种版式（评审 V7）', () => {
  it('默认行、整行宽的行与开关行各有自己的类名，开关行永远是紧凑行', () => {
    const view = render(
      <>
        <SettingsRow label="默认行"><span>值</span></SettingsRow>
        <SettingsRow label="宽行" wideControl><textarea aria-label="宽行" /></SettingsRow>
        <SettingsToggleRow label="开关行" icon={Power} checked={false} onChange={() => undefined} />
      </>,
    );
    const rows = [...view.container.querySelectorAll('.settings-row')];
    expect(rows[0].className).not.toMatch(/settings-row-(wide-control|compact)/);
    expect(rows[1]).toHaveClass('settings-row-wide-control');
    expect(rows[1]).not.toHaveClass('settings-row-compact');
    expect(rows[2]).toHaveClass('settings-row-compact');
    // 说明在前、控件在后：读屏与视觉顺序一致。
    for (const row of rows) {
      expect(row.firstElementChild).toHaveClass('settings-row-main');
      expect(row.lastElementChild).toHaveClass('settings-row-control');
    }
  });

  it('需要点按钮的一组，在按钮旁说明原因', () => {
    render(<SettingsSubmitNote>含密钥，所以需要点保存。</SettingsSubmitNote>);
    expect(screen.getByText('含密钥，所以需要点保存。')).toHaveClass('settings-submit-note');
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
