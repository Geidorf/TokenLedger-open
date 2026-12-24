import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Switch } from './Switch';

/** 两个开关共用一个「正在保存」，与设置页一致；保存由用例决定何时结束、存没存上。 */
let finishSave: (stored: boolean) => void;
let startSave: () => void;

function Page({ confirmFirst = false }: { confirmFirst?: boolean }) {
  const [values, setValues] = useState({ quota: false, alert: true });
  const [saving, setSaving] = useState(false);
  startSave = () => setSaving(true);
  const change = (key: keyof typeof values) => (checked: boolean) => {
    if (confirmFirst) return;
    setSaving(true);
    finishSave = (stored) => {
      if (stored) setValues((current) => ({ ...current, [key]: checked }));
      setSaving(false);
    };
  };
  return (
    <>
      <Switch aria-label="读取额度" checked={values.quota} saving={saving} savingNote="保存中…" onChange={change('quota')} />
      <Switch aria-label="额度提醒" checked={values.alert} saving={saving} savingNote="保存中…" onChange={change('alert')} />
    </>
  );
}

const quota = () => screen.getByRole('switch', { name: '读取额度' });
const alert = () => screen.getByRole('switch', { name: '额度提醒' });

describe('Switch', () => {
  it('一拨就停到新位置并锁住；同页其余开关一起锁住，但不说自己在保存', () => {
    render(<Page />);
    fireEvent.click(quota());

    expect(quota()).toHaveAttribute('aria-checked', 'true');
    expect(quota()).toBeDisabled();
    expect(quota()).toHaveAttribute('aria-busy', 'true');
    expect(alert()).toBeDisabled();
    expect(alert()).toHaveAttribute('aria-checked', 'true');
    expect(alert()).not.toHaveAttribute('aria-busy');
    expect(screen.getByRole('status')).toHaveTextContent('保存中…');

    act(() => finishSave(true));
    expect(quota()).toHaveAttribute('aria-checked', 'true');
    expect(quota()).toBeEnabled();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('没存上就退回原位', () => {
    render(<Page />);
    fireEvent.click(alert());
    expect(alert()).toHaveAttribute('aria-checked', 'false');
    act(() => finishSave(false));
    expect(alert()).toHaveAttribute('aria-checked', 'true');
  });

  it('按下后先弹确认、没有开始保存时位置不动，之后别处的保存也不算到它头上', () => {
    render(<Page confirmFirst />);
    fireEvent.click(quota());
    expect(quota()).toHaveAttribute('aria-checked', 'false');
    act(() => startSave());
    expect(quota()).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByRole('status')).toBeNull();
  });
});
