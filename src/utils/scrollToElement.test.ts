import { afterEach, describe, expect, it, vi } from 'vitest';
import { scrollToElement } from './scrollToElement';

const at = (top: number) => {
  const element = document.createElement('div');
  element.getBoundingClientRect = () => ({ top }) as DOMRect;
  const scrollIntoView = vi.fn();
  element.scrollIntoView = scrollIntoView;
  return { element, scrollIntoView };
};

afterEach(() => { vi.unstubAllGlobals(); });

describe('scrollToElement', () => {
  it('近的滑过去，远的直接到', () => {
    const near = at(window.innerHeight);
    scrollToElement(near.element);
    expect(near.scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });

    const far = at(-window.innerHeight * 3);
    scrollToElement(far.element, 'nearest');
    expect(far.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'auto' });
  });

  it('嵌在自己会滚动的列表里时，列表和整页各算各的距离', () => {
    const screens = (count: number) => window.innerHeight * count;
    const list = document.createElement('div');
    list.style.overflowY = 'auto';
    Object.defineProperties(list, { scrollHeight: { value: screens(9) }, clientHeight: { value: screens(0.5) } });
    list.getBoundingClientRect = () => ({ top: screens(1), bottom: screens(1.4) }) as DOMRect;
    const near = at(screens(2.5));
    const far = at(screens(4));
    list.append(near.element, far.element);

    scrollToElement(near.element, 'center');
    expect(near.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
    scrollToElement(far.element, 'center');
    expect(far.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' });
  });

  it('要求减少动态效果时近的也直接到', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const near = at(10);
    scrollToElement(near.element);
    expect(near.scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' });
  });

  it('找不到目标时什么也不做', () => {
    expect(() => scrollToElement(null)).not.toThrow();
  });
});
