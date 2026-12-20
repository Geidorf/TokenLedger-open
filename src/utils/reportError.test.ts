import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportError } from './reportError';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('reportError', () => {
  it('normalizes the cause and emits a context-tagged development warning', () => {
    vi.stubEnv('DEV', true);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const cause = new Error('连接失败');

    expect(reportError(cause, 'stats')).toEqual({ message: '连接失败', context: 'stats' });
    expect(warning).toHaveBeenCalledWith('[stats]', cause);
  });

  it('uses the provided fallback for unknown causes', () => {
    vi.stubEnv('DEV', false);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(reportError({ code: 500 }, 'budget', '读取失败')).toEqual({ message: '读取失败', context: 'budget' });
    expect(warning).not.toHaveBeenCalled();
  });
});
