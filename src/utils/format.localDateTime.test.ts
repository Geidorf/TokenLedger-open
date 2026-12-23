import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLangPreference } from '../i18n';
import { formatLocalDateTime, localeForLang } from './format';

// 时间戳本地化的「逐字不变」证明：本文件把重构前各调用点的实现原样抄成参照实现
// （oracle），在同一进程、同一时区里与新实现逐字符对比。这样用例不依赖运行机器
// 的时区（期望值由 Intl 现算，而不是写死 `10/06 16:05`），也仍然钉住「差一秒/
// 少一个零/多一个空格」这类差异：改任何一个预设的选项、丢掉 weekday 补空格、
// 或者把 en 的 AM/PM 换成 24 小时制，这里都会红。
//
// 参照实现取自重构前：LogsTable.formatTimestamp、EntityDashboardModal.formatDateTime、
// quotaDisplay.formatReset 的绝对时间分支、quotaDisplay.observedTime、
// quotaSourceView.formatSourceAsOf、format.ts 的旧 formatLocalDateTime。

type Lang = 'zh' | 'en';

afterEach(() => setLangPreference('zh'));

const INSTANTS = [
  '2026-10-06T08:05:07.000Z', // 常规
  '2026-01-01T00:00:00.000Z', // 跨年 + 本地 08:00
  '2026-12-31T16:30:00.000Z', // 本地 00:30（当天最早的一段）
  '2026-03-29T01:30:00.000Z', // 欧洲 DST 切换日
  '2026-11-01T06:45:09.123Z', // 美洲 DST 切换日 + 毫秒
  '2024-02-29T12:00:00Z', // 闰日
  '2026-06-15T23:59:59.999Z', // 本地 07:59（跨日边界）
];

// —— 重构前的实现（逐字抄写，只把 lang 变成显式参数）——
function logsTableOld(value: string, lang: Lang): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).format(date);
}

function entityDashboardOld(value: string | null | undefined, lang: Lang): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

function resetAbsoluteOld(date: Date, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'zh-CN', {
    weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(date).replace(/^(周.)/, '$1 ');
}

function observedOld(date: Date, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

function sourceAsOfOld(observedAt: string, lang: Lang): string {
  const date = new Date(observedAt);
  if (Number.isNaN(date.getTime())) return observedAt;
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(date);
}

function fullOld(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '时间未知';
  return date.toLocaleString('zh-CN', {
    year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

describe('formatLocalDateTime 与重构前各调用点逐字相同', () => {
  // 必须放在文件第一个：它依赖 format.ts 模块级缓存尚未被其它用例预热。
  it('同一 locale + 预设只构造一次 Intl.DateTimeFormat，换 locale 才新建', async () => {
    vi.resetModules();
    const fresh = await import('./format');
    const Original = Intl.DateTimeFormat;
    let constructed = 0;
    const spy = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (
      this: unknown,
      locale?: string | string[],
      options?: Intl.DateTimeFormatOptions,
    ) {
      constructed += 1;
      return new Original(locale, options);
    } as unknown as typeof Intl.DateTimeFormat);
    try {
      fresh.formatLocalDateTime(INSTANTS[0], 'zh', 'compact');
      const afterWarmup = constructed;
      expect(afterWarmup).toBe(1);
      fresh.formatLocalDateTime(INSTANTS[1], 'zh', 'compact');
      fresh.formatLocalDateTime(INSTANTS[2], 'zh', 'compact');
      expect(constructed).toBe(afterWarmup);
      fresh.formatLocalDateTime(INSTANTS[0], 'en', 'compact');
      expect(constructed).toBe(afterWarmup + 1);
      fresh.formatLocalDateTime(INSTANTS[1], 'en', 'compact');
      expect(constructed).toBe(afterWarmup + 1);
    } finally {
      spy.mockRestore();
    }
  });

  it('full（设置页 / 简报 / 价目表 / 统计完成时间）：中文界面与原来逐字相同', () => {
    for (const iso of INSTANTS) expect(formatLocalDateTime(iso)).toBe(fullOld(iso));
  });

  it('不传语言时跟随界面语言，英文界面不出现中式日期与「时间未知」', () => {
    setLangPreference('en');
    for (const iso of INSTANTS) expect(formatLocalDateTime(iso)).toBe(formatLocalDateTime(iso, 'en'));
    expect(formatLocalDateTime(INSTANTS[0])).not.toBe(fullOld(INSTANTS[0]));
    expect(formatLocalDateTime('not-a-date')).toBe('Time unknown');
  });

  it('compact（明细表行时间）：两列共用同一个串，含秒', () => {
    for (const lang of ['zh', 'en'] as const) {
      for (const iso of INSTANTS) expect(formatLocalDateTime(iso, lang, 'compact', iso)).toBe(logsTableOld(iso, lang));
    }
  });

  it('minute（实体面板首次/最近出现）：带年份、不带秒', () => {
    for (const lang of ['zh', 'en'] as const) {
      for (const iso of INSTANTS) expect(formatLocalDateTime(iso, lang, 'minute', iso)).toBe(entityDashboardOld(iso, lang));
    }
  });

  it('weekdayTime（额度重置的绝对时间）：zh 的星期后补一个空格，en 不加', () => {
    for (const lang of ['zh', 'en'] as const) {
      for (const iso of INSTANTS) {
        const date = new Date(iso);
        expect(formatLocalDateTime(date, lang, 'weekdayTime')).toBe(resetAbsoluteOld(date, lang));
      }
    }
    // 钉住那条正则真的还在起作用：zh 的 Intl 输出本身没有空格。
    const date = new Date(INSTANTS[0]);
    expect(new Intl.DateTimeFormat('zh-CN', { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(date))
      .toBe(formatLocalDateTime(date, 'zh', 'weekdayTime').replace(' ', ''));
  });

  it('monthDayTime（额度读数时间）：en 保留 AM/PM，与 asOf 的 24 小时制不同', () => {
    for (const lang of ['zh', 'en'] as const) {
      for (const iso of INSTANTS) {
        expect(formatLocalDateTime(new Date(iso), lang, 'monthDayTime')).toBe(observedOld(new Date(iso), lang));
      }
    }
    const iso = INSTANTS[0];
    expect(formatLocalDateTime(iso, 'en', 'monthDayTime')).toBe(observedOld(new Date(iso), 'en'));
    expect(formatLocalDateTime(iso, 'en', 'monthDayTime24')).toBe(sourceAsOfOld(iso, 'en'));
    expect(formatLocalDateTime(iso, 'en', 'monthDayTime')).not.toBe(formatLocalDateTime(iso, 'en', 'monthDayTime24'));
  });

  it('monthDayTime24（额度来源「截至」）：24 小时制', () => {
    for (const lang of ['zh', 'en'] as const) {
      for (const iso of INSTANTS) expect(formatLocalDateTime(iso, lang, 'monthDayTime24', iso)).toBe(sourceAsOfOld(iso, lang));
    }
  });

  it('解析失败：缺省「时间未知」，调用方可以要求回显原始串', () => {
    for (const bad of ['not-a-date', '']) {
      expect(formatLocalDateTime(bad)).toBe('时间未知');
      expect(formatLocalDateTime(bad, 'en', 'compact')).toBe('Time unknown');
      expect(formatLocalDateTime(bad, 'zh', 'compact', bad)).toBe(bad);
      expect(formatLocalDateTime(bad, 'zh', 'monthDayTime24', bad)).toBe(bad);
    }
    // 空串在实体面板里是「没有这个时间」，不是「时间未知」。
    expect(formatLocalDateTime('', 'zh', 'minute', '')).toBe('');
  });

  it('locale 只由语言决定', () => {
    expect(localeForLang('zh')).toBe('zh-CN');
    expect(localeForLang('en')).toBe('en-US');
  });
});
