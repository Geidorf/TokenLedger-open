import { describe, expect, it } from 'vitest';
import { expectInlineSaveFeedback, takeInlineSaveFeedback } from './settingsSaveFeedback';

describe('设置行的原位保存回应登记', () => {
  it('登记一次只被取走一次', () => {
    expectInlineSaveFeedback(1_000);
    expect(takeInlineSaveFeedback(1_500)).toBe(true);
    expect(takeInlineSaveFeedback(1_600)).toBe(false);
  });

  it('没人取的登记过期后作废，不会吞掉很久以后别处的提示', () => {
    expectInlineSaveFeedback(1_000);
    expect(takeInlineSaveFeedback(1_000 + 10_001)).toBe(false);
  });

  it('没有登记时返回 false', () => {
    expect(takeInlineSaveFeedback(5)).toBe(false);
  });
});
