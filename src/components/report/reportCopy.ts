import type { Lang } from '../../i18n';

const zh = {
  summary: '本期解读',
  sections: '跳到报告分区',
  breakdown: '用量排行',
  exportInfo: '统计与导出说明',
  exportHint: '图片是摘要，HTML 和 PDF 含分项。导出文件使用中文。',
  costsIncluded: '导出含费用',
  costsHidden: '导出不含费用',
  hiddenBudgets: '已略去费用预算',
  hiddenSessions: '隐藏费用时不显示按费用排序的会话。',
  inspect: '点击或拖动查看每日用量，聚焦后可用左右方向键。',
  incomplete: '每日明细与本期合计不一致，暂不展示逐日数据。',
  shanghai: '北京时间',
  peak: '峰值日',
  share: '占本期 {value}%',
};

export const reportCopy: Record<Lang, typeof zh> = {
  zh,
  en: {
    summary: 'Highlights',
    sections: 'Jump to report section',
    breakdown: 'Usage rankings',
    exportInfo: 'Report metrics and exports',
    exportHint: 'Images show a summary. HTML and PDF include breakdowns. Exports are in Chinese.',
    costsIncluded: 'Export includes costs',
    costsHidden: 'Export excludes costs',
    hiddenBudgets: 'Cost budgets omitted',
    hiddenSessions: 'Cost-ranked sessions are omitted when costs are hidden.',
    inspect: 'Click or drag to inspect a day, or use the left and right arrow keys when focused.',
    incomplete: 'Daily figures do not match the period total. Daily breakdown unavailable.',
    shanghai: 'Asia/Shanghai',
    peak: 'Peak day',
    share: '{value}% of total',
  },
};
