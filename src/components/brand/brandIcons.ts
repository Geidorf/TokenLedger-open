// 品牌图标登记表：唯一一份「名字 → 图标」的事实。
//
// 此前有两份实现各自 `import.meta.glob` 同一批 SVG，并各自维护「原始名 → 图标键」的映射：
// `src/components/kit.tsx`（网关页与设计页用的 `mw-brand` 版本）与
// `src/components/brand/BrandIcon.tsx`（明细表、工具条、额度面板用的 `tl-brand-badge` 版本）。
// 两份 glob 的相对键不同，图标目录一搬家，其中一份就会静默退化成首字母标签——类型检查和
// 现有测试都发现不了。登记表为此只保留一份资源表，并按**文件名**建索引而不是按相对路径，
// 目录再搬也不会把键搬错。
//
// 这里只做数据与解析，不决定 DOM：两个渲染组件各自的样式类与回退外观保持不变。

/**
 * 用 Vite 的 `import.meta.glob` 把 SVG 以源码字符串收进包。
 *
 * 外面这层 try/catch 是给 esbuild 用的：仓库的契约测试用 esbuild 直接打包 `src/**` 再跑
 * Node，那里没有 Vite 的 glob 变换，调用本身会抛「glob is not a function」；退化成空表后
 * 渲染走首字母回退，测试仍然能跑。浏览器构建里一定走 try 分支。
 *
 * 不能把 `import.meta.glob` 存进变量再调用：Vite/Vitest 只对完整写法做静态替换。
 */
function loadSvgSources(): Record<string, string> {
  try {
    return import.meta.glob('../../assets/brand/icons/*.svg', {
      eager: true,
      query: '?raw',
      import: 'default',
    }) as Record<string, string>;
  } catch {
    return {};
  }
}

const RAW_SVGS = loadSvgSources();

/** 文件名（不含扩展名）→ SVG 源码。按文件名索引，避免 glob 键与查询键各写一份。 */
const SVG_BY_NAME = new Map<string, string>(
  Object.entries(RAW_SVGS).map(([filePath, svg]) => [
    (filePath.split('/').pop() ?? '').replace(/\.svg$/i, ''),
    svg,
  ]),
);

/** 有独立 SVG 资产的品牌图标。 */
export type BrandIconId =
  | 'anthropic' | 'claude-color' | 'claudecode-color' | 'codex-color' | 'cursor' | 'deepseek-color'
  | 'gemini-color' | 'geminicli-color' | 'groq' | 'kimi' | 'mistral-color' | 'moonshot' | 'ollama'
  | 'openai' | 'opencode' | 'openrouter' | 'qwen-color' | 'siliconcloud-color' | 'xai' | 'zhipu-color';

/** 没有独立资产、以内联矢量绘制的来源。 */
export const CUSTOM_BRAND_SVGS: Readonly<Record<string, string>> = {
  antigravity: `<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="tl-agy" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse"><stop stop-color="#60A5FA"/><stop offset="0.55" stop-color="#818CF8"/><stop offset="1" stop-color="#C084FC"/></linearGradient></defs><path d="M12 2.75L14.65 9.35L21.25 12L14.65 14.65L12 21.25L9.35 14.65L2.75 12L9.35 9.35L12 2.75Z" fill="url(#tl-agy)"/><circle cx="12" cy="12" r="2.2" fill="#FFFFFF" fill-opacity="0.92"/></svg>`,
  trae: `<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="tl-trae" x1="4" y1="4" x2="20" y2="20" gradientUnits="userSpaceOnUse"><stop stop-color="#34D399"/><stop offset="1" stop-color="#06B6D4"/></linearGradient></defs><rect x="3.5" y="3.5" width="17" height="17" rx="5" fill="url(#tl-trae)"/><path d="M7.75 9H16.25M12 9V16.25" stroke="#081018" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  minimax: `<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="tl-mm" x1="3" y1="4" x2="21" y2="20" gradientUnits="userSpaceOnUse"><stop stop-color="#FB7185"/><stop offset="1" stop-color="#F97316"/></linearGradient></defs><rect x="3" y="4" width="18" height="16" rx="5" fill="url(#tl-mm)"/><path d="M6.75 15.25V8.75L10.1 13.1L12 10.5L13.9 13.1L17.25 8.75V15.25" stroke="#FFFFFF" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  pi: `<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="tl-pi" x1="4" y1="4" x2="20" y2="20" gradientUnits="userSpaceOnUse"><stop stop-color="#8B5CF6"/><stop offset="1" stop-color="#3B82F6"/></linearGradient></defs><rect x="3.5" y="3.5" width="17" height="17" rx="5" fill="url(#tl-pi)"/><path d="M7.5 9.25H16.5M10.1 9.25V15.75M14.1 9.25V14.4C14.1 15.15 14.65 15.75 15.4 15.75" stroke="#FFFFFF" stroke-width="2.05" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

export type CustomBrandIconId = keyof typeof CUSTOM_BRAND_SVGS;

/** 任意可渲染的图标键。 */
export type BrandIconKey = BrandIconId | CustomBrandIconId;

/** 图标键 → SVG 源码；没有对应资产时返回 undefined，由调用方决定回退外观。 */
export function brandIconSvg(iconKey: BrandIconKey | string | null | undefined): string | undefined {
  if (!iconKey) return undefined;
  return CUSTOM_BRAND_SVGS[iconKey] ?? SVG_BY_NAME.get(iconKey);
}

const HTML_BY_SVG = new Map<string, { __html: string }>();

/**
 * 直接交给 `dangerouslySetInnerHTML` 的写法。React 按对象是否同一个判断要不要重设内容，
 * 所以同一个图标一直给同一个对象，否则每次渲染都把整列的 SVG 重新解析一遍。
 */
export function brandIconHtml(iconKey: BrandIconKey | string | null | undefined): { __html: string } | undefined {
  const svg = brandIconSvg(iconKey);
  if (!svg) return undefined;
  let html = HTML_BY_SVG.get(svg);
  if (!html) HTML_BY_SVG.set(svg, html = { __html: svg });
  return html;
}

/** 现有资产里的全部图标键，供资产一致性测试使用。 */
export function availableBrandIconIds(): string[] {
  return [...SVG_BY_NAME.keys()].sort();
}

/**
 * 没有品牌图标的来源用什么兜底图标。
 *
 * `外网` 是既有的供应商命名约定（用户自建的对外来源），**不是显示文案**——它匹配的是已经
 * 存在的 provider 名，翻译或改写都会让判定失效。这条规则此前在 `QuotaHighlights` 与
 * `QuotaPanel` 里各写一份，改一处就会让两处图标不一致。
 */
export function fallbackProviderIconKind(name?: string | null): 'globe' | 'network' {
  return name && name.includes('外网') ? 'globe' : 'network';
}

/**
 * 把来源的原始名（供应商 id、模型名、Agent 名）解析成图标键。
 *
 * 顺序即优先级：先判更具体的写法（`claude-code` 先于 `claude`），避免更具体的连写名
 * 被更宽的规则抢先命中。
 */
export function resolveBrandIconKey(rawName?: string | null): BrandIconKey | null {
  if (!rawName) return null;
  const key = rawName.trim().toLowerCase();
  if (!key) return null;

  if (key.includes('claudecode') || key.includes('claude-code') || key.includes('claude_code') || key === 'claude') {
    return 'claudecode-color';
  }
  if (key.includes('anthropic') || key.startsWith('claude-')) return 'claude-color';
  if (key.includes('codex')) return 'codex-color';
  if (key.includes('openai') || key.startsWith('gpt-') || key.startsWith('o1') || key.startsWith('o3') || key.startsWith('o4')) return 'openai';
  if (key.includes('antigravity') || key === 'agy' || key.includes('google-antigravity')) return 'antigravity';
  if (key.includes('geminicli') || key.includes('gemini-cli') || key.includes('gemini_cli')) return 'geminicli-color';
  if (key.includes('gemini') || key.includes('google')) return 'gemini-color';
  if (key.includes('deepseek')) return 'deepseek-color';
  if (key.includes('cursor')) return 'cursor';
  if (key.includes('kimi')) return 'kimi';
  if (key.includes('moonshot')) return 'moonshot';
  if (key.includes('qwen') || key.includes('tongyi') || key.includes('dashscope')) return 'qwen-color';
  if (key.includes('zhipu') || key.includes('glm') || key.includes('chatglm')) return 'zhipu-color';
  if (key.includes('openrouter')) return 'openrouter';
  if (key.includes('opencode') || key.includes('open-code')) return 'opencode';
  if (key.includes('mistral') || key.includes('codestral')) return 'mistral-color';
  if (key.includes('groq')) return 'groq';
  if (key.includes('ollama')) return 'ollama';
  if (key.includes('silicon') || key.includes('siliconflow') || key.includes('siliconcloud')) return 'siliconcloud-color';
  if (key.includes('xai') || key.includes('grok')) return 'xai';
  if (key.includes('trae')) return 'trae';
  if (key.includes('minimax') || key.includes('abab')) return 'minimax';
  if (key === 'pi' || key.includes('pi-coding') || key.includes('pi_agent')) return 'pi';
  return null;
}
