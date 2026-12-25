// 单文件报告的 HTML 外壳：`<!DOCTYPE html>` 到 `<body data-layout="…">`。
//
// 周期总结（`periodReportExport.ts`）与消耗分析简报（`reportExport.ts`）此前各自内联了一份
// 几乎相同的 `<head>`：charset、viewport、CSP `default-src 'none'`、color-scheme，以及
// `<style>` 里的 `:root` 变量行。两份只有标题、主题变量与追加样式不同。
//
// 这不是无害的重复：CSP 是安全边界，收紧或放宽时若只改一处，另一份导出就会带着旧策略发布到
// 用户手里。因此头部只在这里定义一次，两侧只提供各自的差异（标题、变量、附加样式、版式）。
// 共享版式仍来自 `reportTheme.ts`，本模块只负责「文档头有哪些约束」。

import type { Lang } from '../i18n';
import { DIGEST_STYLES } from './reportTheme';

export interface ReportDocumentOptions {
  /** `<title>` 的完整文本，由调用方决定（两边措辞不同）。 */
  title: string;
  /** `:root` 内的变量声明，例如 `--paper: #f4f4f6; --text: #18181b;`。 */
  rootVariables: string;
  /**
   * 追加在共享样式之后的该文档专有样式：周期报告需要打印与分页规则，简报不需要。
   * 为空时不产生多余空行，保证两侧输出与合并前逐字节一致。
   */
  extraStyles?: string;
  /** `<body data-layout>` 的取值：周期报告用 `report`，简报按布局名。 */
  layout: string;
  /** 正文的语言，写进 `<html lang>`；读屏与浏览器翻译照它判断。 */
  lang: Lang;
  /** 默认把样式写进 `<style>`。传 `false` 时文档不带样式，由 `adoptReportStyles` 装上（应用内打印用）。 */
  embedStyles?: boolean;
}

/** 一份报告文档用到的全部样式。 */
export function reportStyles({ rootVariables, extraStyles }: Pick<ReportDocumentOptions, 'rootVariables' | 'extraStyles'>): string {
  return `:root { ${rootVariables} }\n${DIGEST_STYLES}${extraStyles ? `\n${extraStyles}` : ''}`;
}

/**
 * 给应用内打开的报告文档装上样式。
 *
 * 应用内的 iframe 继承主窗口的 CSP，而 Tauri 会往 style-src 里加 nonce，浏览器随即忽略
 * 'unsafe-inline'：`<style>` 与 `style="…"` 全部失效。样式表对象不受此限，所以不必放宽 CSP。
 * 同理，要在应用内打印的正文不能写 `style="…"`，长短用 SVG 属性画（见 `rankBar`）。
 */
export function adoptReportStyles(view: Window, css: string): void {
  const { CSSStyleSheet } = view as Window & typeof globalThis;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  view.document.adoptedStyleSheets = [sheet];
}

/** 表格名称下的占比条，`percent` 取 0–100。 */
export function rankBar(percent: number): string {
  const width = Math.min(100, Math.max(0, percent));
  return `<svg class="rank-bar" viewBox="0 0 100 1" preserveAspectRatio="none" aria-hidden="true"><rect width="${width.toFixed(1)}" height="1"/></svg>`;
}

/** 生成报告文档的开头部分；调用方接上自己的正文与收尾标签。 */
export function reportDocumentOpen({ title, rootVariables, extraStyles, layout, lang, embedStyles = true }: ReportDocumentOptions): string {
  const styles = embedStyles ? `\n  <style>${reportStyles({ rootVariables, extraStyles })}</style>` : '';
  return `<!DOCTYPE html>
<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
  <meta name="color-scheme" content="light">${styles}
</head>
<body data-layout="${layout}">`;
}
