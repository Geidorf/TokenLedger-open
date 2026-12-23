import type { ModelsDevCandidate } from '../types';
import { t } from '../i18n';
import { isRecord } from './typeGuards';

const PRICE_FIELDS = ['input', 'output', 'cache_input', 'cache_write'] as const;

/** 价格表能不能提交；不能时返回给用户看的原因。 */
export function validatePricesConfig(value: unknown): string | null {
  if (!isRecord(value)) return t('settingsHook.invalid.notObject');

  for (const [model, config] of Object.entries(value)) {
    if (!model.trim()) return t('settingsHook.invalid.emptyModel');
    if (!isRecord(config)) return t('settingsHook.invalid.modelNotObject', { model });

    for (const required of ['input', 'output'] as const) {
      if (typeof config[required] !== 'number' || !Number.isFinite(config[required])) {
        return t('settingsHook.invalid.mustBeNumber', { model, field: required });
      }
    }

    for (const field of PRICE_FIELDS) {
      const fieldValue = config[field];
      if (fieldValue === undefined) continue;
      if (typeof fieldValue !== 'number' || !Number.isFinite(fieldValue) || fieldValue < 0) {
        return t('settingsHook.invalid.mustBeNonNegative', { model, field });
      }
    }
  }

  return null;
}

const finiteOr = (value: unknown, fallback: number) => (
  typeof value === 'number' && Number.isFinite(value) ? value : fallback
);

/**
 * 把 models.dev 的一条候选价并进整张价格表，只改目标型号那一行。
 *
 * 保留 `_meta` 里的 fallback_key：models.dev 缺的缓存价仍按原兜底估算，后端据此在读取时补齐，
 * 覆盖文件只存导入的价格（T10.171）。其余行原样提交，未改动的待核价行由后端跳过。
 */
export function mergeModelsDevPrice(
  table: unknown,
  modelKey: string,
  candidate: ModelsDevCandidate & { input: number; output: number },
  importedAt: string,
): { table: Record<string, unknown>; estimatedFields: string[] } {
  if (!isRecord(table)) throw new Error(t('settingsHook.price.formatInvalid'));
  const current = table[modelKey];
  if (!isRecord(current)) throw new Error(t('settingsHook.price.modelNotFound', { model: modelKey }));

  const currentInput = finiteOr(current.input, candidate.input);
  const estimatedFields: string[] = [];
  if (candidate.cacheInput == null) estimatedFields.push('cache_input');
  if (candidate.cacheWrite == null) estimatedFields.push('cache_write');

  return {
    estimatedFields,
    table: {
      ...table,
      [modelKey]: {
        ...current,
        input: candidate.input,
        output: candidate.output,
        cache_input: candidate.cacheInput ?? finiteOr(current.cache_input, currentInput * 0.1),
        cache_write: candidate.cacheWrite ?? finiteOr(current.cache_write, currentInput * 1.25),
        _meta: {
          ...(isRecord(current._meta) ? current._meta : {}),
          status: 'models_dev_imported',
          price_source: 'models.dev',
          provider_id: candidate.providerId,
          provider_name: candidate.providerName,
          source_model_id: candidate.modelId,
          source_model_name: candidate.modelName,
          source_last_updated: candidate.lastUpdated,
          imported_at: importedAt,
          has_tiered_pricing: candidate.hasTieredPricing,
          estimated_fields: estimatedFields,
        },
      },
    },
  };
}
