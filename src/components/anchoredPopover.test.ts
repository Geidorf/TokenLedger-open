import { afterEach, describe, expect, it } from 'vitest';
import { focusablesWithin, placeAnchoredPopover } from './anchoredPopover';

/**
 * 弹层定位的唯一实现。此前帮助气泡（左缘对齐 −12）与顶栏弹层（右缘对齐）各写一份
 * 同样的「夹在视口内 + 下方放不下就翻到上方」逻辑，这份测试把两条路径的数值一起钉住，
 * 免得合并之后其中一条悄悄变了像素。
 */
const viewport = { viewportWidth: 1200, viewportHeight: 800, edge: 8, gap: 8 };

describe('placeAnchoredPopover', () => {
  it('右缘对齐：弹层右缘贴锚点右缘', () => {
    const placement = placeAnchoredPopover({
      ...viewport,
      anchor: { left: 1000, right: 1020, top: 40, bottom: 58 },
      width: 320,
      height: 90,
      align: { kind: 'end' },
    });
    expect(placement).toEqual({ left: 700, top: 66 });
  });

  it('左缘对齐并左移 12px：帮助气泡的既有像素', () => {
    const placement = placeAnchoredPopover({
      ...viewport,
      anchor: { left: 100, right: 100, top: 40, bottom: 58 },
      width: 320,
      height: 90,
      align: { kind: 'start', offset: -12 },
    });
    expect(placement).toEqual({ left: 88, top: 66 });
  });

  it('水平方向夹在视口内：贴近右缘时右移不越界', () => {
    const placement = placeAnchoredPopover({
      ...viewport,
      anchor: { left: 1150, right: 1170, top: 40, bottom: 58 },
      width: 320,
      height: 90,
      align: { kind: 'start', offset: -12 },
    });
    expect(placement).toEqual({ left: 872, top: 66 });
  });

  it('下方放不下且上方够时翻到上方', () => {
    const placement = placeAnchoredPopover({
      ...viewport,
      anchor: { left: 100, right: 100, top: 760, bottom: 778 },
      width: 320,
      height: 90,
      align: { kind: 'start', offset: -12 },
    });
    expect(placement).toEqual({ left: 88, top: 662 });
  });

  it('下方放不下、上方也不够时压在下边界内，而不是跑出视口', () => {
    const placement = placeAnchoredPopover({
      ...viewport,
      anchor: { left: 100, right: 100, top: 30, bottom: 48 },
      width: 320,
      height: 760,
      align: { kind: 'start', offset: -12 },
    });
    // 下方 56+760 越界、上方 30-8-760 也不够，于是夹到视口下沿：800-8-760 = 32。
    expect(placement.top).toBe(32);
    expect(placement.top + 760).toBeLessThanOrEqual(800);
  });

  it('锚点贴左缘时不会出现负坐标', () => {
    const placement = placeAnchoredPopover({
      ...viewport,
      anchor: { left: 0, right: 0, top: 10, bottom: 30 },
      width: 320,
      height: 90,
      align: { kind: 'start', offset: -12 },
    });
    expect(placement.left).toBe(8);
  });
});

describe('focusablesWithin', () => {
  function makeDialog(html: string): HTMLElement {
    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);
    return container;
  }

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('默认取按钮、表单控件与显式 tabindex，跳过 disabled 与 hidden', () => {
    const root = makeDialog(`
      <button id="a">a</button>
      <button id="b" disabled>b</button>
      <button id="c" hidden>c</button>
      <a id="d" href="#">d</a>
      <input id="e" />
      <div id="f" tabindex="-1">f</div>
      <div id="g" tabindex="0">g</div>
    `);
    expect(focusablesWithin(root).map((element) => element.id)).toEqual(['a', 'd', 'e', 'g']);
  });

  it('传自定义选择器时只取该范围（例如预览区可聚焦的 pre）', () => {
    const root = makeDialog('<button id="a">a</button><pre id="b" tabindex="0">b</pre>');
    expect(focusablesWithin(root, 'button:not([disabled]), pre[tabindex]').map((element) => element.id))
      .toEqual(['a', 'b']);
  });
});
