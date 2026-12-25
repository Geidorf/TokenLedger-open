// 手填的数字（金额、数量）怎么读：全应用只有这一份规则。
//
// 不按界面语言猜小数点：同一台电脑上的人可能照德式、法式或英式习惯写。能从写法本身确定的直接读；
// 「1.500」「1,500」这类两种读法都通的，按千位读并标出 `ambiguous`，由界面在保存前把读出来的数写给用户看。

export interface NumberInput {
  value: number;
  /** 唯一一个点或逗号后面正好三位：可能是千位，也可能是小数。 */
  ambiguous: boolean;
}

/** 千位分组：首组 1–3 位，末组 3 位，中间 2–3 位（含印度式 1,00,000）。 */
function isGrouped(text: string, separator: string): boolean {
  return /^\d{1,3}(?: \d{2,3})* \d{3}$/.test(text.split(separator).join(' '));
}

/** 读不懂（空、混乱的分隔、字母、别的币种）时返回 null；正负与范围由调用方判断。 */
export function parseNumberInput(raw: string): NumberInput | null {
  // NFKC 把全角数字、全角标点与不换行空格折成常规写法；「。」是中文输入法下按出来的小数点。
  let text = raw.normalize('NFKC').replace(/。/g, '.').replace(/[−–]/g, '-').trim();
  const sign = /^[+-]/.exec(text)?.[0] === '-' ? -1 : 1;
  text = text.replace(/^[+-]\s*/, '');
  // 空格与撇号只可能是千位分隔（法式 1 500、瑞士式 1'500）。
  if (/[\s'’]/.test(text)) {
    const [, head, tail = ''] = /^(.*?)(?:[.,](\d*))?$/.exec(text.replace(/[\s'’]/g, ' ')) as RegExpExecArray;
    return isGrouped(head, ' ') ? { value: sign * Number(`${head.replace(/ /g, '')}.${tail}`), ambiguous: false } : null;
  }
  if (!/^[\d.,]*\d[\d.,]*$/.test(text)) return null;
  const lastDot = text.lastIndexOf('.');
  const lastComma = text.lastIndexOf(',');
  if (lastDot < 0 && lastComma < 0) return { value: sign * Number(text), ambiguous: false };
  const separator = lastDot > lastComma ? '.' : ',';
  const at = Math.max(lastDot, lastComma);
  const head = text.slice(0, at);
  const tail = text.slice(at + 1);
  // 两种符号都有：靠后的是小数点，靠前的是千位。
  if (lastDot >= 0 && lastComma >= 0) {
    if (!isGrouped(head, separator === '.' ? ',' : '.')) return null;
    return { value: sign * Number(`${head.replace(/[.,]/g, '')}.${tail}`), ambiguous: false };
  }
  // 同一个符号出现多次：只能是千位。
  if (head.includes(separator)) {
    return isGrouped(text, separator) ? { value: sign * Number(text.split(separator).join('')), ambiguous: false } : null;
  }
  // 只出现一次，且像一组千位：「0.500」「1234.500」不像，仍是小数。
  if (isGrouped(text, separator) && !head.startsWith('0')) {
    return { value: sign * Number(head + tail), ambiguous: true };
  }
  return { value: sign * Number(`${head}.${tail}`), ambiguous: false };
}

/** 把数字写回输入框：不带千位；小数恰好三位时补一个 0，免得再读回来时被当成千位。 */
export function numberInputText(value: number): string {
  const text = value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 });
  return /\.\d{3}$/.test(text) ? `${text}0` : text;
}
