import { useCallback, useEffect, useState } from 'react';

/** 「搜索或跳转」的开合与快捷键（Ctrl/⌘+K）。弹窗里的 Escape 与焦点由 ModalDialogShell 管。 */
export function useCommandPalette() {
  const [open, setOpen] = useState(false);
  const openPalette = useCallback(() => setOpen(true), []);
  const closePalette = useCallback(() => setOpen(false), []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      // 再按一次收起；别的对话框开着时不叠上去。
      setOpen((current) => !current && !document.querySelector('[aria-modal="true"]:not([data-leaving] *)'));
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
  return { paletteOpen: open, openPalette, closePalette };
}
