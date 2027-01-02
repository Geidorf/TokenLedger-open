import type { Page } from '@playwright/test';
import { builtInIpc, expect, openPage, openWidget, presetModelAccess, test } from './fixtures';

/**
 * 操作和等待期间画面稳不稳：别的东西不跳、不闪、不清空，按下的控件不从手下移开。
 *
 * 这些都取决于真实排版，组件测试量不到。每条用例在动作期间逐帧读一次，把出现过的取值全部留下，
 * 所以「中间闪了一帧、结果又对了」也算不过。时长与曲线由 `tests/frontend-contracts.test.mjs` 管。
 */
type Watched = Window & { __watch: () => unknown[] };

/** `read` 在页面里运行，不能引用外面的变量；返回它在动作期间给出过的不同取值，按先后排列。 */
async function watch<T>(page: Page, read: () => T, act: () => Promise<unknown>, settle = 500): Promise<T[]> {
  await page.evaluate(`(() => {
    const read = ${read.toString()};
    const seen = [];
    let running = true;
    const tick = () => {
      const now = JSON.stringify(read() ?? null);
      if (seen[seen.length - 1] !== now) seen.push(now);
      if (running) requestAnimationFrame(tick);
    };
    tick();
    window.__watch = () => { running = false; return seen.map((entry) => JSON.parse(entry)); };
  })()`);
  await act();
  await page.waitForTimeout(settle);
  return page.evaluate(() => (window as unknown as Watched).__watch()) as Promise<T[]>;
}

/** 让某个命令晚一点回来，看得见等待期间的样子。 */
async function slow(page: Page, commands: string[], ms: number) {
  await page.evaluate(([names, wait]) => {
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, ...rest: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const real = internals.invoke.bind(internals);
    internals.invoke = async (cmd, ...rest) => {
      if ((names as string[]).includes(cmd)) await new Promise((done) => setTimeout(done, wait as number));
      return real(cmd, ...rest);
    };
  }, [commands, ms] as const);
}

test.describe('画面稳定', () => {
  test('设置：保存一项时所有开关都不挪位，键盘焦点留在按下的那一个上', async ({ page }) => {
    await openPage(page, 'settings-data');
    const toggle = page.getByRole('switch', { name: '会话列表' });
    await toggle.focus();
    await slow(page, ['save_settings'], 300);
    const seen = await watch(page, () => Array.from(document.querySelectorAll('.sf-switch'), (item) => Math.round(item.getBoundingClientRect().left)), async () => {
      await page.keyboard.press('Space');
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
    });
    expect(seen).toHaveLength(1);
    await expect(toggle).toBeEnabled();
    await expect(toggle).toBeFocused();
  });

  test('设置：保存到哪一步写在名字后面，名字、说明和控件都不挪位', async ({ page, ipc }) => {
    await openPage(page, 'settings-scan');
    await slow(page, ['save_settings'], 300);
    await ipc.override('save_settings', { error: '磁盘已满' });
    const row = page.locator('.settings-row').filter({ hasText: '启动时最小化到托盘' });
    const toggle = row.getByRole('switch');
    await toggle.scrollIntoViewIfNeeded();
    const seen = await watch(page, () => Array.from(document.querySelectorAll('.settings-row'), (item) => {
      const place = (selector: string) => {
        const box = item.querySelector(selector)?.getBoundingClientRect();
        return box && [Math.round(box.left), Math.round(box.top)];
      };
      return [Math.round(item.getBoundingClientRect().height), place('.settings-row-label'), place('.settings-row-hint'), place('.settings-row-control > *')];
    }), async () => {
      await toggle.click();
      await expect(row.getByRole('status')).toHaveText('保存中…');
      await expect(row.getByRole('alert')).toContainText('没有保存');
      await ipc.restore('save_settings');
      await row.getByRole('button', { name: '重试保存：启动时最小化到托盘' }).click();
      await expect(row.getByRole('status')).toHaveText('已保存');
      await expect(row.getByRole('status')).toHaveCount(0);
    });
    expect(seen).toHaveLength(1);
  });

  test('概览：换时间范围时旧数字留到新的到来，下面的卡片不跟着跳', async ({ page }) => {
    await openPage(page, 'dashboard');
    await expect(page.locator('.stage-number')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await slow(page, ['get_cached_stats', 'get_usage_comparison'], 300);
    const seen = await watch(page, () => {
      const edge = (selector: string) => document.querySelector(selector)?.getBoundingClientRect().top ?? NaN;
      return {
        values: document.querySelectorAll('.stage-number').length,
        skeletons: document.querySelectorAll('.app-content [class*="skeleton"]').length,
        // 主图一缩一涨或者没了，下面的列表就跟着跳。
        top: Math.round(edge('.overview-pair') - edge('.stage')),
        // 侧栏的「更新于」改口说「正在更新」时，也不跟着一缩一涨。
        freshness: Math.round(document.querySelector('.toolbar-health')?.getBoundingClientRect().width ?? NaN),
      };
    }, async () => {
      await page.getByRole('button', { name: '本周', exact: true }).click();
      await expect(page.getByRole('button', { name: '本周', exact: true })).toHaveAttribute('aria-pressed', 'true');
    }, 1200);
    expect(new Set(seen.map(({ values }) => values))).toEqual(new Set([1]));
    expect(new Set(seen.map(({ skeletons }) => skeletons))).toEqual(new Set([0]));
    expect(new Set(seen.map(({ top }) => top)).size).toBe(1);
    expect(new Set(seen.map(({ freshness }) => freshness)).size).toBe(1);
  });

  test('专属看板与战报：弹窗从出现到读完一样大', async ({ page }) => {
    await openPage(page, 'dashboard');
    await page.waitForLoadState('networkidle');
    await slow(page, ['get_entity_dashboard'], 300);
    const entity = await watch(page, () => (document.querySelector('.entity-dashboard-modal') as HTMLElement | null)?.offsetHeight, async () => {
      await page.locator('.usage-split').getByRole('button', { name: /codex.*专属看板/i }).click();
      await expect(page.getByRole('dialog', { name: /codex/i }).locator('canvas').first()).toBeVisible();
    });
    expect(entity.filter(Boolean)).toHaveLength(1);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const share = await watch(page, () => (document.querySelector('.share-modal-surface') as HTMLElement | null)?.offsetHeight, async () => {
      await page.locator('.share-card-toggle').click();
      await expect(page.getByRole('dialog').getByRole('img').first()).toBeVisible();
    }, 900);
    expect(share.filter(Boolean)).toHaveLength(1);
  });

  test('报告：换周报、月报时工具条上的控件不挪位', async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 900 });
    await openPage(page, 'reports');
    await expect(page.locator('.report-kicker').getByText(/^用量周报/)).toBeVisible();
    const seen = await watch(page, () => Array.from(document.querySelectorAll('.report-toolbar :is(button, select, [role="switch"])'), (item) => {
      const { left, width } = item.getBoundingClientRect();
      return Math.round(left + width / 2);
    }), async () => {
      await page.getByRole('button', { name: '月报' }).click();
      await expect(page.locator('.report-kicker').getByText(/^用量月报/)).toBeVisible();
    });
    expect(seen).toHaveLength(1);
  });

  test('请求明细：手机宽度下把表格滚到头，导出按钮不挪位，整页也不跟着滚', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 900 });
    await openPage(page, 'logs');
    const cue = page.getByRole('button', { name: '向右查看更多字段' });
    await cue.scrollIntoViewIfNeeded();
    const place = () => {
      const { left, top } = document.querySelector('.logs-export')!.getBoundingClientRect();
      return [Math.round(left), Math.round(top)];
    };
    const seen = await watch(page, place, async () => {
      for (let press = 0; press < 6 && await cue.isVisible(); press += 1) {
        await cue.focus();
        await page.keyboard.press('Enter');
        await page.waitForTimeout(700);
      }
    });
    await expect(cue).toBeHidden();
    await expect(page.getByRole('region', { name: /明细记录表格/ })).toBeFocused();
    expect(seen).toHaveLength(1);
  });

  test('请求明细：滚在下面时筛掉大半，行换掉的那一刻画面不被拽走', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 640 });
    await openPage(page, 'logs');
    const devices = page.locator('.machine-filter-button');
    await expect(devices.first()).toBeVisible();
    const all = await devices.count();
    const start = await page.evaluate(() => {
      const scroller = document.querySelector('.app-content')!;
      scroller.scrollTop = scroller.scrollHeight;
      return Math.round(scroller.scrollTop);
    });
    expect(start).toBeGreaterThan(100);
    const seen = await watch(page, () => ({
      rows: document.querySelectorAll('.machine-filter-button').length,
      top: Math.round(document.querySelector('.app-content')!.scrollTop),
    }), () => devices.last().click());
    // 行已经少了，滚动位置还在；之后才跟着页尾收上来。
    expect(seen.find(({ rows }) => rows < all)!.top).toBeGreaterThanOrEqual(start - 1);
    expect(seen.at(-1)!.top).toBeLessThan(start - 100);
  });

  test('复制失败：说明出现时，按下的按钮和它旁边的都留在原位', async ({ page }) => {
    await openPage(page, 'logs');
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('denied')) } }));
    await page.locator('.log-detail-toggle').first().click();
    const session = page.locator('.log-detail-actions > button');
    await session.scrollIntoViewIfNeeded();
    const inRow = await watch(page, () => Math.round(document.querySelector('.log-detail-actions > button')!.getBoundingClientRect().left), async () => {
      await session.click();
      await expect(page.locator('.log-session-copy-hint')).toBeVisible();
    });
    expect(inRow).toHaveLength(1);

    await page.locator('.table-model-link:visible').first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('canvas').first()).toBeVisible();
    const inDialog = await watch(page, () => Array.from(document.querySelectorAll('.entity-modal-actions button'), (item) => Math.round(item.getBoundingClientRect().left)), async () => {
      await dialog.locator('.entity-copy-action').click();
      await expect(dialog.locator('.entity-copy-fallback')).toBeVisible();
    });
    expect(inDialog).toHaveLength(1);
    // 另起一行、占满标题栏，不挤在按钮旁边。
    const [notice, actions] = await Promise.all(['.entity-copy-fallback', '.entity-modal-actions'].map((selector) => dialog.locator(selector).boundingBox()));
    expect(notice!.y).toBeGreaterThanOrEqual(actions!.y + actions!.height);
    expect(notice!.x + notice!.width).toBeCloseTo(actions!.x + actions!.width, 0);
  });

  test('设置：没存成的原因写在按下的按钮下面、看得见，按钮不被推开', async ({ page, ipc }) => {
    await openPage(page, 'settings-budget');
    await ipc.override('set_budget_settings', { error: 'disk full' });
    await page.getByLabel('预算上限').fill('50');
    const add = page.getByRole('button', { name: '添加预算' });
    const reason = page.getByRole('alert').filter({ hasText: '预算设置未保存' });
    // 等预算读完、页面入场落定再按，量到的才只是这一按引起的。
    await expect(add).toBeEnabled();
    await add.scrollIntoViewIfNeeded();
    const seen = await watch(page, () => {
      const form = document.querySelector('[aria-label="预算上限"]')!.closest('form')!;
      return Math.round(form.querySelector('[type="submit"]')!.getBoundingClientRect().top);
    }, async () => {
      await add.click();
      await expect(reason).toBeVisible();
    });
    expect(seen).toHaveLength(1);
    const [button, note] = await Promise.all([add.boundingBox(), reason.boundingBox()]);
    expect(note!.y).toBeGreaterThanOrEqual(button!.y + button!.height);
    expect(note!.y).toBeLessThan(button!.y + button!.height + 40);

    // 窗口下沿刚好在按钮下面、或切在原因中间：写在那里的原因都要整个露出来。滚动停在整像素上，差不到一像素不算。
    for (const room of [0, 14]) {
      const { y, height } = (await add.boundingBox())!;
      await page.setViewportSize({ width: 1280, height: Math.ceil(y + height + room) });
      await expect(reason).not.toBeInViewport({ ratio: 0.95 });
      await add.click();
      await expect(reason).toBeInViewport({ ratio: 0.95 });
    }
  });

  test('上下排着的卡：每张卡的内容从同一条左边线开始', async ({ page }) => {
    // 几页接着看，中间只换 hash，不会再整页加载：网关页要从第一次加载起就在。
    await presetModelAccess(page, true);
    for (const [hash, cards] of [
      ['dashboard', '.overview-pair .panel, .overview-pair .quota-highlights'],
      ['sessions', '.behavior-analysis-view .panel'],
      ['reports', '.report-body > .panel'],
      ['gateway', '.mw-page-stack > .mw-card'],
      ['settings-quota', '.settings-group'],
      ['settings-budget', '.settings-group'],
      ['settings-data', '.settings-group'],
    ] as const) {
      await openPage(page, hash);
      await expect(page.locator(cards).filter({ visible: true }).nth(1)).toBeVisible();
      const insets = await page.locator(cards).evaluateAll((list) => list.filter((card) => card.getClientRects().length > 0).map((card) => {
        const shown = document.createTreeWalker(card, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        // 有底色或描边的按钮以它为左缘（画在按钮或它的 ::before 上）；两样都没有的，点按区往外伸，看得见的只有里面的字。
        const hasFace = (button: Element) => [null, '::before'].some((part) => {
          const { backgroundColor, boxShadow } = getComputedStyle(button, part);
          return boxShadow !== 'none' || !backgroundColor.endsWith(', 0)');
        });
        let left = Infinity;
        while (shown.nextNode()) {
          const node = shown.currentNode;
          const holder = node.nodeType === Node.TEXT_NODE ? node.parentElement! : (node as Element);
          if (node.nodeType === Node.TEXT_NODE ? !node.nodeValue!.trim() : !(holder.matches('svg, input, select, textarea, .mw-led, [aria-hidden="true"]') || (holder.matches('button') && hasFace(holder)))) continue;
          if (holder.closest('.sr-only')) continue;
          range.selectNode(node);
          const box = range.getBoundingClientRect();
          if (box.width > 1 && box.height > 1) left = Math.min(left, box.left);
        }
        return Math.round(left - card.getBoundingClientRect().left);
      }));
      // 图标在自己的格子里居中，会比文字多出 1px。
      expect(Math.max(...insets) - Math.min(...insets), `${hash}：${insets.join('、')}`).toBeLessThanOrEqual(1);
    }
  });

  test('托盘挂件：主题和系统不同时，打开的第一帧就是它自己的底色', async ({ page, ipc }) => {
    await openPage(page, 'settings-widget');
    await page.getByRole('combobox', { name: '托盘挂件主题' }).selectOption('dark');
    const settings = await builtInIpc(page, 'get_settings');
    await ipc.override('get_settings', { value: { ...settings, widget_popover_theme: 'dark' } });
    await page.addInitScript(() => {
      const seen: string[] = [];
      const tick = () => {
        // 页面与卡片各画了什么底色。透明的不算：样式还没进来，或是 macOS 的窗口自己透明、颜色全在卡片上。
        for (const painted of [document.documentElement, document.querySelector('.widget-root')]) {
          const [red, green, blue, alpha = '1'] = (painted && getComputedStyle(painted).backgroundColor.match(/[\d.]+/g)) ?? [];
          const colour = `${red}, ${green}, ${blue}`;
          if (red && alpha !== '0' && !seen.includes(colour)) seen.push(colour);
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      (window as unknown as Watched).__watch = () => seen;
    });
    await openWidget(page);
    expect(await page.evaluate(() => (window as unknown as Watched).__watch())).toEqual(['14, 17, 22']);
  });

  for (const width of [800, 1280]) {
    test(`关掉模型接入：离开的入口在原处淡掉，别的入口不为它跳动（${width}px）`, async ({ page }) => {
      await page.setViewportSize({ width, height: 620 });
      await presetModelAccess(page, true);
      await openPage(page, 'settings-model-access');
      const access = page.getByRole('navigation', { name: '主要页面导航' }).getByRole('button', { name: '接入' });
      const at = (await access.boundingBox())!;
      const seen = await watch(page, () => {
        const box = (part: string) => document.querySelector(part)?.getBoundingClientRect();
        const leaving = box('.side-item[data-leaving]');
        return [Math.round(box('.side-item')!.top), leaving && [Math.round(leaving.left), Math.round(leaving.top)]];
      }, async () => {
        await page.getByRole('switch', { name: '模型接入' }).click();
        await expect(access).toHaveCount(0);
      });
      expect(new Set(seen.map(([top]) => top)).size).toBe(1);
      expect(seen.flatMap(([, leaving]) => (leaving ? [leaving] : []))).toEqual([[Math.round(at.x), Math.round(at.y)]]);
    });
  }

  test('路由规则：移除名字最长的成员，别的下拉框宽度不变；换条件折行时第一行不动', async ({ page }) => {
    await openPage(page, 'routing');
    await page.getByRole('button', { name: '编辑 编码主力' }).click();
    const sheet = page.getByRole('dialog', { name: '编码主力' });
    const sizes = await watch(page, () => Array.from(document.querySelectorAll('.mw-editor .is-fluid, .mw-rule-edit'), (item) => {
      const { width, height } = item.getBoundingClientRect();
      return [Math.round(width), Math.round(height)];
    }), async () => {
      await sheet.getByRole('button', { name: /^移除 openrouter/ }).click();
      await expect(sheet.getByRole('listitem')).toHaveCount(2);
    });
    expect(sizes).toHaveLength(1);

    const condition = sheet.getByLabel('规则条件').first();
    const firstLine = await watch(page, () => {
      const row = document.querySelector('.mw-rule-edit')!;
      return Math.round(row.querySelector('select')!.getBoundingClientRect().top - row.getBoundingClientRect().top);
    }, async () => {
      for (const kind of ['timeWindow', 'hasImage']) {
        await condition.selectOption(kind);
        await page.waitForTimeout(300);
      }
    });
    expect(firstLine).toHaveLength(1);
  });

  test('关闭模型接入：逐个工具报结果时弹窗大小不变', async ({ page }) => {
    await openPage(page, 'settings-model-access');
    const access = page.getByRole('switch', { name: '模型接入' });
    await access.click();
    await expect(access).toHaveAttribute('aria-checked', 'true');
    // 接上三个工具，关闭时才有逐个还原可看。
    await page.evaluate(async () => {
      const { invoke } = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
      await invoke('gateway_codex_apply', { input: { model: 'coding', expectedVersion: 'v1' } });
      for (const agent of ['opencode', 'zed']) await invoke('gateway_agent_apply', { input: { agent, model: 'coding', expectedVersion: 'v1' } });
    });
    await access.click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByRole('listitem')).toHaveCount(3);
    await slow(page, ['gateway_codex_restore', 'gateway_agent_restore', 'gateway_set_model_access'], 150);
    const seen = await watch(page, () => (document.querySelector('[role="alertdialog"]') as HTMLElement | null)?.offsetHeight, async () => {
      await dialog.locator('.primary-inline').click();
      await expect(dialog.getByRole('button', { name: '完成' })).toBeVisible();
    });
    expect(seen.filter(Boolean)).toHaveLength(1);
  });
});
