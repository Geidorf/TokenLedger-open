/**
 * 监听「在确认组之外按下或聚焦」，返回摘除函数。供行内确认（删除、恢复默认）收起用。
 *
 * 用 document 的 pointerdown / mousedown + focusin：WebKit/WKWebView 鼠标点击组内 <button> 时
 * 不聚焦按钮本身，反而会把 focusin 派发到祖先 <section tabIndex={-1}>。命中组内按下时短时抑制
 * focusin，避免抢在 click 前卸载确认组。
 *
 * `isBusy` 为真（操作已提交、正在等结果）时两种事件都不理会。
 */
export function watchOutsidePress({ group, isBusy, onPress, onFocus }: {
  group: () => HTMLElement | null;
  isBusy: () => boolean;
  onPress: (target: Node) => void;
  onFocus: () => void;
}): () => void {
  let pressedInside = false;
  let resetTimer: number | null = null;
  const clearInsideFlag = () => {
    if (resetTimer !== null) {
      window.clearTimeout(resetTimer);
      resetTimer = null;
    }
    pressedInside = false;
  };
  const onPointerDown = (event: Event) => {
    if (isBusy()) return;
    const element = group();
    if (!(event.target instanceof Node) || !element) return;
    if (element.contains(event.target)) {
      pressedInside = true;
      if (resetTimer !== null) window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(clearInsideFlag, 0);
    } else {
      clearInsideFlag();
      onPress(event.target);
    }
  };
  const onFocusIn = (event: Event) => {
    if (isBusy() || pressedInside) return;
    const element = group();
    if (event.target instanceof Node && element && !element.contains(event.target)) onFocus();
  };
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('mousedown', onPointerDown, true);
  document.addEventListener('focusin', onFocusIn);
  return () => {
    clearInsideFlag();
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('mousedown', onPointerDown, true);
    document.removeEventListener('focusin', onFocusIn);
  };
}
