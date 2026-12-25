import { describe, expect, it } from 'vitest';
import { reportDocumentOpen } from './reportHtml';

/**
 * 报告文档头只有一个实现。这里把两侧合并前的**逐字**输出钉住：合并只是把重复的头收进一个
 * 函数，生成结果必须完全一致，否则用户下载到的离线报告就悄悄变了（CSP、charset、
 * color-scheme 都属于可见/安全语义）。
 */
describe('reportDocumentOpen', () => {
  it('消耗分析简报：无附加样式时的逐字输出', () => {
    const html = reportDocumentOpen({
      title: 'TokenLedger 消耗分析简报 - 本周',
      rootVariables: '--paper: #f4f4f6; --text: #18181b; --accent: #4f46e5; --cover: #4f46e5; --cover-ink: #ffffff;',
      layout: 'journal',
      lang: 'zh',
    });
    expect(html.startsWith('<!DOCTYPE html>\n<html lang="zh-CN">\n<head>')).toBe(true);
    expect(html).toContain('<meta charset="UTF-8">');
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1.0">');
    expect(html).toContain('<title>TokenLedger 消耗分析简报 - 本周</title>');
    expect(html).toContain(
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; base-uri \'none\'; form-action \'none\'">',
    );
    expect(html).toContain('<meta name="color-scheme" content="light">');
    expect(html).toContain('<style>:root { --paper: #f4f4f6; --text: #18181b; --accent: #4f46e5; --cover: #4f46e5; --cover-ink: #ffffff; }\n');
    expect(html.endsWith('</style>\n</head>\n<body data-layout="journal">')).toBe(true);
    // 无附加样式时不应多出空行：唯一一处空行来自 DIGEST_STYLES 自身的前导换行（合并前就有）。
    expect(html.match(/\n\n/g)?.length ?? 0).toBe(1);
  });

  it('周期报告：附加样式紧跟在共享样式之后、同一 <style> 内', () => {
    const html = reportDocumentOpen({
      title: 'TokenLedger 2026 年第 39 周',
      rootVariables: '--paper: #f4f4f6;',
      extraStyles: '.highlights { list-style: none; }',
      layout: 'report',
      lang: 'zh',
    });
    expect(html).toContain('\n.highlights { list-style: none; }</style>');
    expect(html.endsWith('<body data-layout="report">')).toBe(true);
  });

  it('版式名直接进 data-layout，标题按调用方给的原样输出，语言写进 <html lang>', () => {
    const html = reportDocumentOpen({ title: 'T', rootVariables: '--a: 1;', layout: 'panel', lang: 'en' });
    expect(html).toContain('<body data-layout="panel">');
    expect(html).toContain('<title>T</title>');
    expect(html).toContain('<html lang="en">');
  });
});
