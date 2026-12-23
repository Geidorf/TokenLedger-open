import { t } from '../i18n';

/**
 * 计算输入/输出比（I/O Ratio），如 "87:1" 或 "87.2:1"
 */
export function calculateIoRatio(inputTokens: number, outputTokens: number): string {
  const input = Math.max(0, inputTokens || 0);
  const output = Math.max(0, outputTokens || 0);
  if (input === 0 && output === 0) return '—';
  if (output === 0) return t('ioRatio.inputOnly');
  if (input === 0) return t('ioRatio.outputOnly');

  const ratio = input / output;
  if (ratio >= 100) {
    return `${Math.round(ratio)}:1`;
  }
  if (ratio >= 10) {
    return `${ratio.toFixed(1).replace(/\.0$/, '')}:1`;
  }
  return `${ratio.toFixed(1)}:1`;
}
