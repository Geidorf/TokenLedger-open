import { useSyncExternalStore } from 'react';
import type { SessionSort } from '../types';
import { createLocalStore } from '../utils/localStore';

const store = createLocalStore<SessionSort>({
  key: 'tokenledger.sessionSort.v1',
  parse: (raw) => {
    try {
      const value: unknown = JSON.parse(raw);
      return value === 'tokens' || value === 'cost' ? value : null;
    } catch {
      return null;
    }
  },
  fallback: () => 'tokens',
});

/** 会话排行按哪个指标取前若干名；记住上次的选择，排行页与读取它的 hook 共用。 */
export function useSessionSort(): { sort: SessionSort; setSort: (sort: SessionSort) => void } {
  return { sort: useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot), setSort: store.set };
}
