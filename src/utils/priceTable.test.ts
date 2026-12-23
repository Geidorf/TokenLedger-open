import { describe, expect, it } from 'vitest';
import type { ModelsDevCandidate } from '../types';
import { mergeModelsDevPrice, validatePricesConfig } from './priceTable';

const candidate: ModelsDevCandidate & { input: number; output: number } = {
  providerId: 'example', providerName: 'Example', modelId: 'model-y', modelName: 'Model Y',
  input: 0.4, output: 1.6, cacheInput: null, cacheWrite: null, lastUpdated: '2026-09-01', status: null,
  hasTieredPricing: true, importable: true, matchReason: 'exact',
};
const importedAt = '2026-10-01T00:00:00.000Z';
const merge = (table: unknown, overrides: Partial<ModelsDevCandidate> = {}) => (
  mergeModelsDevPrice(table, 'model-y', { ...candidate, ...overrides } as typeof candidate, importedAt)
);
const row = (table: Record<string, unknown>) => table['model-y'] as Record<string, unknown>;

describe('mergeModelsDevPrice', () => {
  it('缺的缓存价沿用原行，原行也没有时按原输入价估算；其余行与原表不动', () => {
    const other = { input: 9, output: 9 };
    const table = { 'model-x': other, 'model-y': { input: 2, output: 4, cache_input: 0.3, _meta: { fallback_key: 'agent' } } };
    const before = structuredClone(table);
    const merged = merge(table);
    expect(merged.estimatedFields).toEqual(['cache_input', 'cache_write']);
    expect(row(merged.table)).toMatchObject({ input: 0.4, output: 1.6, cache_input: 0.3, cache_write: 2.5 });
    expect(row(merged.table)._meta).toEqual({
      fallback_key: 'agent', status: 'models_dev_imported', price_source: 'models.dev',
      provider_id: 'example', provider_name: 'Example', source_model_id: 'model-y', source_model_name: 'Model Y',
      source_last_updated: '2026-09-01', imported_at: importedAt, has_tiered_pricing: true,
      estimated_fields: ['cache_input', 'cache_write'],
    });
    expect(merged.table['model-x']).toBe(other);
    expect(table).toEqual(before);
  });

  it('候选价带了缓存价就用候选价，0 也算带了', () => {
    const merged = merge({ 'model-y': { input: 2, output: 4, cache_input: 0.3 } }, { cacheInput: 0, cacheWrite: 0.7 });
    expect(merged.estimatedFields).toEqual([]);
    expect(row(merged.table)).toMatchObject({ cache_input: 0, cache_write: 0.7 });
  });

  it('原行没有可用的输入价时按候选输入价估算', () => {
    expect(row(merge({ 'model-y': {} }).table)).toMatchObject({ cache_input: 0.4 * 0.1, cache_write: 0.4 * 1.25 });
  });

  it('表不是对象、或没有这个型号时报错', () => {
    expect(() => merge([])).toThrow();
    expect(() => merge({ other: {} })).toThrow('model-y');
  });
});

describe('validatePricesConfig', () => {
  it.each([
    [{ m: { input: 1, output: 2 } }, true],
    [{ m: { input: 1, output: 2, cache_input: 0 } }, true],
    [null, false],
    [{ ' ': { input: 1, output: 2 } }, false],
    [{ m: 3 }, false],
    [{ m: { input: 1 } }, false],
    [{ m: { input: 1, output: 2, cache_write: -1 } }, false],
  ])('%j → %s', (table, valid) => {
    expect(validatePricesConfig(table) === null).toBe(valid);
  });
});
