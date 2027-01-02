import type { RangeKey, Tab, ThemeMode } from '../types';
import { t, type MessageKey } from '../i18n';
import { rangeDisplayName } from '../utils/rangeDisplay';
import { SETTINGS_DESTINATIONS } from '../utils/settingsNavigation';
import { ACCESS_PAGES, LEDGER_PAGES } from '../utils/usageNavigation';
import type { PaletteCommand } from './CommandPalette';

interface CommandContext {
  modelAccessEnabled: boolean;
  cloudConfigured: boolean;
  /** 锁屏壁纸只有 Windows 有。 */
  lockscreen: boolean;
  openTab: (tab: Tab) => void;
  openSettings: (anchor: string) => void;
  changeRange: (range: RangeKey) => void;
  scan: () => void;
  sync: () => void;
  wallpaper: (target: 'desktop' | 'lockscreen') => void;
  setTheme: (mode: ThemeMode) => void;
  share: () => void;
}

const RANGES: RangeKey[] = ['today', 'week', 'month', 'year', 'all'];
const THEMES: [ThemeMode, MessageKey][] = [
  ['auto', 'header.theme.auto'], ['light', 'header.theme.light'], ['dark', 'header.theme.dark'],
];

/** 「搜索或跳转」里有什么。改过名字的页面仍能用旧名字找到；此刻用不上的不列。 */
export function appCommands(context: CommandContext): PaletteCommand[] {
  const page = (tab: Tab, label: string, hint: string, terms?: string): PaletteCommand => ({
    id: `page-${tab}`, label, hint, terms, run: () => context.openTab(tab),
  });
  const action = (id: string, label: string, run: () => void, terms?: string): PaletteCommand => ({
    id, label, hint: t('palette.kind.action'), terms, run,
  });
  const ledger = t('shell.nav.ledger');
  const access = t('shell.nav.access');
  return [
    page('dashboard', t('shell.nav.overview'), t('palette.kind.page'), t('palette.terms.overview')),
    page('allowances', t('shell.nav.allowances'), t('palette.kind.page'), t('palette.terms.allowances')),
    ...LEDGER_PAGES.map(({ tab, label }) => page(tab, label, ledger, t('palette.terms.ledger'))),
    ...(context.modelAccessEnabled ? [
      ...ACCESS_PAGES.map(({ tab, label }) => page(tab, label, access, t('palette.terms.access'))),
      page('gatewaylog', t('workspace.gatewaylog.title'), access, t('palette.terms.access')),
    ] : []),
    action('scan', t('shell.scan.aria'), context.scan, t('palette.terms.scan')),
    ...(context.cloudConfigured ? [action('sync', t('shell.sync.now'), context.sync)] : []),
    action('share', t('palette.share'), context.share, t('palette.terms.share')),
    action('wallpaper', t('shell.wallpaper.desktop'), () => context.wallpaper('desktop')),
    ...(context.lockscreen ? [action('lockscreen', t('shell.wallpaper.lockscreen'), () => context.wallpaper('lockscreen'))] : []),
    ...RANGES.map((range): PaletteCommand => ({
      id: `range-${range}`, label: t('palette.range', { range: rangeDisplayName(range) }), hint: t('palette.kind.range'), run: () => context.changeRange(range),
    })),
    ...THEMES.map(([mode, key]) => action(`theme-${mode}`, t('header.theme.current', { mode: t(key) }), () => context.setTheme(mode), t('header.theme.menu'))),
    ...SETTINGS_DESTINATIONS.map((item): PaletteCommand => ({
      id: item.id,
      label: t(item.labelKey),
      hint: t('palette.kind.settings'),
      terms: [t(item.descriptionKey), ...item.keywords, ...item.itemKeys.map((key) => t(key)), ...(item.extraTerms ?? []), item.searchTermsKey ? t(item.searchTermsKey) : ''].join(' '),
      run: () => context.openSettings(item.id),
    })),
  ];
}
