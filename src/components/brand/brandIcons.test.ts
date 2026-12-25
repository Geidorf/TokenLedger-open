import { describe, expect, it } from 'vitest';
import {
  CUSTOM_BRAND_SVGS,
  availableBrandIconIds,
  brandIconHtml,
  brandIconSvg,
  fallbackProviderIconKind,
  resolveBrandIconKey,
  type BrandIconId,
} from './brandIcons';

/**
 * 这份测试存在的理由是一次真实回归：品牌图标目录从 `src/prototypes/brand-icons/` 搬到
 * `src/assets/brand/icons/` 时，`import.meta.glob` 的相对键与查询用的键各自写死，
 * 前者改了、后者没改，于是网关四页的图标全部静默退化成首字母标签——
 * TypeScript 查不出字符串键，现有测试也没有一条覆盖图标。
 *
 * 因此这里断言的是「声明的每个图标键都能取到真实 SVG」，而不是某个具体路径。
 */
const DECLARED_IDS: BrandIconId[] = [
  'anthropic', 'claude-color', 'claudecode-color', 'codex-color', 'cursor', 'deepseek-color',
  'gemini-color', 'geminicli-color', 'groq', 'kimi', 'mistral-color', 'moonshot', 'ollama',
  'openai', 'opencode', 'openrouter', 'qwen-color', 'siliconcloud-color', 'xai', 'zhipu-color',
];

describe('品牌图标登记表', () => {
  it('声明的每个图标键都能解析到真实的 SVG 资产', () => {
    for (const id of DECLARED_IDS) {
      const svg = brandIconSvg(id);
      expect(svg, `缺少图标资产：${id}`).toBeTruthy();
      expect(svg, `图标资产不是 SVG：${id}`).toMatch(/^<svg|^\s*<svg/);
    }
  });

  it('资产目录里没有未被声明的图标（新增的 SVG 必须同时进类型联合）', () => {
    expect(availableBrandIconIds()).toEqual([...DECLARED_IDS].sort());
  });

  it('内联绘制的来源不走文件资产，但同样可渲染', () => {
    for (const id of Object.keys(CUSTOM_BRAND_SVGS)) {
      expect(brandIconSvg(id)).toContain('<svg');
    }
  });

  it('未知键返回 undefined，由调用方决定回退外观', () => {
    expect(brandIconSvg('no-such-vendor')).toBeUndefined();
    expect(brandIconSvg(null)).toBeUndefined();
  });

  it('原始名解析按优先级命中，更具体的写法先赢', () => {
    expect(resolveBrandIconKey(`claude-${['codex', 'bar'].join('')}`)).toBe('claudecode-color');
    expect(resolveBrandIconKey('Claude')).toBe('claudecode-color');
    expect(resolveBrandIconKey('anthropic-claude-consumer')).toBe('claude-color');
    expect(resolveBrandIconKey('openai-codex-local')).toBe('codex-color');
    expect(resolveBrandIconKey('gpt-4.1')).toBe('openai');
    expect(resolveBrandIconKey('google-antigravity-consumer')).toBe('antigravity');
    expect(resolveBrandIconKey('deepseek-color')).toBe('deepseek-color');
    expect(resolveBrandIconKey('  Zhipu  ')).toBe('zhipu-color');
    expect(resolveBrandIconKey('unknown-vendor')).toBeNull();
    expect(resolveBrandIconKey('')).toBeNull();
    expect(resolveBrandIconKey(null)).toBeNull();
  });

  it('兜底图标只看既有命名约定，不看品牌表', () => {
    // `外网` 是用户自建对外来源的命名约定，不是文案；两个组件曾各写一份判定。
    expect(fallbackProviderIconKind('我的外网额度')).toBe('globe');
    expect(fallbackProviderIconKind('本机 Codex')).toBe('network');
    expect(fallbackProviderIconKind('')).toBe('network');
    expect(fallbackProviderIconKind(null)).toBe('network');
  });

  it('解析出的键都能渲染，不会出现「识别成某个来源但画不出图标」', () => {
    for (const rawName of ['claude', 'openai-codex-local', 'gemini-cli', 'qwen', 'trae', 'minimax', 'pi']) {
      const key = resolveBrandIconKey(rawName);
      expect(key, rawName).not.toBeNull();
      expect(brandIconSvg(key), rawName).toBeTruthy();
    }
  });

  it('同一个图标一直给同一个对象，列表重新渲染时不把 SVG 再解析一遍', () => {
    expect(brandIconHtml('kimi')?.__html).toBe(brandIconSvg('kimi'));
    expect(brandIconHtml('kimi')).toBe(brandIconHtml('kimi'));
    expect(brandIconHtml('no-such-vendor')).toBeUndefined();
  });
});
