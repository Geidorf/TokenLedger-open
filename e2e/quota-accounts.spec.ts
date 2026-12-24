import type { Locator } from '@playwright/test';
import type { QuotaProviderEnvelope } from '../src/types';
import { expect, MOCK_NOW, openPage, openWidget, test } from './fixtures';

// 同一来源有两个账号时看得出谁是谁；只有一个账号时仍是短名。

const LONG_ACCOUNT = '华东区平台研发与基础设施联合团队的共享工作账号';

function codex(displayName: string, scope: QuotaProviderEnvelope['scope'], used: number): QuotaProviderEnvelope {
  const observedAt = new Date(Date.parse(MOCK_NOW) - 60_000).toISOString();
  return {
    schemaVersion: 1,
    providerId: 'openai-codex-local',
    displayName,
    scope,
    mode: 'automatic',
    capability: 'stable',
    status: 'ok',
    windows: [{
      providerId: 'openai-codex-local',
      windowId: 'codex:primary',
      windowLabel: '5 小时窗口',
      scope,
      source: 'local-authorized',
      status: 'ok',
      used,
      limit: 100,
      remaining: 100 - used,
      unit: 'percent',
      windowMinutes: 300,
      resetsAt: new Date(Date.parse(MOCK_NOW) + 3_600_000).toISOString(),
      observedAt,
      fetchedAt: observedAt,
      staleAfterSeconds: 3_600,
    }],
  };
}

const TEAM = codex('Codex Team A', 'consumer-subscription', 38);
const LONG = codex(`Codex · ${LONG_ACCOUNT}`, 'api-organization', 85);

/** 名字放不下时截断，不把父容器撑宽。 */
async function expectInside(name: Locator, container: Locator) {
  const inner = (await name.boundingBox())!;
  const outer = (await container.boundingBox())!;
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width + 0.5);
}

for (const width of [640, 1280]) {
  test(`${width}px：两个账号的摘要与额度卡都带后缀，长名截断后悬停能看全`, async ({ page, ipc }) => {
    await page.setViewportSize({ width, height: 860 });
    await ipc.override('get_local_quota_providers', { value: [TEAM, LONG] });
    await openPage(page, 'dashboard');
    const highlights = page.locator('.quota-highlight-provider strong');
    await expect(highlights).toHaveText([`Codex · ${LONG_ACCOUNT}`, 'Codex · Team A']);
    await expect(highlights.first()).toHaveAttribute('title', `Codex · ${LONG_ACCOUNT}`);
    await expectInside(highlights.first(), page.locator('.quota-highlight').first());

    await openPage(page, 'allowances');
    const titles = page.locator('.quota-provider-title strong');
    await expect(titles).toHaveText(['Codex · Team A', `Codex · ${LONG_ACCOUNT}`]);
    await expect(titles.nth(1)).toHaveAttribute('title', new RegExp(`^Codex · ${LONG_ACCOUNT}`));
    await expectInside(titles.nth(1), page.locator('.quota-provider').nth(1));
  });
}

test('只有一个账号时仍写短名', async ({ page, ipc }) => {
  await ipc.override('get_local_quota_providers', { value: [TEAM] });
  await openPage(page, 'dashboard');
  await expect(page.locator('.quota-highlight-provider strong')).toHaveText(['Codex']);
});

test('托盘挂件带后缀且留在窗口内；设置里同一来源只列一次', async ({ page, ipc }) => {
  await ipc.override('get_local_quota_providers', { value: [TEAM, LONG] });
  await page.setViewportSize({ width: 364, height: 414 });
  await openWidget(page);
  const names = page.locator('.wl-qbar-name');
  await expect(names).toHaveText([`Codex · ${LONG_ACCOUNT} 5 小时`, 'Codex · Team A 5 小时']);
  await expect(names.first()).toHaveAttribute('title', new RegExp(LONG_ACCOUNT));
  await expectInside(names.first().locator('.wl-wname-tail'), page.locator('.wl-qbar').first());

  await page.setViewportSize({ width: 1280, height: 860 });
  await openPage(page, 'settings-widget');
  await expect(page.getByRole('combobox', { name: /额度来源/ }).first().getByRole('option', { name: 'Codex' })).toHaveCount(1);
});
