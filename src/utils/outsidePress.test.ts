import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchOutsidePress } from './outsidePress';

describe('watchOutsidePress', () => {
  let stop: () => void;
  let busy: boolean;
  const onPress = vi.fn();
  const onFocus = vi.fn();
  const fire = (id: string, type: string) => document.getElementById(id)!.dispatchEvent(new Event(type, { bubbles: true }));

  beforeEach(() => {
    vi.useFakeTimers();
    busy = false;
    document.body.innerHTML = '<section id="section"><div id="group"><button id="inside"></button></div><button id="outside"></button></section>';
    stop = watchOutsidePress({ group: () => document.getElementById('group'), isBusy: () => busy, onPress, onFocus });
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('在组外按下或聚焦时通知；摘除后不再通知', () => {
    fire('outside', 'pointerdown');
    expect(onPress).toHaveBeenCalledWith(document.getElementById('outside'));
    fire('outside', 'focusin');
    expect(onFocus).toHaveBeenCalledTimes(1);
    stop();
    fire('outside', 'mousedown');
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('WebKit 点组内按钮时 focusin 落到祖先：同一次按下里忽略，之后恢复', () => {
    fire('inside', 'pointerdown');
    fire('section', 'focusin');
    expect(onPress).not.toHaveBeenCalled();
    expect(onFocus).not.toHaveBeenCalled();
    vi.runAllTimers();
    fire('section', 'focusin');
    expect(onFocus).toHaveBeenCalledTimes(1);
  });

  it('操作进行中不收起', () => {
    busy = true;
    fire('outside', 'pointerdown');
    fire('outside', 'focusin');
    expect(onPress).not.toHaveBeenCalled();
    expect(onFocus).not.toHaveBeenCalled();
  });
});
