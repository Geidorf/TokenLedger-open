import type { QuotaPaceCopy } from '../utils/quotaPace';
import { t } from '../i18n';

const TONES = { danger: 'text-danger', warning: 'text-warning', neutral: 'text-secondary' } as const;

/** 一行速度：前置可见的“预测”标签，文字本身完整表达结论，语气只辅助着色；读屏读规则层给的整句。 */
export function QuotaPaceLine({ copy }: { copy: QuotaPaceCopy }) {
  return (
    <span className={`quota-pace ${TONES[copy.tone]}`} title={[copy.method, copy.interval].filter(Boolean).join(t('quota.pace.join'))}>
      <span className="sr-only">{copy.ariaLabel}</span>
      <span className="badge badge-subtle" aria-hidden="true">{copy.tag}</span>
      <span aria-hidden="true">{copy.text}</span>
    </span>
  );
}
