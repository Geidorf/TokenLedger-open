import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLocalStore } from './localStore';

/**
 * 这个原语取代了三份「本机存储 + 订阅者集合 + storage 监听」样板。最容易漏掉的语义是
 * 「其它标签页改了存储要跟着对齐」和「存储坏掉时必须回到默认值而不是打不开」，
 * 两件事都只在真实浏览器里发生，所以在这里用假存储与 StorageEvent 钉住。
 */
type Prefs = { version: 1; order: string[] };

const KEY = 'test:prefs';
const fallback = (): Prefs => ({ version: 1, order: [] });

const createStore = () => createLocalStore<Prefs>({
  key: KEY,
  parse: (raw) => {
    try {
      const value = JSON.parse(raw) as Prefs;
      return Array.isArray(value.order) ? value : null;
    } catch {
      return null;
    }
  },
  fallback,
});

describe('createLocalStore', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('没有存储值时用默认值', () => {
    expect(createStore().getSnapshot()).toEqual({ version: 1, order: [] });
  });

  it('set 写存储并通知订阅者', () => {
    const store = createStore();
    const listener = vi.fn();
    store.subscribe(listener);
    store.set({ version: 1, order: ['a'] });
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toEqual({ version: 1, order: ['a'] });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('订阅返回的函数取消订阅', () => {
    const store = createStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    unsubscribe();
    store.set({ version: 1, order: ['b'] });
    expect(listener).not.toHaveBeenCalled();
  });

  it('其它标签页改动存储后 syncExternal 对齐且不写回', () => {
    const store = createStore();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    window.localStorage.setItem(KEY, JSON.stringify({ version: 1, order: ['other'] }));
    setItem.mockClear();
    store.syncExternal();
    expect(store.getSnapshot().order).toEqual(['other']);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('storage 事件触发对齐，无关键忽略', () => {
    const store = createStore();
    store.subscribe(() => {});
    window.localStorage.setItem(KEY, JSON.stringify({ version: 1, order: ['x'] }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated' }));
    expect(store.getSnapshot().order).toEqual([]);
    window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
    expect(store.getSnapshot().order).toEqual(['x']);
  });

  it('存储内容损坏时回到默认值，不抛出', () => {
    window.localStorage.setItem(KEY, '{not json');
    expect(createStore().getSnapshot()).toEqual({ version: 1, order: [] });
  });

  it('存储拒绝写入时内存值仍然生效', () => {
    const store = createStore();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    expect(() => store.set({ version: 1, order: ['c'] })).not.toThrow();
    expect(store.getSnapshot().order).toEqual(['c']);
  });

  it('clear 删掉存储键并回到默认值', () => {
    const store = createStore();
    store.set({ version: 1, order: ['a'] });
    store.clear();
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(store.getSnapshot()).toEqual({ version: 1, order: [] });
  });
});
