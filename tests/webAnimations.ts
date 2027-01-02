/** 用例里播出的一段 Web Animation。 */
export interface PlayedAnimation {
  target: Element;
  frames: Keyframe[];
  timing: KeyframeAnimationOptions;
  cancelled: boolean;
  progress: number;
  playState: 'running' | 'paused';
  onfinish: (() => void) | null;
}

const animatable = Element.prototype as { animate?: unknown };
const TOKENS = {
  '--motion-pop': '150ms', '--motion-indicator': '200ms', '--ease-out-quart': 'ease-out', '--ease-out-expo': 'ease-out',
};

/**
 * jsdom 没有 Web Animations，也读不到样式表里的时长：补上最小的一套，时间由用例推进。
 * 用完在 `afterEach` 里 `restore()`。
 */
export function stubWebAnimations() {
  let played: PlayedAnimation[] = [];
  return {
    install() {
      for (const [name, value] of Object.entries(TOKENS)) document.documentElement.style.setProperty(name, value);
      animatable.animate = function animate(this: Element, frames: Keyframe[], timing: KeyframeAnimationOptions) {
        const entry: PlayedAnimation = { target: this, frames, timing, cancelled: false, progress: 0, playState: 'running', onfinish: null };
        played.push(entry);
        return Object.assign(entry, {
          cancel: () => { entry.cancelled = true; },
          pause: () => { entry.playState = 'paused'; },
          play: () => { entry.playState = 'running'; },
          effect: { getComputedTiming: () => ({ progress: entry.progress }) },
        });
      };
    },
    /** 播过的全部，含已经取消的。 */
    all: () => played,
    /** 还没有取消的。 */
    live: () => played.filter((animation) => !animation.cancelled),
    /** 让还在播的都到头。 */
    finish: () => { for (const animation of played.filter((item) => !item.cancelled)) animation.onfinish?.(); },
    restore() {
      played = [];
      delete animatable.animate;
      document.documentElement.removeAttribute('style');
    },
  };
}
