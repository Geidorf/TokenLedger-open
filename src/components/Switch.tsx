import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';

type SwitchProps = Omit<
  ComponentProps<'button'>,
  'type' | 'role' | 'className' | 'children' | 'onClick' | 'onChange' | 'aria-checked' | 'aria-busy' | 'ref'
> & {
  checked: boolean;
  /** 设置还没读到时为假，不写就看是不是锁着；读到的值直接就位，不像刚被人拨过那样滑过去。 */
  ready?: boolean;
  /** 改动正在保存：锁住，但先停在刚拨到的位置；没存上再退回去。 */
  saving?: boolean;
  /** 保存拖久了才出现的一句话，写在开关下方，不挤动旁边的内容；外层要有定位。 */
  savingNote?: string;
  onChange: (checked: boolean) => void;
};

/** 全应用唯一的开关。 */
export function Switch({ checked, saving = false, savingNote, disabled, ready = !disabled, onChange, ...button }: SwitchProps) {
  // 一页开关常共用一个「正在保存」：都锁住，但只有刚拨的这一个需要给出反应。
  const [asked, setAsked] = useState<boolean | null>(null);
  useEffect(() => { if (asked !== null && !saving) setAsked(null); }, [asked, saving]);
  const waiting = saving && asked !== null;

  const control = useRef<HTMLButtonElement>(null);
  const [placed, setPlaced] = useState(ready);
  useLayoutEffect(() => {
    if (placed || !ready) return;
    // 先让读到的位置落定，再放开过渡。
    void control.current?.offsetWidth;
    setPlaced(true);
  }, [placed, ready]);

  return (
    <>
      <button
        {...button}
        ref={control}
        data-unplaced={!placed || undefined}
        type="button"
        role="switch"
        className="sf-switch"
        aria-checked={waiting ? asked : checked}
        aria-busy={waiting || undefined}
        disabled={disabled || saving}
        onClick={() => {
          setAsked(!checked);
          onChange(!checked);
        }}
      />
      {waiting && savingNote && <span className="settings-toggle-feedback tl-late" role="status">{savingNote}</span>}
    </>
  );
}
