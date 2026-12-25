import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playLeave, snapshotForLeave } from './exitGhost';
import { MOTION_EXIT_FALLBACK_MS } from './motion';

// jsdom 没有动画引擎（Element.getAnimations 不存在），正好对应「不支持就不留副本」那条分支；
// 其余用例补上这个方法，模拟真实浏览器。
function withAnimationEngine() {
  Object.defineProperty(Element.prototype, 'getAnimations', { configurable: true, value: () => [] });
}

function mount(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body.firstElementChild as HTMLElement;
}

function reducedMotion(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: matches && query.includes('reduce'), addEventListener() {}, removeEventListener() {} }));
}

describe('退出动效的副本（评审 V1）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    reducedMotion(false);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
    document.body.innerHTML = '';
  });

  it('没有动画引擎的环境不留副本', () => {
    const node = mount('<div class="toast">已保存</div>');
    expect(snapshotForLeave(node, node.parentNode, null)).toBeNull();
  });

  it('「减少动态效果」时不留副本，节点直接消失', () => {
    withAnimationEngine();
    reducedMotion(true);
    const node = mount('<div class="toast">已保存</div>');
    expect(snapshotForLeave(node, node.parentNode, null)).toBeNull();
  });

  it('副本留在原位、不可操作、不带 id，动效结束即移除', () => {
    withAnimationEngine();
    const node = mount('<div class="modal-overlay" id="overlay"><section class="modal-content" role="dialog"><h2 id="title">标题</h2><button>确定</button></section></div><p id="after">后面</p>');
    const snapshot = snapshotForLeave(node, node.parentNode, node.nextSibling)!;
    node.remove();
    playLeave(snapshot);

    const ghost = document.querySelector<HTMLElement>('[data-leaving]')!;
    expect(ghost).not.toBe(node);
    expect(ghost.nextElementSibling?.id).toBe('after');
    expect(ghost).toHaveAttribute('aria-hidden', 'true');
    expect(ghost).toHaveAttribute('inert');
    expect(ghost.id).toBe('');
    expect(ghost.querySelector('[id]')).toBeNull();
    expect(ghost).toHaveTextContent('标题');

    // 子元素自己的动画结束不算；副本本身的结束才移除。
    ghost.querySelector('section')!.dispatchEvent(new Event('animationend', { bubbles: true }));
    expect(document.querySelector('[data-leaving]')).not.toBeNull();
    ghost.dispatchEvent(new Event('animationend'));
    expect(document.querySelector('[data-leaving]')).toBeNull();
  });

  it('没有收到 animationend 时由兜底定时器移除，不留残影', () => {
    withAnimationEngine();
    const node = mount('<div class="toast">已保存</div>');
    const snapshot = snapshotForLeave(node, node.parentNode, null)!;
    node.remove();
    playLeave(snapshot);
    expect(document.querySelectorAll('[data-leaving]')).toHaveLength(1);
    vi.advanceTimersByTime(MOTION_EXIT_FALLBACK_MS - 1);
    expect(document.querySelectorAll('[data-leaving]')).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(document.querySelectorAll('[data-leaving]')).toHaveLength(0);
  });

  it('入场还没播完就关：副本从当时的透明度与位移接着走', () => {
    withAnimationEngine();
    const node = mount('<div class="toast" style="opacity: 0.4; transform: translateY(6px)">已保存</div>');
    const snapshot = snapshotForLeave(node, node.parentNode, null)!;
    expect(snapshot.ghost.style.getPropertyValue('--tl-leave-opacity')).toBe('0.4');
    expect(snapshot.ghost.style.getPropertyValue('--tl-leave-transform')).toBe('translateY(6px)');
  });

  it('里面还没动完的部分停在此刻的样子，不在淡出途中跳到终态', () => {
    class RunningEffect {
      constructor(readonly target: Element, private readonly frames: object[], readonly pseudoElement: string | null = null) {}
      getKeyframes() { return this.frames; }
    }
    vi.stubGlobal('KeyframeEffect', RunningEffect);
    const node = mount('<div class="modal-overlay"><section class="modal-content"><button disabled>删除</button><p>说明</p></section></div>');
    const button = node.querySelector('button')!;
    const running = [
      { effect: new RunningEffect(button, [{ offset: 0, easing: 'linear', composite: 'auto', opacity: '1' }, { offset: 1, opacity: '0.5' }]) },
      { effect: new RunningEffect(button, [{ backgroundColor: 'red' }], '::before') },
    ];
    Object.defineProperty(Element.prototype, 'getAnimations', { configurable: true, value: () => running });
    const read = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
      const style = read(element);
      if (element === button) style.opacity = '0.93';
      return style;
    });
    const { ghost } = snapshotForLeave(node, node.parentNode, null)!;
    expect(ghost.querySelector('button')!.style.opacity).toBe('0.93');
    expect(ghost.querySelector('button')!.style.backgroundColor).toBe('');
    expect(ghost.querySelector('p')).not.toHaveAttribute('style');
  });

  it('副本不再算一层弹窗，下面那层当场就能接着操作', () => {
    withAnimationEngine();
    const node = mount('<div class="modal-overlay" data-gateway-modal><section class="modal-content" role="dialog" aria-modal="true">确认</section></div>');
    const { ghost } = snapshotForLeave(node, node.parentNode, null)!;
    expect(ghost.querySelector('[aria-modal]')).toBeNull();
    // 样式仍按原来的标记取，画面不变。
    expect(ghost).toHaveAttribute('data-gateway-modal');
  });

  it('容器已经不在文档里时不放副本', () => {
    withAnimationEngine();
    const node = mount('<div id="host"><div class="toast">已保存</div></div>').firstElementChild as HTMLElement;
    const host = node.parentNode!;
    const snapshot = snapshotForLeave(node, host, null)!;
    (host as HTMLElement).remove();
    playLeave(snapshot);
    expect(document.querySelector('[data-leaving]')).toBeNull();
  });
});
