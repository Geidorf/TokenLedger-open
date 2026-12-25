import { getLang, t } from '../i18n';

// 把 catch 到的 `unknown` 变成一句能给用户看的话。
//
// 这段三分支判断（字符串原样 / Error 取 message / 其余用兜底）此前在 8 处手写，
// 已全部收进下面两个函数（ADR-ARCH-425/426）。剩下的两处手写在 `utils/contracts/`——
// 契约层不 import i18n、不依赖 UI，刻意保持独立，不算重复实现。
// 其中 `String(cause)` 与「用兜底」是两种不同语义，不能合成一个函数：
//   - `errorText(cause, fallback)`：非 Error 也不当文本，直接用调用方给的兜底句；
//   - `errorMessage(cause)`：任何值都转成文本，适合「详情后面还要接一句」的日志式提示。
// 两处混淆过一次（把 `[object Object]` 显示给用户），因此在这里分开写明。

/**
 * 英文界面遇到还没有英文版的中文原文时，先说一句英文，原文放在「详情」里，不整句中文裸露。
 * 后端按界面语言出字（`src-tauri/src/language.rs`），会走到这里的只剩契约校验这类罕见底层错误，
 * 以及切换语言之前就存下的旧文字。英文句子里夹着中文名称（供应商名、路径）的不算。
 */
function inUiLanguage(text: string): string {
  if (getLang() !== 'en') return text;
  const chinese = text.match(/[\u4e00-\u9fff]/gu)?.length ?? 0;
  if (chinese === 0) return text;
  const written = /[，。；：！？]/u.test(text) || chinese * 2 >= (text.match(/[a-z]/giu)?.length ?? 0);
  return written ? t('errorText.untranslated', { detail: text }) : text;
}

/** 有意义的错误文本，否则用调用方的兜底句。 */
export function errorText(cause: unknown, fallback: string): string {
  if (typeof cause === 'string' && cause.trim() !== '') return inUiLanguage(cause);
  if (cause instanceof Error && cause.message) return inUiLanguage(cause.message);
  return fallback;
}

/** `String(cause)` 原文（Error 带着 `Error: ` 前缀），接在「…失败：」后面。 */
export function causeText(cause: unknown): string {
  return inUiLanguage(String(cause));
}

/** 任何值的文本形式；字符串原样，Error 取 message，其余走 `String()`。 */
export function errorMessage(cause: unknown): string {
  return inUiLanguage(cause instanceof Error ? cause.message : String(cause ?? ''));
}

/**
 * 面向用户的默认兜底句：各处不必自己挑措辞。
 *
 * 网关页曾有一份自己的三分支判断（不 trim、空串也算文本、兜底句写死在这里），
 * 与上面两个函数并存。现在它只调这一个。
 */
export function userFacingErrorText(cause: unknown): string {
  return errorText(cause, t('ui.actionFailedRetry'));
}
