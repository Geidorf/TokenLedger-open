/** 懒加载的目标页可能还没挂载；最多等 60 帧再放弃，避免焦点落回 BODY。 */
export function focusWhenMounted(elementId: string) {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return;
  let attempts = 0;
  const attempt = () => {
    const element = document.getElementById(elementId);
    if (element) {
      element.focus({ preventScroll: true });
      return;
    }
    if (attempts < 60) {
      attempts += 1;
      window.requestAnimationFrame(attempt);
    }
  };
  window.requestAnimationFrame(attempt);
}
