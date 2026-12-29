import { expect, test, type Page } from '@playwright/test';

const diagnostics = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => {
  const errors: string[] = [];
  diagnostics.set(page, errors);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
});
test.afterEach(({ page }) => expect(diagnostics.get(page)).toEqual([]));

async function expectPopoverInsideViewport(page: Page) {
  const box = await page.locator('.tour-popover').boundingBox();
  expect(box).not.toBeNull();
  const vp = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(8);
  expect(box!.y).toBeGreaterThanOrEqual(8);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width - 8);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height - 8);
}

test('tour keeps a single moving highlight and a stable side through surface changes', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 920 });
  await page.goto('/');
  await page.locator('.home-nav [data-view="settings"]').click();
  await page.locator('[data-act="start-tour"]').click();
  await page.locator('[data-step-idx="3"]').click();
  const card = page.locator('.tour-popover');
  const side = await card.getAttribute('data-arrow-edge');
  for (const selector of ['[data-act="start-focus"]', '[data-step-idx="6"]', '[data-step-idx="8"]']) {
    await page.locator(selector).click();
    await expect(page.locator('#floatWindow')).toHaveClass(/is-morphing/);
    const frames = await page.evaluate(async () => {
      const w = document.querySelector('#floatWindow')!;
      const ring = document.querySelector('.tour-spotlight-ring')!;
      const card = document.querySelector('.tour-popover')!;
      const samples = [];
      const scene = w.querySelector('.page-screen');
      do {
        const r = ring.getBoundingClientRect();
        samples.push([r.y, r.height, card.getBoundingClientRect().x, getComputedStyle(ring).visibility]);
        await new Promise(requestAnimationFrame);
      } while (w.classList.contains('is-morphing'));
      return { samples, sameScene: scene === w.querySelector('.page-screen') };
    });
    expect(frames.samples.every(f => f[3] === 'visible')).toBe(true);
    expect(new Set(frames.samples.map(f => f[1])).size).toBeGreaterThan(2);
    expect(frames.sameScene).toBe(true);
    await expect(card).toHaveAttribute('data-arrow-edge', side!);
  }
});

test('exiting during a tour transition restores the original settings bounds', async ({ page }) => {
  await page.goto('/');
  await page.locator('.home-nav [data-view="settings"]').click();
  const win = page.locator('#floatWindow');
  const bounds = await win.boundingBox();
  for (const step of [4, 6]) {
    await page.locator('[data-act="start-tour"]').click();
    await page.locator('[data-step-idx="' + step + '"]').click();
    await expect(win).toHaveClass(/is-morphing/);
    await page.keyboard.press('Escape');
    await expect(page.locator('#tourLayer')).toBeHidden();
    await expect(page.locator('.guide-entry-card')).toBeVisible();
    await expect(win).not.toHaveClass(/is-morphing/);
    expect(await win.boundingBox()).toEqual(bounds);
  }
});

test('full 9-step Arc interactive Pomodoro tour with real controls and strict data isolation', async ({
  page
}) => {
  await page.goto('/');
  await expect(page.locator('[data-act="start-focus"]')).toBeVisible();

  // Record user's real state before starting the tour
  const initialTaskText = await page.locator('.current-task-text').innerText();
  const initialClock = (await page.locator('.hero-clock').textContent()) ?? '';

  // Open Settings and verify lightweight entry
  await page.locator('.home-nav [data-view="settings"]').click();
  await expect(page.locator('.guide-entry-card')).toBeVisible();
  await expect(page.locator('.guide-entry-title')).toHaveText('番茄学习指南');

  // Launch Interactive Product Tour
  await page.locator('[data-act="start-tour"]').click();
  await expect(page.locator('#tourLayer')).toBeVisible();
  await expect(page.locator('.tour-popover')).toHaveAttribute('data-step-id', 'intro-rhythm');
  await expect(page.locator('.tour-spotlight-ring')).toBeVisible();
  await expectPopoverInsideViewport(page);

  // Step 1 -> Step 2 (Define Task)
  await page.locator('[data-tour-act="next"]').click();
  await expect(page.locator('.tour-popover')).toHaveAttribute('data-step-id', 'define-task');
  await expect(page.locator('.tour-contrast')).toContainText('复习英语');
  await expect(page.locator('.tour-contrast')).toContainText('背 10 个单词');
  await expectPopoverInsideViewport(page);

  // Real interaction: click highlighted task switcher and choose the word list
  await page.locator('.current-task-trigger').click();
  await expect(page.locator('#drawerSheet')).toBeVisible();
  await page
    .locator('.drawer-item', { hasText: '背 10 个单词' })
    .click();
  await expect(page.locator('.tour-mission.is-done')).toBeVisible();
  await expect(page.locator('.current-task-text')).toContainText('背 10 个单词');

  // Step 2 -> Step 3 (Mechanical Vernier Dial)
  await page.locator('[data-tour-act="next"]').click();
  await expect(page.locator('.tour-popover')).toHaveAttribute('data-step-id', 'vernier-dial');
  await expect(page.locator('#vernierDial')).toBeVisible();
  await expectPopoverInsideViewport(page);

  // Real interaction: operate the real mechanical vernier dial via wheel / keyboard
  await page.locator('#vernierDial').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.locator('.tour-mission.is-done')).toBeVisible();

  // Step 3 -> Step 4 (Start Focus)
  await page.locator('[data-tour-act="next"]').click();
  await expect(page.locator('.tour-popover')).toHaveAttribute('data-step-id', 'start-focus');
  await expectPopoverInsideViewport(page);

  // Real interaction: click the real "开始专注" button -> smooth morph to real 52px capsule & advance to Step 5
  await page.locator('[data-act="start-focus"]').click();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-surface', 'capsule');
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-morphing/, { timeout: 3000 });
  await expect(page.locator('.tour-popover')).toHaveAttribute('data-step-id', 'single-focus', {
    timeout: 3000
  });
  await expect(page.locator('.tour-rule-card')).toContainText('先做眼前的事');
  await expectPopoverInsideViewport(page);

  // Real interaction: open real flash interruption slip via capsule '+' and submit without pausing
  await page.locator('.cap-plus').click();
  await expect(page.locator('#capSlip')).toBeVisible();
  await page.locator('#slipInput').fill('还书');
  await page.locator('#slipInput').press('Enter');
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-phase', 'FOCUSING');
  await expect(page.locator('.tour-mission.is-done')).toBeVisible();

  // Step 5 -> Step 6 (Capsule Drag & Hide/Summon)
  await page.locator('[data-tour-act="next"]').click();
  await expect(page.locator('.tour-popover')).toHaveAttribute('data-step-id', 'capsule-control');
  await expectPopoverInsideViewport(page);

  // Real interaction 1: drag floating capsule across screen and verify popover stays clamped in viewport
  const capBox = (await page.locator('#floatWindow').boundingBox())!;
  const dragStartX = capBox.x + 80;
  const dragStartY = capBox.y + capBox.height / 2;
  await page.mouse.move(dragStartX, dragStartY);
  await page.mouse.down();
  await page.mouse.move(dragStartX + 160, dragStartY + 80, { steps: 6 });
  await page.mouse.up();
  const movedCapBox = (await page.locator('#floatWindow').boundingBox())!;
  expect(Math.hypot(movedCapBox.x - capBox.x, movedCapBox.y - capBox.y)).toBeGreaterThan(40);
  await expectPopoverInsideViewport(page);

  // Real interaction 2: hide & summon via Alt+H
  await page.keyboard.press('Alt+h');
  await expect(page.locator('#floatWindow')).toHaveClass(/is-tour-demo-hidden/);
  await expect(page.locator('.tour-hidden-banner')).toBeVisible();
  await page.keyboard.press('Alt+h');
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-tour-demo-hidden/);
  await expect(page.locator('.tour-mission.is-done')).toHaveCount(2);

  // Step 6 -> Step 7 (Rest Horizon)
  await page.locator('[data-tour-act="next"]').click();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-surface', 'rest');
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-morphing/, { timeout: 3000 });
  await expect(page.locator('.tour-popover')).toHaveAttribute('data-step-id', 'rest-horizon');
  await expect(page.locator('.tour-rest-grid')).toContainText('试试看');
  await expect(page.locator('.tour-rest-grid')).toContainText('先放一放');
  await expectPopoverInsideViewport(page);

  // Real interaction: extend rest by +2 min
  await page.locator('[data-act="extend-break"]').click();
  await expect(page.locator('.tour-mission.is-done')).toBeVisible();

  // Step 7 -> Step 8 (Cycle Review / Break Done)
  await page.locator('[data-tour-act="next"]').click();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-phase', 'BREAK_DONE');
  await expect(page.locator('.tour-popover')).toHaveAttribute('data-step-id', 'cycle-review');
  await expect(page.locator('.tour-review-list')).toContainText('我记住了哪些单词');
  await expectPopoverInsideViewport(page);

  // Verify Prev button works cleanly (Step 8 -> Step 7 -> Step 8)
  await page.locator('[data-tour-act="prev"]').click();
  await expect(page.locator('.tour-popover')).toHaveAttribute('data-step-id', 'rest-horizon');
  await page.locator('[data-tour-act="next"]').click();
  await expect(page.locator('.tour-popover')).toHaveAttribute('data-step-id', 'cycle-review');

  // Step 8 -> Step 9 (Tour Ready)
  await page.locator('[data-tour-act="next"]').click();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-surface', 'standard');
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-morphing/, { timeout: 3000 });
  await expect(page.locator('.tour-popover')).toHaveAttribute('data-step-id', 'tour-ready');
  await expectPopoverInsideViewport(page);

  // Finish Tour -> cleanly exits back to real Settings page without touching real data
  await page.locator('[data-tour-act="next"]').click();
  await expect(page.locator('#tourLayer')).toBeHidden();
  await expect(page.locator('body')).not.toHaveClass(/is-tour-active/);
  await expect(page.locator('.subpage-title')).toHaveText('设置');

  // Verify 100% real data isolation back on Home & Tasks
  await page.locator('[data-act="back"]').click();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-phase', 'IDLE');
  await expect(page.locator('.current-task-text')).toHaveText(initialTaskText);
  await expect(page.locator('.hero-clock')).toHaveText(initialClock);

  // Verify user can replay and immediately exit/skip anytime without being trapped
  await page.locator('.home-nav [data-view="settings"]').click();
  await page.locator('[data-act="start-tour"]').click();
  await expect(page.locator('#tourLayer')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#tourLayer')).toBeHidden();
  await expect(page.locator('.subpage-title')).toHaveText('设置');
});

test('entering and exiting tour while a real focus timer is running leaves real timer untouched', async ({
  page
}) => {
  await page.goto('/');
  await expect(page.locator('[data-act="start-focus"]')).toBeVisible();

  // Start a REAL focus session and expand back to standard home to reach settings
  await page.locator('[data-act="start-focus"]').click();
  await expect(page.locator('#floatWindow[data-surface="capsule"]:not(.is-morphing)')).toBeVisible();
  await page.locator('.cap-plus').hover();
  await page.locator('[data-act="to-standard"]').click();
  await expect(page.locator('#floatWindow[data-surface="standard"]:not(.is-morphing)')).toBeVisible();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-phase', 'FOCUSING');

  // Enter tour from Settings (and switch to night theme check in real app stays preserved)
  await page.locator('.home-nav [data-view="settings"]').click();
  await page.locator('[data-act="start-tour"]').click();
  await expect(page.locator('#tourLayer')).toBeVisible();
  // Inside tour sandbox, phase starts cleanly in IDLE demo state
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-phase', 'IDLE');

  // Skip immediately via button -> real FOCUSING timer must still be active and untouched!
  await page.locator('[data-tour-act="skip"]').click();
  await expect(page.locator('#tourLayer')).toBeHidden();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-phase', 'FOCUSING');
});
