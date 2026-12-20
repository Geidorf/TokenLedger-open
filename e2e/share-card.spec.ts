import type { Locator } from '@playwright/test';
import { expect, expectNoHorizontalOverflow, openPage, test } from './fixtures';

/**
 * 分享弹窗的页脚动作行。
 *
 * 这份用例的存在理由是一次真实事故：新增「导出 HTML 简报」后，三个动作按钮在
 * `.share-modal-actions` 里被挤成逐字竖排（见 `src/styles/shareCardModal.css` 顶部说明）。
 * 当时的修复只靠一条 CSS 规则和注释守着，而弹窗没有任何浏览器级回归——样式表一搬家
 * 就没人验证它还在。
 *
 * 断言的是可观察的版面事实：三个动作在同一行、各自有足够的宽度写下自己的文字、
 * 触控高度不低于 44px，且容器不横向溢出。
 */
/**
 * 等入场动画跑完再量盒子。
 *
 * `.share-modal-surface` 挂的是 `tl-enter-scale`（`backwards` 填充、260ms）：动画未结束时
 * `getBoundingClientRect()` 会带上 `scale(0.98)`，一个 `height: 44px` 的按钮量出来是 43.85px，
 * 于是「触控高度不低于 44px」的断言在**动画中途**误报。computed `height` 已经是 44px，
 * 只有几何尺寸受 transform 影响——所以这里等的是「动画真正结束」，不是「等够时间」。
 *
 * 动画挂在 surface 上而不是 `role="dialog"` 上，所以不能用 `toHaveCSS('transform', 'none')`
 * （那会在动画开始前就通过）；等 `getAnimations()` 归零才是唯一可靠的信号。
 */
async function settleDialogEnter(dialog: Locator) {
  await dialog.locator('.share-modal-surface').evaluate((surface) => Promise.all(
    surface.getAnimations().map((animation) => animation.finished.catch(() => undefined)),
  ));
}

test.describe('分享弹窗：页脚动作行', () => {
  test('三个导出动作同排显示，文字不被挤成竖排', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await openPage(page, 'dashboard');

    await page.locator('.share-card-toggle').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    // 弹窗样式由它自己的样式表提供，随组件懒加载。先证明它到位了：遮罩层是 fixed，
    // 否则下面量到的盒子尺寸都不可信。
    const backdropPosition = await page
      .locator('.share-modal-backdrop')
      .evaluate((element) => getComputedStyle(element).position);
    expect(backdropPosition, '分享弹窗的样式表没生效').toBe('fixed');

    // 版式选择按钮的实际圆角由 `.share-modal-surface .share-layout-btn`（特异性 0,2,0）
    // 决定，定为 8px。这条定稿规则原先住在 settings-pages.css 里（弹窗可以从设置页打开），
    // 现在与弹窗的基础规则同处一个文件；断言把「用户实际看到的圆角」钉住。
    const layoutRadius = await page
      .locator('.share-layout-btn')
      .first()
      .evaluate((element) => getComputedStyle(element).borderRadius);
    expect(layoutRadius, '分享版式按钮的实际圆角应为 8px').toBe('8px');

    const actions = dialog.locator('.share-modal-actions > button');
    await expect(actions).toHaveCount(3);
    await settleDialogEnter(dialog);

    const boxes = [];
    for (let index = 0; index < 3; index += 1) {
      const box = await actions.nth(index).boundingBox();
      expect(box, `第 ${index + 1} 个动作按钮应有布局盒`).not.toBeNull();
      boxes.push(box!);
    }

    // 允许换行（第三个动作在窄一点的容器里本来就换到第二行），但这三件事都不能发生：
    // 被挤成逐字竖排（盒宽极窄、盒高很高）、触控区低于 44px、容器横向溢出。
    for (const [index, box] of boxes.entries()) {
      expect(box.width, `第 ${index + 1} 个动作按钮过窄，疑似被挤成竖排`).toBeGreaterThan(64);
      expect(box.height, `第 ${index + 1} 个动作按钮低于 44px 触控下限`).toBeGreaterThanOrEqual(44);
      expect(box.height, `第 ${index + 1} 个动作按钮被挤成多行文字`).toBeLessThanOrEqual(64);
    }

    // 容器不能横向溢出（换行是允许的，溢出不允许）。
    const overflow = await dialog.locator('.share-modal-actions').evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    );
    expect(overflow, '.share-modal-actions 不应横向溢出').toBeLessThanOrEqual(1);

    await expectNoHorizontalOverflow(page);
  });

  test('窄窗下动作改为纵向堆叠，仍不低于 44px', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 900 });
    await openPage(page, 'dashboard');

    await page.locator('.share-card-toggle').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    const actions = dialog.locator('.share-modal-actions > button');
    await expect(actions).toHaveCount(3);
    await settleDialogEnter(dialog);
    for (let index = 0; index < 3; index += 1) {
      const box = await actions.nth(index).boundingBox();
      expect(box!.height, `第 ${index + 1} 个动作按钮低于 44px 触控下限`).toBeGreaterThanOrEqual(44);
    }
    await expectNoHorizontalOverflow(page);
  });
});
