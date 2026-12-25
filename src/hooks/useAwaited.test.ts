import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useAwaited } from './useAwaited';

const mount = (waiting: boolean) => renderHook(({ waiting }) => useAwaited(waiting), { initialProps: { waiting } });

describe('useAwaited', () => {
  it('等到了才为真；等的途中为假', () => {
    const { result, rerender } = mount(true);
    expect(result.current).toBe(false);
    rerender({ waiting: false });
    expect(result.current).toBe(true);
    rerender({ waiting: true });
    expect(result.current).toBe(false);
  });

  it('打开时就在的内容不算等来的，之后重读再回来才算', () => {
    const { result, rerender } = mount(false);
    expect(result.current).toBe(false);
    rerender({ waiting: true });
    rerender({ waiting: false });
    expect(result.current).toBe(true);
  });
});
