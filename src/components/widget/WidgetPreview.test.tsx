import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WidgetConfig } from '../../utils/widgetConfig';
import { stubWebAnimations } from '../../../tests/webAnimations';
import { WidgetPreview } from './WidgetPreview';

const animations = stubWebAnimations();
const base: WidgetConfig = { layout: 'usage', theme: 'dark', range: 'today', providerId: null };
const heights = () => animations.live().filter((entry) => 'height' in entry.frames[0]).map((entry) => [entry.target.className, entry.frames[0].height]);

describe('WidgetPreview: changing the layout', () => {
  beforeEach(() => animations.install());
  afterEach(() => animations.restore());

  it('grows or shrinks from the height it had, and the new layout fades in', () => {
    const { rerender } = render(<WidgetPreview surface="desktop" config={base} />);
    expect(animations.all()).toHaveLength(0);

    rerender(<WidgetPreview surface="desktop" config={{ ...base, layout: 'compact' }} />);
    expect(heights()).toEqual([['wl-preview-frame', '388px'], ['widget-root is-preview', '388px']]);
    expect(animations.live().filter((entry) => 'opacity' in entry.frames[0]).map((entry) => entry.target.className)).toEqual(['wl-card']);
    expect(document.querySelector<HTMLElement>('.wl-preview-frame')?.style.height).toBe('104px');
  });

  it('a second change while the first is still moving starts from what is on screen', () => {
    const { rerender } = render(<WidgetPreview surface="desktop" config={base} />);
    rerender(<WidgetPreview surface="desktop" config={{ ...base, layout: 'compact' }} />);
    const frame = document.querySelector('.wl-preview-frame')!;
    frame.getBoundingClientRect = () => ({ height: 240 }) as DOMRect;

    rerender(<WidgetPreview surface="desktop" config={{ ...base, layout: 'quota' }} />);
    expect(heights()).toEqual([['wl-preview-frame', '240px'], ['widget-root is-preview', '240px']]);
  });

  it('theme and range changes repaint the same card in place', () => {
    const { rerender } = render(<WidgetPreview surface="desktop" config={base} />);
    rerender(<WidgetPreview surface="desktop" config={{ ...base, theme: 'light' }} />);
    rerender(<WidgetPreview surface="desktop" config={{ ...base, theme: 'light', range: 'week' }} />);
    expect(animations.all()).toHaveLength(0);
  });
});
