import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Meter } from './Meter';

const fill = (container: HTMLElement) => container.querySelector<HTMLElement>('.tl-meter > i')!.style.transform;

describe('Meter', () => {
  it('填充只靠平移露出对应的长度；超出两端按两端算，算不出来的画成空的', () => {
    const { container, rerender } = render(<Meter percent={37.5} className="bar" aria-hidden="true" />);
    const shown = [37.5, 0, 100, 354, -4, Number.NaN].map((percent) => {
      rerender(<Meter percent={percent} className="bar" aria-hidden="true" />);
      return fill(container);
    });
    expect(shown).toEqual(['translateX(-62.5%)', 'translateX(-100%)', 'translateX(0%)', 'translateX(0%)', 'translateX(-100%)', 'translateX(-100%)']);
  });

  it('换读数时还是同一条，等级写在轨道上，读屏的说法由调用方给', () => {
    const { container, rerender } = render(<Meter percent={80} level="ok" className="bar" role="meter" aria-label="本月预算" aria-valuenow={80} />);
    const bar = container.querySelector('i');
    rerender(<Meter percent={96} level="over" className="bar" role="meter" aria-label="本月预算" aria-valuenow={96} />);
    expect(container.querySelector('i')).toBe(bar);
    expect(screen.getByRole('meter', { name: '本月预算' })).toHaveAttribute('data-level', 'over');
    expect(screen.getByRole('meter', { name: '本月预算' })).toHaveClass('tl-meter', 'bar');
  });
});
