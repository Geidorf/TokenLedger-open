import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepFocusThroughLocks } from './keepFocusThroughLocks';

/** 浏览器会把焦点从被锁住的控件丢回 body，jsdom 不会；这里只按浏览器的规则记一份焦点。 */
let active: Element;
let stop: () => void;
const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const observed = () => new Promise((resolve) => setTimeout(resolve, 0));

async function setDisabled(control: HTMLButtonElement | HTMLFieldSetElement, disabled: boolean) {
  control.disabled = disabled;
  await observed();
  if (active.matches(':disabled')) active = document.body;
}

function blur() {
  const left = active;
  active = document.body;
  left.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
}

beforeEach(() => {
  document.body.innerHTML = '<fieldset><button id="save">保存</button></fieldset><button id="other">别处</button>';
  active = document.body;
  vi.spyOn(document, 'activeElement', 'get').mockImplementation(() => active);
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function focus(this: HTMLElement) {
    active = this;
    this.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  });
  stop = keepFocusThroughLocks();
});

afterEach(() => {
  stop();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('keepFocusThroughLocks', () => {
  it.each([
    ['控件自己', () => find<HTMLButtonElement>('#save')],
    ['整组', () => find<HTMLFieldSetElement>('fieldset')],
  ])('%s被锁住又解开后，焦点还在原来的控件上', async (_, target) => {
    find('#save').focus();
    await setDisabled(target(), true);
    expect(active).toBe(document.body);
    await setDisabled(target(), false);
    expect(active).toBe(find('#save'));
  });

  it.each([
    ['移到了别的控件', () => find('#other').focus()],
    ['点了空白处', () => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); }],
  ])('保存期间人已经%s，就不再把焦点拉回来', async (_, moveOn) => {
    find('#save').focus();
    await setDisabled(find<HTMLButtonElement>('#save'), true);
    moveOn();
    const now = active;
    await setDisabled(find<HTMLButtonElement>('#save'), false);
    expect(active).toBe(now);
  });

  it('锁住之前焦点已经离开，解锁不会抢焦点', async () => {
    find('#save').focus();
    blur();
    await setDisabled(find<HTMLButtonElement>('#save'), true);
    await setDisabled(find<HTMLButtonElement>('#save'), false);
    expect(active).toBe(document.body);
  });

  it('解锁时控件已经不在页面上，什么也不做', async () => {
    const save = find<HTMLButtonElement>('#save');
    save.focus();
    await setDisabled(save, true);
    save.remove();
    await setDisabled(save, false);
    expect(active).toBe(document.body);
  });
});
