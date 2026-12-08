// 单文件报告的 HTML 外壳：`<!DOCTYPE html>` 到 `<body data-layout="…">`。
//
// 周期总结（`periodReportExport.ts`）与消耗分析简报（`reportExport.ts`）此前各自内联了一份
// 几乎相同的 `<head>`：charset、viewport、CSP `default-src 'none'`、color-scheme，以及
// `<style>` 里的 `:root` 变量行。两份只有标题、主题变量与追加样式不同。
//
// 这不是无害的重复：CSP 是安全边界，收紧或放宽时若只改一处，另一份导出就会带着旧策略发布到
// 用户手里。因此头部只在这里定义一次，两侧只提供各自的差异（标题、变量、附加样式、版式）。
// 共享版式仍来自 `reportTheme.ts`，本模块只负责「文档头有哪些约束」。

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
}

/** 生成报告文档的开头部分；调用方接上自己的正文与收尾标签。 */
export function reportDocumentOpen({ title, rootVariables, extraStyles, layout }: ReportDocumentOptions): string {
  const extra = extraStyles ? `\n${extraStyles}` : '';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
  <meta name="color-scheme" content="light">
  <style>:root { ${rootVariables} }
${DIGEST_STYLES}${extra}</style>
</head>
<body data-layout="${layout}">`;
}
