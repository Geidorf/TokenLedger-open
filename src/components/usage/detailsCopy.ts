import type { Lang } from '../../i18n';

const zh = {
  matchedRows: '匹配行数',
  rowHint: '一行可能合并多条记录。CSV 按行导出，记录数按用量日志累计。',
  exportAll: '导出全部 {rows} 行',
  exportLimit: '仅导出前 {rows} 行，请缩小范围',
  exportFields: 'CSV 可能含费用、账号、会话与设备标识。',
};

export const detailsCopy: Record<Lang, typeof zh> = {
  zh,
  en: {
    matchedRows: 'Matching rows',
    rowHint: 'One row can combine many records. CSV exports count rows, not the records within each row.',
    exportAll: 'Export all {rows} rows',
    exportLimit: 'First {rows} rows only. Narrow the range.',
    exportFields: 'CSV may include costs and account, session or device identifiers.',
  },
};
