import type { ReactNode } from 'react';
import '../../styles/ledger.css';

export interface LedgerFact {
  key: string;
  label: string;
  value: string;
  title?: string;
}

/**
 * 账目三页的开头：一句结论，下面一行是支撑它的几个数。数字还没读到时先占住这两行的高度。
 * `held` 是换时间段的途中，旧数字退后。
 */
export function LedgerLead({ children, facts = [], note, tip, held, className }: {
  children: ReactNode;
  facts?: readonly LedgerFact[];
  /** 结论之后的一句补充，可带提示按钮。 */
  note?: ReactNode;
  /** 口径说明按钮，排在最后。 */
  tip?: ReactNode;
  held?: boolean;
  className?: string;
}) {
  return (
    <div className="ledger-lead tl-held" data-held={held || undefined} aria-live="polite">
      <p className={`ledger-sentence ${className ?? ''}`}>{children || <span aria-hidden="true">&nbsp;</span>}</p>
      <div className={`ledger-facts ${className ?? ''}`}>
        {note && <span className="ledger-note">{note}</span>}
        {facts.map(({ key, label, value, title }) => (
          <span key={key} className="ledger-fact" title={title}><span>{label}</span><b>{value}</b></span>
        ))}
        {tip}
      </div>
    </div>
  );
}
