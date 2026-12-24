import { render, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { EChart } from './EChart';

const { setOption } = vi.hoisted(() => ({ setOption: vi.fn() }));
vi.mock('../echartsRuntime', () => ({
  init: () => ({ setOption, resize: vi.fn(), on: vi.fn(), off: vi.fn(), dispose: vi.fn() }),
}));

it('图表库在了之后，换主题、换数据当场就画，不再等一次异步加载', async () => {
  const { rerender } = render(<EChart option={{ color: ['light'] }} />);
  await waitFor(() => expect(setOption).toHaveBeenCalledTimes(1));

  rerender(<EChart option={{ color: ['dark'] }} />);
  expect(setOption).toHaveBeenCalledTimes(2);
  expect(setOption.mock.lastCall?.[0]).toEqual({ color: ['dark'] });
});
