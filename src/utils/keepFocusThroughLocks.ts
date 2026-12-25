/**
 * 按钮或开关一按下就因「正在保存」被锁住（disabled）时，浏览器会把键盘焦点丢回页面开头，
 * 解锁后也不还：想用空格把刚拨的开关拨回去，得重新一路 Tab 过来。这里记住被锁住的那个控件，
 * 解锁时把焦点还给它；期间人已经点了别处或移走焦点，就不再打扰。整个应用装一次。
 */
export function keepFocusThroughLocks(doc: Document = document): () => void {
  let focused: HTMLElement | null = null;
  let locked: HTMLElement | null = null;

  const onFocusIn = (event: FocusEvent) => {
    focused = event.target instanceof HTMLElement ? event.target : null;
    locked = null;
  };
  // 被锁住时的失焦不是人移走的，其余的失焦都是。
  const onFocusOut = () => {
    if (focused && !focused.matches(':disabled')) focused = null;
  };
  const onPointerDown = () => {
    locked = null;
  };
  const observer = new MutationObserver(() => {
    if (locked && !locked.matches(':disabled')) {
      const control = locked;
      locked = null;
      const active = doc.activeElement;
      if (control.isConnected && (!active || active === doc.body)) control.focus({ preventScroll: true });
    } else if (focused?.matches(':disabled')) {
      locked = focused;
      focused = null;
    }
  });

  doc.addEventListener('focusin', onFocusIn);
  doc.addEventListener('focusout', onFocusOut);
  doc.addEventListener('pointerdown', onPointerDown, true);
  observer.observe(doc.documentElement, { subtree: true, attributeFilter: ['disabled'] });
  return () => {
    observer.disconnect();
    doc.removeEventListener('focusin', onFocusIn);
    doc.removeEventListener('focusout', onFocusOut);
    doc.removeEventListener('pointerdown', onPointerDown, true);
  };
}
