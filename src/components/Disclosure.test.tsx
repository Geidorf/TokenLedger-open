import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubWebAnimations, type PlayedAnimation } from '../../tests/webAnimations';
import { Disclosure, DisclosureDetails, DisclosureList, DisclosureNote, DisclosureRow } from './Disclosure';

/** jsdom 也没有 `inert` 与布局；这里一并补上。 */
const animations = stubWebAnimations();
let boxes = new Map<Element, { top: number; height: number; width?: number }>();
const inertPrototype = HTMLElement.prototype as { inert?: unknown };

function withAnimations() {
  animations.install();
  Object.defineProperty(inertPrototype, 'inert', {
    configurable: true,
    get(this: HTMLElement) { return this.hasAttribute('inert'); },
    set(this: HTMLElement, value: boolean) { this.toggleAttribute('inert', value); },
  });
}

const boxOf = (element: Element) => boxes.get(element) ?? { top: 100, height: 200 };
const { live } = animations;
const finish = () => act(() => animations.finish());
const heights = (animation: PlayedAnimation) => animation.frames.map((frame) => frame.height);

beforeEach(() => {
  boxes = new Map();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: Element) {
    const { top, height, width = 0 } = boxOf(this) as { top: number; height: number; width?: number };
    return { x: 0, y: top, left: 0, right: 0, width, top, height, bottom: top + height, toJSON: () => ({}) };
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function offset(this: HTMLElement) { return boxOf(this).height; });
});

afterEach(() => {
  animations.restore();
  delete inertPrototype.inert;
  vi.restoreAllMocks();
});

describe('Disclosure', () => {
  it('没有动画能力时直接到终态，收着的内容不在文档里', () => {
    const view = render(<Disclosure open={false}>内容</Disclosure>);
    expect(screen.queryByText('内容')).toBeNull();
    view.rerender(<Disclosure open>内容</Disclosure>);
    expect(screen.getByText('内容')).toBeVisible();
    view.rerender(<Disclosure open={false}>内容</Disclosure>);
    expect(screen.queryByText('内容')).toBeNull();
  });

  it('收起途中内容停在最后的样子、不能再被操作，播完才移除', () => {
    withAnimations();
    const view = render(<Disclosure open>读取失败</Disclosure>);
    expect(animations.all()).toHaveLength(0);

    view.rerender(<Disclosure open={false}>{null}</Disclosure>);
    const region = screen.getByText('读取失败');
    expect(region).toHaveAttribute('inert');
    expect(heights(live()[0])).toEqual(['200px', '0px']);

    finish();
    expect(screen.queryByText('读取失败')).toBeNull();
  });

  it('中途反向从当前高度继续，播完恢复成普通区块', () => {
    withAnimations();
    const view = render(<Disclosure open={false}>内容</Disclosure>);
    view.rerender(<Disclosure open>内容</Disclosure>);
    const region = screen.getByText('内容');
    expect(heights(live()[0])).toEqual(['0px', '200px']);

    // 收到一半：第一次读到的是途中的高度，取消动画之后才是完整高度。
    boxes.set(region, { top: 100, height: 80 });
    const running = live()[0] as PlayedAnimation & { cancel: () => void };
    const cancel = running.cancel;
    running.cancel = () => { cancel(); boxes.set(region, { top: 100, height: 200 }); };
    view.rerender(<Disclosure open={false}>内容</Disclosure>);
    expect(running.cancelled).toBe(true);
    expect(heights(live()[0])).toEqual(['80px', '0px']);

    view.rerender(<Disclosure open>内容</Disclosure>);
    expect(region).not.toHaveAttribute('inert');
    finish();
    expect(live()).toHaveLength(0);
    expect(region.dataset.moving).toBeUndefined();
  });

  it('比屏幕长的内容只走看得见的那一截', () => {
    withAnimations();
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 300, height: 9000 } as DOMRect);
    const view = render(<Disclosure open={false}>很长</Disclosure>);
    view.rerender(<Disclosure open>很长</Disclosure>);
    expect(heights(live()[0])).toEqual(['0px', `${window.innerHeight - 300}px`]);
  });

  it('放在整体缩小的预览里，走到的仍是缩小前的高度', () => {
    withAnimations();
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400);
    const view = render(<Disclosure open>内容</Disclosure>);
    boxes.set(screen.getByText('内容'), { top: 100, height: 50, width: 100 });
    view.rerender(<Disclosure open={false}>内容</Disclosure>);
    expect(heights(live()[0])).toEqual(['200px', '0px']);
  });

  it('纵列用间距隔开子项时，这道间距也一起收掉；隔着只管锁住的 fieldset 同样认得', () => {
    withAnimations();
    const page = (open: boolean) => (
      <div style={{ display: 'flex', flexDirection: 'column', rowGap: '12px' }}>
        <fieldset style={{ display: 'contents' }}>
          <Disclosure open={open}>内容</Disclosure>
          <p>后面的</p>
        </fieldset>
      </div>
    );
    const view = render(page(true));
    view.rerender(page(false));
    expect(live()[0].frames.map((frame) => frame.marginTop)).toEqual(['0px', '-12px']);
  });

  it('只有写了 appear 的，挂载时就开着也播一次', () => {
    withAnimations();
    render(<><Disclosure open>原有</Disclosure><Disclosure open appear>新来</Disclosure></>);
    expect(live().map((animation) => animation.target.textContent)).toEqual(['新来']);
  });

  it('第一次读到的内容直接占好位置、只淡入；之后再开合照常推开', () => {
    withAnimations();
    const view = render(<Disclosure open={false} ready={false}>原有的说明</Disclosure>);
    view.rerender(<Disclosure open ready>原有的说明</Disclosure>);
    const region = screen.getByText('原有的说明');
    expect(live().map(({ frames }) => frames)).toEqual([[{ opacity: 0 }, { opacity: 1 }]]);
    expect(region.dataset.moving).toBeUndefined();
    finish();

    view.rerender(<Disclosure open={false} ready>原有的说明</Disclosure>);
    expect(heights(live()[0])).toEqual(['200px', '0px']);
    finish();
    view.rerender(<Disclosure open ready>原有的说明</Disclosure>);
    expect(heights(live()[0])).toEqual(['0px', '200px']);
  });

  it('展开完才报一声：高度还在走、中途收起、挂载时就开着的不报；落在屏幕外不用走的当场报', () => {
    withAnimations();
    const onOpened = vi.fn();
    const block = (open: boolean) => <Disclosure open={open} onOpened={onOpened}>内容</Disclosure>;
    const view = render(block(true));
    view.rerender(block(false));
    finish();
    view.rerender(block(true));
    view.rerender(block(false));
    finish();
    expect(onOpened).not.toHaveBeenCalled();

    view.rerender(block(true));
    expect(onOpened).not.toHaveBeenCalled();
    finish();
    expect(onOpened).toHaveBeenCalledExactlyOnceWith(screen.getByText('内容'));

    view.rerender(block(false));
    finish();
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: window.innerHeight + 10, height: 30 } as DOMRect);
    view.rerender(block(true));
    expect(live()).toHaveLength(0);
    expect(onOpened).toHaveBeenCalledTimes(2);
  });

  it('收着时不计算内容', () => {
    const content = vi.fn(() => '现算');
    const view = render(<Disclosure open={false}>{content}</Disclosure>);
    expect(content).not.toHaveBeenCalled();
    view.rerender(<Disclosure open>{content}</Disclosure>);
    expect(screen.getByText('现算')).toBeInTheDocument();
  });
});

describe('DisclosureNote', () => {
  it('有话才占位置，话说完了带着原文收起', () => {
    withAnimations();
    const view = render(<DisclosureNote role="alert">{''}</DisclosureNote>);
    expect(screen.queryByRole('alert')).toBeNull();
    view.rerender(<DisclosureNote role="alert">没存上</DisclosureNote>);
    expect(screen.getByRole('alert')).toHaveTextContent('没存上');
    finish();
    view.rerender(<DisclosureNote role="alert">{''}</DisclosureNote>);
    expect(screen.getByText('没存上').parentElement).toHaveAttribute('inert');
    finish();
    expect(screen.queryByText('没存上')).toBeNull();
  });
});

describe('DisclosureList', () => {
  const list = (names: string[], ready = true) => (
    <ul>
      <DisclosureList as="li" items={names} idOf={(name) => name} ready={ready}>
        {(name, index) => <span>{`${index + 1} ${name}`}</span>}
      </DisclosureList>
    </ul>
  );
  const rows = () => screen.getAllByRole('listitem', { hidden: true }).map((row) => `${row.textContent}${row.hasAttribute('inert') ? '（收起中）' : ''}`);

  it('没有动画能力时增删直接到位', () => {
    const view = render(list(['甲', '乙']));
    view.rerender(list(['乙', '丙']));
    expect(rows()).toEqual(['1 乙', '2 丙']);
  });

  it('删掉的停在原来的位置、原来的样子收起，新加的推开，其余只换序号', () => {
    withAnimations();
    const view = render(list(['甲', '乙', '丙']));
    expect(live()).toHaveLength(0);

    view.rerender(list(['甲', '丙', '丁']));
    expect(rows()).toEqual(['1 甲', '2 乙（收起中）', '2 丙', '3 丁']);
    expect(live().map((animation) => [animation.target.textContent, ...heights(animation)])).toEqual([['2 乙', '200px', '0px'], ['3 丁', '0px', '200px']]);

    finish();
    expect(rows()).toEqual(['1 甲', '2 丙', '3 丁']);
  });

  it('没收完又加回来，从原处重新打开', () => {
    withAnimations();
    const view = render(list(['甲', '乙']));
    view.rerender(list(['乙']));
    view.rerender(list(['乙', '甲']));
    expect(rows()).toEqual(['1 乙', '2 甲']);
    finish();
    expect(rows()).toEqual(['1 乙', '2 甲']);
  });

  it('第一次读到的名单不当成新加的', () => {
    withAnimations();
    const view = render(list([], false));
    view.rerender(list(['甲', '乙']));
    expect(live()).toHaveLength(0);
    view.rerender(list(['甲', '乙', '丙']));
    expect(live().map((animation) => animation.target.textContent)).toEqual(['3 丙']);
  });
});

describe('DisclosureDetails', () => {
  it('仍是原生 details：收起播完才关上', () => {
    withAnimations();
    const onToggle = vi.fn();
    const { container } = render(<DisclosureDetails summary={(open) => (open ? '收起' : '展开')} onToggle={onToggle}>细节</DisclosureDetails>);
    const details = container.querySelector('details')!;
    const summary = container.querySelector('summary')!;
    fireEvent.click(summary);
    expect(details.open).toBe(true);
    expect(summary).toHaveTextContent('收起');
    finish();

    fireEvent.click(summary);
    expect(details.open).toBe(true);
    expect(details.dataset.open).toBeUndefined();
    finish();
    expect(details.open).toBe(false);
    expect(onToggle.mock.calls).toEqual([[true], [false]]);
  });
});

describe('DisclosureRow', () => {
  const table = (open: string | null) => (
    <div className="tl-drawer-frame">
      <table>
        <tbody>
          {['甲', '乙', '丙'].map((name) => [
            <tr key={name}><td>{name}</td></tr>,
            <DisclosureRow key={`${name}-detail`} open={open === name} colSpan={1}>{() => `${name}的详情`}</DisclosureRow>,
          ])}
        </tbody>
      </table>
    </div>
  );
  const settle = () => act(async () => { await Promise.resolve(); });

  it('没有动画能力时直接插入、移除这一行', () => {
    const view = render(table('甲'));
    expect(screen.getByText('甲的详情')).toBeInTheDocument();
    view.rerender(table(null));
    expect(screen.queryByText('甲的详情')).toBeNull();
  });

  it('展开时下方的行滑到新位置，上方的行不动', async () => {
    withAnimations();
    const view = render(table(null));
    view.rerender(table('乙'));
    await settle();
    const moved = live().filter((animation) => animation.target.tagName === 'TR').map((animation) => animation.target.textContent);
    expect(moved).toEqual(['丙']);
    expect(screen.getByText('乙的详情').closest('tr')).not.toHaveAttribute('inert');
    finish();
    expect(live()).toHaveLength(0);
  });

  it('换一行时两处并成一次移动，收起的那一行播完才移除', async () => {
    withAnimations();
    const view = render(table('甲'));
    view.rerender(table('丙'));
    await settle();
    const closing = screen.getByText('甲的详情').closest('tr')!;
    expect(closing).toHaveAttribute('inert');
    // 同一批动画只登记一次收尾。
    expect(live().filter((animation) => animation.onfinish)).toHaveLength(1);

    finish();
    expect(screen.queryByText('甲的详情')).toBeNull();
    expect(screen.getByText('丙的详情')).toBeInTheDocument();
  });

  it('中途反向从走到的位置接着，不先跳到头', async () => {
    withAnimations();
    const view = render(table(null));
    view.rerender(table('甲'));
    await settle();
    // 内容占 200：开到四分之一时又按了一次。
    live().forEach((animation) => { animation.progress = 0.25; });
    view.rerender(table(null));
    await settle();
    const below = live().filter((animation) => animation.target.textContent === '乙');
    expect(below.map(({ frames }) => frames.map((frame) => frame.transform))).toEqual([['translateY(-150px)', 'translateY(-200px)']]);
  });

  it('收起的那一截在屏幕上方时，拿掉它就少滚同样多，眼前的行不跳', async () => {
    withAnimations();
    const view = render(table('甲'));
    boxes.set(document.documentElement, { top: 0, height: window.innerHeight });
    boxes.set(screen.getByText('甲的详情').closest('tr')!, { top: -150, height: 200 });
    document.documentElement.scrollTop = 500;
    view.rerender(table(null));
    await settle();
    // 看得见的只有下面 50：行只滑 50，上面那 150 等拿掉时用滚动补上。
    const below = live().filter((animation) => animation.target.textContent === '乙');
    expect(below.map(({ frames }) => frames.map((frame) => frame.transform))).toEqual([['translateY(0px)', 'translateY(-50px)']]);
    finish();
    expect(document.documentElement.scrollTop).toBe(350);
    document.documentElement.scrollTop = 0;
  });

  it('整张表卸载时不留下动画', async () => {
    withAnimations();
    const view = render(table(null));
    view.rerender(table('甲'));
    await settle();
    expect(live().length).toBeGreaterThan(0);
    view.unmount();
    expect(live()).toHaveLength(0);
  });
});
