import type { Page } from '@playwright/test';
import { expandOverview, expandSessions, expect, expectNoHorizontalOverflow, openPage, test } from './fixtures';

// 英文界面：已迁到文案表（src/i18n）的页面在 English 下整段换成英文，选择记在本机。
// 地址里的 `?lang=en` 与设置里选 English 等价；`?fresh=1` 的含义见 onboarding.spec.ts。
// 额度来源名是用户自己起的名字（预览数据里是中文），原样显示，不算漏翻。
async function reportTextWithoutQuotaNames(page: Page): Promise<string> {
  return page.locator('.period-report').evaluate((root) => {
    const copy = root.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('.report-quotas .report-rank-name').forEach((node) => node.remove());
    return copy.textContent ?? '';
  });
}

test.describe('英文界面', () => {
  test('新电脑首次使用：读取进度与引导整份是英文，读数按英文格式', async ({ page, ipc }) => {
    await ipc.hold('refresh_scan');
    await openPage(page, 'dashboard', '?fresh=1&lang=en');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    const reading = page.getByRole('status', { name: 'Reading local logs' });
    await expect(reading.getByRole('heading', { name: 'Reading local logs…' })).toBeVisible();
    // 面板里的语言入口两种语言都用各自的名字（「中文」/ English），不算漏翻；其余文字不能有中文。
    const language = reading.getByRole('group', { name: 'Language' });
    await expect(language.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
    const readingText = await reading.evaluate((root) => {
      const copy = root.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('.first-use-language').forEach((node) => node.remove());
      return copy.textContent ?? '';
    });
    expect(readingText).not.toMatch(/[\u3001\u3002\uff0c\u4e00-\u9fff]/);
    await expect(page.getByRole('dialog')).toBeHidden();
    await expectNoHorizontalOverflow(page);

    const chip = page.getByRole('region', { name: 'Getting started' });
    await chip.getByRole('button', { name: /0\/4 steps done/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Welcome to TokenLedger' });
    await expect(dialog.getByText('Turn on cloud sync')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Skip guide' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await ipc.release('refresh_scan');
    await expect(dialog.getByText(/^Found [\d,]+ records\./)).toBeVisible();
    await dialog.getByRole('button', { name: 'Minimize the setup guide' }).click();
    await expect(chip.getByRole('button', { name: /1\/4 steps done/ })).toBeVisible();
  });

  test('引导里切回中文立即生效，刷新后仍是中文', async ({ page }) => {
    await openPage(page, 'dashboard', '?fresh=1&lang=en');
    await page.getByRole('region', { name: 'Getting started' }).getByRole('button', { name: /steps done/ }).click();
    await page.getByRole('combobox', { name: 'Interface language' }).selectOption('zh');
    await expect(page.getByRole('dialog', { name: '欢迎使用 TokenLedger' })).toBeVisible();
    await page.goto('/?fresh=1#dashboard');
    await expect(page.getByRole('dialog', { name: '欢迎使用 TokenLedger' })).toBeVisible();
  });

  test('设置目录徽章、挂件预览与壁纸来源提示都是完整的英文', async ({ page }) => {
    await openPage(page, 'settings-widget', '?lang=en');
    const preview = page.locator('.wl-card').first();
    await expect(preview).toContainText('5-hour');
    const cjk = /[\u3001\u3002\uff0c\u4e00-\u9fff]/;
    for (const area of [page.locator('.settings-directory'), preview]) {
      const words = await area.evaluate((root) => [root, ...root.querySelectorAll('*')].flatMap((node) => [node.getAttribute('aria-label') ?? '', node.getAttribute('title') ?? '']).concat((root as HTMLElement).innerText));
      expect(words.filter((text) => cjk.test(text))).toEqual([]);
    }
    await openPage(page, 'settings-wallpaper', '?lang=en');
    await expect(page.locator('#settings-wallpaper')).toContainText('finish the first sync first. You can use');
    await openPage(page, 'settings-scan', '?lang=en');
    await expect(page.locator('#settings-scan')).toContainText('Reads new local logs automatically at the chosen interval.');
  });

  test('设置 › 通用里选 English，整页跟着换，引导卡片也是英文', async ({ page }) => {
    await page.goto('/#settings-scan');
    await page.getByRole('combobox', { name: '界面语言' }).selectOption('en');
    await expect(page.locator('#settings-scan .settings-section-title')).toHaveText('General');
    await page.goto('/#settings-data');
    await expect(page.getByRole('button', { name: 'Open setup guide' })).toBeVisible();
    await page.goto('/#settings-scan');
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Interface language' })).toHaveValue('en');
  });

  test.describe('空状态', () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(() => window.localStorage.setItem('tokenledger.onboarding.v1', 'dismissed'));
    });

    test('会话与额度页', async ({ page }) => {
      await openPage(page, 'behavior', '?fresh=1&lang=en');
      await expect(page.getByText('No local sessions yet')).toBeVisible();
      await expect(page.getByRole('main').getByRole('button', { name: 'Scan local logs' })).toBeVisible();
      await openPage(page, 'allowances', '?fresh=1&lang=en');
      await expect(page.getByText('No quota data yet')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Authorize in Settings' })).toBeVisible();
    });

    test('Agent 与供应商页', async ({ page }) => {
      await openPage(page, 'agents', '?fresh=gateway&lang=en');
      await expect(page.getByText('No models to choose from yet')).toBeVisible();
      await page.getByRole('main').getByRole('button', { name: 'Add a provider' }).click();
      await expect(page.getByText('No providers yet', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Add your first provider' })).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });
  });

  test('路由页：新建路由组、按权重与会话保持都是英文', async ({ page }) => {
    await openPage(page, 'routing', '?lang=en');
    await expect(page.getByRole('navigation', { name: 'Main pages' })).toContainText('Model access');
    await expect(page.getByRole('navigation', { name: 'Model access pages' })).toContainText('Providers');
    await expect(page.getByRole('heading', { name: 'Routing', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Live routing' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Recent decisions' })).toBeVisible();
    await page.getByRole('button', { name: /New routing group/ }).click();
    const dialog = page.getByRole('dialog', { name: 'New routing group' });
    await dialog.getByLabel('Name').fill('Split');
    await dialog.getByLabel('Choose a member').selectOption('openai/gpt-5');
    await dialog.getByRole('button', { name: /Add member/ }).click();
    await dialog.getByLabel(/^Distribution/).selectOption('weighted');
    await expect(dialog.getByText('New sessions are split by weight; on failure members are tried from highest weight down')).toBeVisible();
    await expect(dialog.getByLabel('Weight of openai/gpt-5')).toBeVisible();
    await expect(dialog.getByLabel(/^Session affinity/)).toContainText('1 h');
    await expectNoHorizontalOverflow(page);
  });

  test('供应商页与 Agent 页：列表、编辑表单与健康度是英文', async ({ page }) => {
    await openPage(page, 'providers', '?lang=en');
    await expect(page.getByText(/^3 enabled · 1 without a key/)).toBeVisible();
    await page.getByRole('button', { name: /^DeepSeek/ }).first().click();
    const sheet = page.getByRole('dialog', { name: /DeepSeek/ });
    await expect(sheet.getByText('Upstream protocol')).toBeVisible();
    await expect(sheet.getByRole('region', { name: 'DeepSeek health' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Delete provider' })).toBeVisible();
    await sheet.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Add provider' }).click();
    await expect(page.getByText('Pick a preset and paste a key')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'China vendors' })).toBeVisible();
    await openPage(page, 'agents', '?lang=en');
    await expect(page.getByText(/models and routing groups · agent configs get only the gateway URL/)).toBeVisible();
    await page.getByRole('button', { name: 'Setup steps' }).last().click();
    const manual = page.getByRole('dialog', { name: 'Claude Desktop manual setup' });
    await expect(manual.getByText(/Gateway base URL: Enter the root URL without \/v1/)).toBeVisible();
    await expect(manual.getByText('Model list', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('额度页：订阅额度面板、重置时间与待处理来源是英文', async ({ page }) => {
    await openPage(page, 'allowances', '?lang=en');
    const panel = page.locator('section.quota-panel');
    await expect(panel).toHaveAccessibleName('Plan quotas');
    await expect(panel.getByRole('heading', { name: /^The tightest is .+, with \d+% left\.$/ })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Refresh quotas' })).toBeVisible();
    await expect(panel.getByText(/^Resets /).first()).toBeVisible();
    await expect(panel.getByText('Sources to set up')).toBeVisible();
    await expect(panel.getByRole('progressbar', { name: '5-hour available' })).toHaveAttribute('aria-valuetext', '80% available');
    await expectNoHorizontalOverflow(page);
  });

  test('网关页：接入说明、模型目录与最近请求是英文', async ({ page }) => {
    await openPage(page, 'gateway', '?lang=en');
    await expect(page.getByRole('heading', { name: /^Connect/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Model catalog' })).toBeVisible();
    await expect(page.locator('.mw-status-bar')).toContainText('In flight 2 / 8');
    await expect(page.getByRole('button', { name: 'Copy local token' })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Recent requests/ })).toBeVisible();
    await expect(page.getByText('Effective tokens = input + output; cache reads and writes are listed separately')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('侧栏与页头：入口、数据范围都是英文', async ({ page }) => {
    await openPage(page, 'dashboard', '?lang=en');
    await expect(page.getByRole('navigation', { name: 'Main pages' })).toContainText('Quotas');
    await expect(page.getByRole('group', { name: 'Data scope' })).toContainText('Cloud total');
    await expect(page.getByRole('button', { name: 'Settings & cloud' }).first()).toBeVisible();
  });

  test('请求明细：筛选、汇总与表头是英文', async ({ page }) => {
    await openPage(page, 'records', '?lang=en');
    await expect(page.getByRole('region', { name: 'Usage detail filters' })).toContainText('All Tools');
    await expect(page.getByRole('group', { name: 'Time range' })).toContainText('Custom');
    await expect(page.getByRole('button', { name: 'Tool: All Tools' })).toBeVisible();
    await expect(page.getByLabel('Search tools, models, devices or sessions')).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Estimated cost' })).toBeAttached();
    await expect(page.getByRole('button', { name: 'Expand this record' }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Expand this record' }).first().click();
    await expect(page.getByText('Full timestamp')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('行为分析：范围栏、指标、图表与排行是英文', async ({ page }) => {
    await expandSessions(page);
    await openPage(page, 'behavior', '?lang=en');
    // 会话页与概览、明细用同一个时间范围控件（评审 I6）；「近 7 天」在自定义面板的快选里。
    const range = page.getByRole('group', { name: 'Time range' });
    await expect(range).toContainText('Today');
    await range.getByRole('button', { name: 'Custom' }).click();
    await expect(page.getByRole('button', { name: 'Last 7 days' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Effective tokens', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Records', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Daily activity/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Top tools/ })).toBeVisible();
    await expect(page.getByText(/^\d+ sessions?, .*\$/)).toBeVisible();
    await page.getByRole('button', { name: 'Range and definitions' }).click();
    await expect(page.getByText(/^Local coverage:/)).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('设置：订阅额度整页是英文', async ({ page }) => {
    await openPage(page, 'settings-quota', '?lang=en');
    await expect(page.getByRole('heading', { name: 'Subscription quota' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Quota setup overview' })).toContainText('Local subscriptions connected');
    await expect(page.getByText('Read Codex quota', { exact: true })).toBeVisible();
    await expect(page.getByText('One-click setup', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Quota alerts', { exact: true })).toBeVisible();
    await expect(page.getByText('Provider balances', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('概览：核心指标卡与趋势卡是英文', async ({ page }) => {
    await expandOverview(page);
    await openPage(page, 'dashboard', '?lang=en');
    const metrics = page.getByRole('region', { name: 'Key metrics' });
    await expect(metrics).toContainText('Effective tokens');
    await expect(metrics).toContainText('Estimated cost');
    await expect(metrics).toContainText('Records');
    await expect(page.getByRole('region', { name: 'Trends and comparison' })).toBeVisible();
    // The KPI has a second, explicitly identified shortcut to this same trend.
    const trend = page.getByRole('region', { name: 'Trends and comparison' });
    await expect(trend.getByRole('button', { name: 'Switch to cost view', exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('概览：费用指标快捷入口切换趋势视角', async ({ page }) => {
    await expandOverview(page);
    await openPage(page, 'dashboard', '?lang=en');
    const metrics = page.getByRole('region', { name: 'Key metrics' });
    const trend = page.getByRole('region', { name: 'Trends and comparison' });
    const costTab = trend.getByRole('button', { name: 'Switch to cost view', exact: true });
    const shortcut = metrics.getByRole('button', { name: /^Estimated cost .*Switch to cost view$/ });
    await expect(costTab).toHaveAttribute('aria-pressed', 'false');
    await shortcut.click();
    await expect(costTab).toHaveAttribute('aria-pressed', 'true');
    await expect(trend).toBeInViewport();
  });

  test('概览：模型费用分布与模型专属看板是英文', async ({ page }) => {
    await expandOverview(page);
    await openPage(page, 'dashboard', '?lang=en');
    const open = page.locator('.model-cost-drilldown-btn').first();
    await expect(open).toHaveAccessibleName(/^Open the .+ dashboard$/);
    await open.scrollIntoViewIfNeeded();
    await open.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Model dashboard');
    await expect(dialog).toContainText(/Period: /);
    await expect(dialog).toContainText('Active days');
    await expect(dialog.getByRole('group', { name: 'Breakdown measure' })).toBeVisible();
    await expect(dialog).toContainText('Recent records');
    await expect(dialog).not.toContainText(/[\u4e00-\u9fff]/);
    await dialog.getByRole('button', { name: 'Close dashboard' }).click();
    await expect(dialog).toBeHidden();
  });

  test('概览：用量拆分与设置目录是英文', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await openPage(page, 'dashboard', '?lang=en');
    await page.locator('main').getByRole('button', { name: 'Year', exact: true }).click();
    const split = page.locator('section.usage-split');
    await split.scrollIntoViewIfNeeded();
    await expect(split).toContainText('Where it goes');
    await split.locator('.usage-split-pick', { hasText: 'codex' }).first().click();
    await expect(page.getByRole('button', { name: 'Remove: Codex' })).toBeVisible();
    await split.getByRole('group', { name: 'Split by' }).getByRole('button', { name: 'Model' }).click();
    await expect(split.getByRole('status')).toContainText('Only Agent Codex');
    await split.getByRole('button', { name: 'Show all' }).click();
    await expect(split.getByRole('status')).toHaveCount(0);
    await expect(split).not.toContainText(/[\u4e00-\u9fff]/);

    await page.goto('/?lang=en#settings-data');
    await expect(page.getByRole('searchbox', { name: 'Search settings' })).toBeVisible();
    await expect(page.locator('#settings-data .settings-save-note')).toHaveCount(0);
  });

  test('设置：云端账户与壁纸是英文', async ({ page }) => {
    await openPage(page, 'settings-cloud', '?lang=en');
    await expect(page.getByRole('heading', { name: 'Cloud account' })).toBeVisible();
    await expect(page.getByText('Connection progress')).toBeVisible();
    // 保存方式不再写在标题下，而是在保存按钮旁说明（云端 mock 已登录，配置锁定时不显示）。
    await expect(page.locator('.settings-save-note')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible();
    await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
    await openPage(page, 'settings-wallpaper', '?lang=en');
    await expect(page.getByRole('heading', { name: 'Wallpaper', exact: true })).toBeVisible();
    await expect(page.getByText('Desktop status')).toBeVisible();
    await expect(page.getByText('Wallpaper usage source')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Clean up old wallpapers' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('设置：手机动态壁纸与其他电脑的共享用量卡片是英文', async ({ page }) => {
    await openPage(page, 'settings-backup', '?lang=en');
    await expect(page.getByRole('heading', { name: 'Backup & sync' })).toBeVisible();
    await expect(page.getByText('Shared usage from other computers')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show computers sharing usage' })).toBeVisible();
    // 说明文案在英文下也要保留。旧的「只勾选没装 TokenLedger 的电脑，否则算两遍」警示
    // 随共享用量去重上线而失效（按来源电脑去重 + 直接写入接管同日中转行），故改为断言现状。
    await expect(page.getByText(/Read the usage the external gateway has synced to this computer/)).toBeVisible();
  });

  test('设置：预算提醒、外部网关同步与按项目统计是英文', async ({ page }) => {
    await openPage(page, 'settings-budget', '?lang=en');
    await expect(page.getByRole('switch', { name: 'Alert when nearing or over budget' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add budget' })).toBeVisible();
    await openPage(page, 'settings-backup', '?lang=en');
    await expect(page.getByText('External gateway WebDAV sync')).toBeVisible();
    await openPage(page, 'settings-data', '?lang=en');
    await expect(page.getByRole('switch', { name: 'Count local usage by project' })).toBeVisible();
  });
});

const WALKTHROUGH_VIEWPORTS = [{ width: 1200, height: 800 }, { width: 1280, height: 860 }];

for (const viewport of WALKTHROUGH_VIEWPORTS) {
  test(`用量异常英文完整呈现与下钻 ${viewport.width}`, async ({ page, ipc }, testInfo) => {
    await page.setViewportSize(viewport);
    await expandOverview(page);
    await openPage(page, 'dashboard', '?lang=en');
    const panel = page.locator('.usage-anomaly-panel');
    await panel.scrollIntoViewIfNeeded();
    await expect(panel.getByText('Usage anomalies', { exact: true })).toBeVisible();
    await expect(panel).not.toContainText(/[\u4e00-\u9fff]/);
    await expect(panel.getByRole('button', { name: /^Token spike, Today/ })).toBeVisible();
    await expect(panel.getByText(/Gateway error rate spike: No local data of this kind/)).toBeVisible();

    const rules = panel.getByRole('button', { name: 'Anomaly detection rules', exact: true });
    await rules.focus();
    const tooltip = panel.getByRole('tooltip');
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText('14 days');
    await expect(tooltip).toContainText('500K');
    await page.keyboard.press('Escape');

    const notify = panel.getByRole('switch', { name: 'System notification for anomalies' });
    await notify.click();
    await expect(notify).toHaveAttribute('aria-checked', 'true');
    expect((await ipc.calls('set_usage_anomaly_settings')).at(-1)?.args).toEqual({ settings: { notify: true } });
    await expectNoHorizontalOverflow(page);
    await testInfo.attach('anomaly-english', { body: await page.screenshot(), contentType: 'image/png' });
    await panel.getByRole('button', { name: /^Token spike, Today/ }).click();
    await expect(page.locator('#details-page-title')).toBeVisible();
  });

  test(`周报月报英文完整呈现，导出也是英文 ${viewport.width}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await openPage(page, 'reports', '?lang=en');
    const report = page.locator('.period-report');
    await expect(report.getByText('Weekly usage report · Jul 6—Jul 12')).toBeVisible();
    await expect(report.getByText('Compared with the previous week (06-29 to 07-05)')).toBeVisible();
    await expect(page.getByRole('region', { name: 'By agent' }).getByText('Codex')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Most expensive sessions' }).locator('li')).toHaveCount(5);
    expect(await reportTextWithoutQuotaNames(page)).not.toMatch(/[\u4e00-\u9fff]/);
    await expectNoHorizontalOverflow(page);
    await testInfo.attach('report-english', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

    const [html] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'HTML', exact: true }).click()]);
    const exported = await html.createReadStream().then(async (stream) => {
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk as Buffer);
      return Buffer.concat(chunks).toString('utf8');
    });
    expect(exported).toContain('<html lang="en">');
    expect(exported).toContain('Weekly usage report · Jul 6—Jul 12');

    await page.getByRole('button', { name: 'Monthly' }).click();
    await expect(report.getByText('Monthly usage report · June 2026')).toBeVisible();
    await expect(page.getByRole('switch', { name: '1st-of-month reminder' })).toBeVisible();
    expect(await reportTextWithoutQuotaNames(page)).not.toMatch(/[\u4e00-\u9fff]/);
    await expectNoHorizontalOverflow(page);
  });
}
