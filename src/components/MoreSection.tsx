import { useId, useSyncExternalStore, type ReactNode } from 'react';
import { createLocalStore } from '../utils/localStore';
import { Disclosure, DisclosureChevron } from './Disclosure';
import '../styles/moreSection.css';

/** 一处「更多分析」开着还是收着，记在这台电脑上；每页一份，默认收着。 */
export function createMoreState(key: string): () => [boolean, (open: boolean) => void] {
  const store = createLocalStore<boolean>({
    key,
    parse: (raw) => (raw === 'true' || raw === 'false' ? raw === 'true' : null),
    fallback: () => false,
  });
  return () => [useSyncExternalStore(store.subscribe, store.getSnapshot), store.set];
}

/** 每天不一定要看的都收在这一块里，标题旁写着里面有什么。 */
export function MoreSection({ open, onOpenChange, label, hint, className = '', children }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  hint: string;
  className?: string;
  children: () => ReactNode;
}) {
  const id = useId();
  return (
    <section className={`more-section ${className}`.trim()} aria-label={label}>
      <button type="button" className="more-toggle" aria-expanded={open} aria-controls={id} onClick={() => onOpenChange(!open)}>
        <DisclosureChevron open={open} />
        <span>{label}</span>
        <small>{hint}</small>
      </button>
      <Disclosure id={id} open={open}>{children}</Disclosure>
    </section>
  );
}
