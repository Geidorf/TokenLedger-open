import { expect, it } from 'vitest';
import registry from '../../fixtures/quota-reason-codes-v1/codes.json';
import { FALLBACK_CLI_NAME, quotaReasonLabel } from './quotaDisplay';

it('quota-reason-codes-v1 登记的每个原因码都有文案', () => {
  const codes = [...registry.cloud, ...registry.uploadedAsGeneric, ...registry.localOnly];
  expect(new Set(codes).size).toBe(codes.length);
  for (const code of codes) {
    expect(quotaReasonLabel(code.replace('{bridge}', FALLBACK_CLI_NAME.toLowerCase()), '兜底'), code).not.toBe('兜底');
  }
});
