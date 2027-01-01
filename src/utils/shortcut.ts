/** 「搜索或跳转」的按键怎么写：macOS 用 ⌘，其余用 Ctrl。两种按键都认。 */
export function paletteShortcut(): string {
  return typeof document !== 'undefined' && document.documentElement.dataset.platform === 'macos' ? '⌘K' : 'Ctrl K';
}
