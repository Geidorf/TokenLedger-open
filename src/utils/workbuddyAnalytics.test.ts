import { describe, expect, it } from 'vitest';
import { calculateIoRatio } from './workbuddyAnalytics';

describe('workbuddyAnalytics utils', () => {
  describe('calculateIoRatio', () => {
    it('handles zero tokens', () => {
      expect(calculateIoRatio(0, 0)).toBe('—');
    });

    it('handles pure input or pure output', () => {
      expect(calculateIoRatio(1000, 0)).toBe('纯输入');
      expect(calculateIoRatio(0, 500)).toBe('纯输出');
    });

    it('formats ratios correctly', () => {
      expect(calculateIoRatio(87000, 1000)).toBe('87:1');
      expect(calculateIoRatio(87200, 1000)).toBe('87.2:1');
      expect(calculateIoRatio(150, 100)).toBe('1.5:1');
    });
  });
});
