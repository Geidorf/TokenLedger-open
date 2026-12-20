import type { MessageKey } from './index';

/**
 * 一段**要显示给用户**的文本，两种来源：
 *
 * - `{ key, vars }`：我们自己写的提示——词表里有对应译文，切换语言时跟着变；
 * - `{ text }`：外部来的原文（Rust 的错误串、第三方报错）——没有词表条目，原样显示。
 *
 * 状态里存这个而不是**译好的字符串**：后者会把语言冻在产生它的那一刻，切语言后那条提示永远是旧语言。
 */
export type LocalizedText = { key: MessageKey; vars?: Record<string, string | number> } | { text: string };

/** 渲染处用它把 `LocalizedText` 变成当前语言的字符串。 */
export function renderLocalizedText(
  value: LocalizedText,
  translate: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string {
  return 'key' in value ? translate(value.key, value.vars) : value.text;
}

/** 抛出一个带词表键的错误：中间层只搬运，不翻译。 */
export class LocalizedError extends Error {
  readonly localized: LocalizedText;

  constructor(localized: LocalizedText) {
    super('key' in localized ? localized.key : localized.text);
    this.localized = localized;
  }
}
