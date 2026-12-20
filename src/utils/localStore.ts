// 本机浏览器存储上的可订阅快照。
//
// 这个模式在本仓库重复出现三次（概览布局、概览显示偏好、主题），每次都是一整套
// 「模块级 snapshot + 订阅者集合 + 首次订阅时装 storage 监听 + publish 后通知」：
// 约 40 行样板，其中任何一份漏掉「其它标签页的 storage 事件」都会让两个窗口显示不同的
// 偏好，而这种问题只在同时开两个窗口时才暴露。
//
// 这里不 import React：返回的 `subscribe` 直接交给 `useSyncExternalStore`。放 `utils/`
// 而不是 `hooks/` 是因为它本身不是 hook（也满足「utils 不得依赖 React」的判据）。
//
// 三种语义刻意分开：
//   - `set(next)`：改内存并写入存储，然后通知订阅者；
//   - `syncExternal()`：从存储重读**但不写回**，用于其它标签页改动后的对齐；
//   - 读失败或数据损坏时一律回到 `fallback()`，界面不能因为存储不可用而打不开。

export interface LocalStoreOptions<T> {
  /** localStorage 键。 */
  key: string;
  /** 把存储里的原始字符串解析成值；返回 null 表示「无法使用」，会退回 fallback。 */
  parse: (raw: string) => T | null;
  /** 默认值。每次调用都返回新对象，避免调用方改到共享引用。 */
  fallback: () => T;
}

export interface LocalStore<T> {
  /** 当前快照；同一份值在多次读取间保持引用稳定（`useSyncExternalStore` 要求）。 */
  getSnapshot: () => T;
  subscribe: (listener: () => void) => () => void;
  /** 改值并持久化。 */
  set: (next: T) => void;
  /** 从存储重读并对齐；不写回存储。 */
  syncExternal: () => void;
  /** 清掉存储里的键并回到默认值（「恢复默认」用它，不要写一份默认值进存储）。 */
  clear: () => void;
}

export function createLocalStore<T>({ key, parse, fallback }: LocalStoreOptions<T>): LocalStore<T> {
  const read = (): T => {
    if (typeof window === 'undefined') return fallback();
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === null) return fallback();
      return parse(raw) ?? fallback();
    } catch {
      return fallback();
    }
  };

  let snapshot = read();
  const subscribers = new Set<() => void>();
  let listenersInstalled = false;

  const notify = () => {
    subscribers.forEach((listener) => listener());
  };

  const syncExternal = () => {
    const next = read();
    snapshot = next;
    notify();
  };

  const installListeners = () => {
    if (listenersInstalled || typeof window === 'undefined') return;
    listenersInstalled = true;
    // `event.key === null` 表示整个存储被清空，也要重读。
    window.addEventListener('storage', (event) => {
      if (event.key !== key && event.key !== null) return;
      syncExternal();
    });
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      installListeners();
      subscribers.add(listener);
      return () => {
        subscribers.delete(listener);
      };
    },
    set: (next) => {
      snapshot = next;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(key, JSON.stringify(next));
        } catch {
          // 受限的 WebView 可能拒绝写入：本次会话里新值仍然生效。
        }
      }
      notify();
    },
    syncExternal,
    clear: () => {
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.removeItem(key);
        } catch {
          // 删不掉也不影响本次会话回到默认值。
        }
      }
      snapshot = fallback();
      notify();
    },
  };
}
