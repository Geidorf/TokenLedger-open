import { describe, expect, it } from 'vitest';
import { errorMessage, errorText } from './errorText';

/**
 * 这段三分支判断此前在 8 处各写一遍，且「非 Error 用兜底」与「非 Error 转成字符串」
 * 是两种语义。这里把两条语义分别钉住，避免再次混用把 `[object Object]` 显示给用户。
 */
describe('errorText', () => {
  it('字符串原样返回', () => {
    expect(errorText('磁盘已满', '兜底')).toBe('磁盘已满');
  });

  it('Error 取 message', () => {
    expect(errorText(new Error('连接超时'), '兜底')).toBe('连接超时');
  });

  it('其它值用调用方的兜底句，不把 [object Object] 抛给用户', () => {
    expect(errorText({ code: 500 }, '操作失败，请稍后重试。')).toBe('操作失败，请稍后重试。');
    expect(errorText(undefined, '操作失败')).toBe('操作失败');
    expect(errorText('', '操作失败')).toBe('操作失败');
  });
});

describe('errorMessage', () => {
  it('任何值都能得到文本', () => {
    expect(errorMessage(new Error('失败'))).toBe('失败');
    expect(errorMessage('原文')).toBe('原文');
    expect(errorMessage(42)).toBe('42');
    expect(errorMessage(null)).toBe('');
  });
});
