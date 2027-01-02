import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from './api';
import { ModelSpeedCard } from './ModelSpeedCard';

vi.mock('./api', () => ({ modelSpeed: vi.fn() }));

const names = () => screen.getAllByRole('listitem').map((item) => item.querySelector('.mw-speed-name')?.textContent);

describe('ModelSpeedCard', () => {
  beforeEach(() => vi.clearAllMocks());

  it('默认按输出速度排，切到首字后等得短的在前、没有首字时间的最后', async () => {
    vi.mocked(api.modelSpeed).mockResolvedValue({
      windowDays: 7, minReplies: 5, models: [
        { provider: 'a', model: 'plain', replies: 9, outputTps: 120, firstTokenMs: null },
        { provider: 'a', model: 'fast', replies: 8, outputTps: 90, firstTokenMs: 3000 },
        { provider: 'b', model: 'prompt', replies: 7, outputTps: 8.25, firstTokenMs: 600 },
      ],
    });
    render(<ModelSpeedCard providers={[]} refreshKey={0} />);
    await screen.findByRole('region', { name: '模型速度' });
    expect(names()).toEqual(['plain', 'fast', 'prompt']);
    expect(screen.getByText('首字不可得')).toBeInTheDocument();
    expect(screen.getByText('8.3 Token/s')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: '首字' }));
    expect(names()).toEqual(['prompt', 'fast', 'plain']);
  });

  it('没有够格的模型或读不到时不出现', async () => {
    vi.mocked(api.modelSpeed).mockResolvedValueOnce({ windowDays: 7, minReplies: 5, models: [] }).mockRejectedValueOnce(new Error('offline'));
    const { container, rerender } = render(<ModelSpeedCard providers={[]} refreshKey={0} />);
    await vi.waitFor(() => expect(api.modelSpeed).toHaveBeenCalledTimes(1));
    rerender(<ModelSpeedCard providers={[]} refreshKey={1} />);
    await vi.waitFor(() => expect(api.modelSpeed).toHaveBeenCalledTimes(2));
    expect(container).toBeEmptyDOMElement();
  });
});
