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

async function installClockOffset(page: Page) {
  await page.addInitScript(() => {
    const origNow = Date.now.bind(Date);
    let offset = 0;
    (window as unknown as { __advanceMs: (ms: number) => void }).__advanceMs = (ms: number) => {
      offset += ms;
    };
    Date.now = () => origNow() + offset;
  });
}

async function advanceClock(page: Page, ms: number) {
  await page.evaluate((delta) => {
    (window as unknown as { __advanceMs: (m: number) => void }).__advanceMs(delta);
  }, ms);
}

test('free focus stays orange and only accumulated pause time turns red', async ({ page }) => {
  await page.goto('/');
  await page.locator('.current-task-trigger').click();
  await page.locator('[data-act="pick-current"][data-id="0"]').click();
  await page.locator('[data-act="start-focus"]').click();
  const orange = 'rgb(191, 96, 14)';
  const red = 'rgb(181, 56, 38)';
  await expect(page.locator('.cap-time')).toHaveCSS('color', orange);
  await page.locator('.cap-plus').hover();
  await page.locator('[data-act="to-standard"]').click();
  await expect(page.locator('.hero-clock')).toHaveCSS('color', orange);
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-morphing/);
  await page.locator('.hero-actions [data-act="pause-focus"]').click();
  await expect(page.locator('[data-live-pause]')).toHaveCSS('color', red);
  await expect(page.locator('.hero-clock')).toHaveCSS('color', orange);
});

test('paused expansion keeps the pause clock separate from the remaining time', async ({ page }) => {
  await installClockOffset(page);
  await page.goto('/');
  await page.locator('[data-act="start-focus"]').click();
  const win = page.locator('#floatWindow');
  await expect(win).toHaveAttribute('data-surface', 'capsule');
  await expect(win).not.toHaveClass(/is-morphing/);
  await page.locator('.cap-plus').hover();
  await page.locator('[data-act="pause-focus"]').click();
  await expect(win).toHaveAttribute('data-phase', 'PAUSED');
  await expect(page.locator('.cap-time')).toHaveCSS('color', 'rgb(181, 56, 38)');
  await advanceClock(page, 241_000);
  await expect(page.locator('[data-cap-marquee]')).toBeVisible();
  await page.locator('[data-act="to-standard"]').click();
  await expect(win).toHaveClass(/is-morphing/);
  await expect(page.locator('.shared-clock-ghost, .shared-task-ghost')).toHaveCount(0);
  await expect(win).not.toHaveClass(/is-morphing/);
  await expect(page.locator('[data-live-pause]')).toContainText('04:');
  await expect(page.locator('.hero-clock')).toHaveText(/^2[45]:/);
});

test('capsule pause accumulates task pause, flips filament forward, escalates stages & shows warning card', async ({
  page
}) => {
  await installClockOffset(page);
  await page.goto('/');
  await expect(page.locator('[data-act="start-focus"]')).toBeVisible();

  // Start focus -> enters capsule
  await page.locator('[data-act="start-focus"]').click();
  const win = page.locator('#floatWindow');
  await expect(win).toHaveAttribute('data-surface', 'capsule');
  await expect(win).not.toHaveClass(/is-morphing/);

  // Advance focus by 14 minutes -> 11 minutes remaining, filament shrinks right-to-left (~44% left)
  await advanceClock(page, 14 * 60_000);
  await expect(page.locator('.cap-time')).toHaveText(/^1[01]:/);
  const focusFilamentWidth = await page.locator('#topFilamentFill').evaluate((el) => new DOMMatrix(el.style.transform).a * 100);
  expect(focusFilamentWidth).toBeGreaterThan(40);
  expect(focusFilamentWidth).toBeLessThan(50);

  // Pause -> displays cumulative pause starting at 00:00 & filament flips to forward growth near 0%
  await page.locator('.cap-plus').hover();
  await page.locator('[data-act="pause-focus"]').click();
  await expect(win).toHaveAttribute('data-phase', 'PAUSED');
  await expect(win).toHaveAttribute('data-pause-stage', '1');
  await expect(page.locator('.cap-time')).toHaveText(/^00:0/);
  const pauseStartFilament = await page.locator('#topFilamentFill').evaluate((el) => new DOMMatrix(el.style.transform).a * 100);
  expect(pauseStartFilament).toBeLessThan(10);

  // Pause for 2 minutes, resume, then pause again -> MUST continue from 02:00 instead of resetting!
  await advanceClock(page, 120_000);
  await expect(page.locator('.cap-time')).toHaveText(/^02:/);
  await page.locator('[data-act="resume-focus"]').click();
  await expect(win).toHaveAttribute('data-phase', 'FOCUSING');
  await expect(page.locator('.cap-time')).toHaveText(/^1[01]:/);

  await page.locator('.cap-plus').hover();
  await page.locator('[data-act="pause-focus"]').click();
  await expect(page.locator('.cap-time')).toHaveText(/^02:/);

  // Advance another 2 minutes (total 4m -> Stage 2 horizontal marquee)
  await advanceClock(page, 120_000);
  await expect(win).toHaveAttribute('data-pause-stage', '2');
  await expect(page.locator('.cap-task-wrap.is-marquee')).toBeVisible();
  const stage2Filament = await page.locator('#topFilamentFill').evaluate((el) => new DOMMatrix(el.style.transform).a * 100);
  expect(stage2Filament).toBeGreaterThan(25);

  // Advance another 3 minutes (total 7m > half of 11m remaining -> Stage 3 Warning Card!)
  await advanceClock(page, 180_000);
  await expect(win).toHaveAttribute('data-pause-stage', '3');
  await expect(win).toHaveClass(/is-pause-warning/);
  await expect(page.locator('[data-pause-warning-card]')).toBeVisible();
  await expect(page.locator('[data-pwc-title]')).toContainText('停滞');

  // Dismiss warning card back to capsule cleanly
  await page.locator('[data-act="warning-dismiss"]').click();
  await expect(win).not.toHaveClass(/is-pause-warning/);
  await expect(page.locator('.cap-bar')).toBeVisible();

  // Advance to Stage 4 (total 15m > 11m remaining) -> Warning Card unfolds again; click resume!
  await advanceClock(page, 8 * 60_000);
  await expect(win).toHaveAttribute('data-pause-stage', '4');
  await expect(page.locator('[data-pause-warning-card]')).toBeVisible();
  await page.locator('[data-act="warning-resume"]').click();
  await expect(win).toHaveAttribute('data-phase', 'FOCUSING');
  await expect(win).not.toHaveClass(/is-pause-warning/);
});

test('settings lightweight toggle disables automatic pause warning card expansion', async ({ page }) => {
  await installClockOffset(page);
  await page.goto('/');
  await page.locator('[data-view="settings"]').click();
  const toggle = page.locator('[data-key="pauseWarningCardEnabled"]');
  await expect(toggle).toHaveClass(/is-on/);
  await toggle.click();
  await expect(toggle).not.toHaveClass(/is-on/);
  await page.locator('[data-act="back"]').click();

  await page.locator('[data-act="start-focus"]').click();
  await expect(page.locator('#floatWindow[data-surface="capsule"]:not(.is-morphing)')).toBeVisible();
  await page.locator('.cap-plus').hover();
  await page.locator('[data-act="pause-focus"]').click();

  // Advance 12 minutes -> enters Stage 3/4 color & marquee, but Warning Card does NOT open!
  await advanceClock(page, 12 * 60_000);
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-pause-stage', '3');
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-pause-warning/);
  await expect(page.locator('[data-pause-warning-card]')).toHaveCount(0);
});

test('home quick strike-off rotates tasks smoothly, supports undo, inline empty write, focus handoff & reset round', async ({
  page
}) => {
  await installClockOffset(page);
  await page.goto('/');

  // Measure clock Y position RELATIVE to #floatWindow before & after crossing off to guarantee fixed task bar stability
  const clockOffsetY = async () => {
    const winBox = await page.locator('#floatWindow').boundingBox();
    const clkBox = await page.locator('.hero-clock').boundingBox();
    return clkBox!.y - winBox!.y;
  };
  const clockBefore = await clockOffsetY();
  const firstTitle = await page.locator('.current-task-text').innerText();

  // Strike off task 1 in IDLE -> rotates to task 2 + shows 4s Undo pill
  await page.locator('[data-act="quick-complete-task"]').click();
  await expect(page.locator('.current-task-text')).not.toHaveText(firstTitle);
  const secondTitle = await page.locator('.current-task-text').innerText();
  expect(Math.abs((await clockOffsetY()) - clockBefore)).toBeLessThanOrEqual(1);
  await expect(page.locator('#toastPill .toast-undo-btn')).toBeVisible();

  // Click Undo -> restores task 1 cleanly
  await page.locator('#toastPill .toast-undo-btn').click();
  await expect(page.locator('.current-task-text')).toHaveText(firstTitle);

  // Start focus, expand to Home, run 10m, strike off task 1 -> stays FOCUSING on remaining 15m with task 2!
  await page.locator('[data-act="start-focus"]').click();
  await expect(page.locator('#floatWindow[data-surface="capsule"]:not(.is-morphing)')).toBeVisible();
  await page.locator('.cap-plus').hover();
  await page.locator('[data-act="to-standard"]').click();
  await expect(page.locator('#floatWindow[data-surface="standard"]:not(.is-morphing)')).toBeVisible();

  await advanceClock(page, 10 * 60_000);
  await page.locator('[data-act="quick-complete-task"]').click();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-phase', 'FOCUSING');
  await expect(page.locator('.current-task-text')).toHaveText(secondTitle);

  // One-click ↺ 重置新轮 returns directly to IDLE mechanical vernier dial!
  await expect(page.locator('[data-act="reset-active-round"]')).toBeVisible();
  await page.locator('[data-act="reset-active-round"]').click();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-phase', 'IDLE');
  await expect(page.locator('#vernierDial')).toBeVisible();

  // Cross off remaining tasks (2 and 3) -> empty list opens inline write form right in Home!
  await page.locator('[data-act="quick-complete-task"]').click();
  await expect(page.locator('.current-task-text')).not.toHaveText(secondTitle);
  await page.locator('[data-act="quick-complete-task"]').click();
  await expect(page.locator('#homeInlineTaskInput')).toBeVisible();
  expect(Math.abs((await clockOffsetY()) - clockBefore)).toBeLessThanOrEqual(1);

  // Type a brand-new task directly in place and press Enter!
  await page.locator('#homeInlineTaskInput').fill('原位直写的新目标');
  await page.locator('#homeInlineTaskInput').press('Enter');
  await expect(page.locator('.current-task-text')).toHaveText('原位直写的新目标');

  // Start focus -> Pause -> Strike off while PAUSED -> exits pause cleanly to IDLE vernier dial!
  await page.locator('[data-act="start-focus"]').click();
  await expect(page.locator('#floatWindow[data-surface="capsule"]:not(.is-morphing)')).toBeVisible();
  await page.locator('.cap-plus').hover();
  await page.locator('[data-act="to-standard"]').click();
  await expect(page.locator('#floatWindow[data-surface="standard"]:not(.is-morphing)')).toBeVisible();
  await page.locator('[data-act="pause-focus"]').click();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-phase', 'PAUSED');
  await page.locator('[data-act="quick-complete-task"]').click();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-phase', 'IDLE');
  await expect(page.locator('#vernierDial')).toBeVisible();
});

test('hidden paused capsule reveals warning card at stage 3 and hides back on dismiss', async ({ page }) => {
  await installClockOffset(page);
  await page.goto('/');
  await page.locator('[data-act="start-focus"]').click();
  const win = page.locator('#floatWindow');
  await expect(win).toHaveAttribute('data-surface', 'capsule');
  await expect(win).not.toHaveClass(/is-morphing/);

  // Enter pause, expand to Home briefly to click hide-window? Better: pause via spacebar in capsule, then hide!
  await page.locator('.cap-plus').hover();
  await page.locator('[data-act="pause-focus"]').click();
  await expect(win).toHaveAttribute('data-phase', 'PAUSED');

  // Hide the paused capsule via window hide path (switch to standard -> hide, or trigger hide directly)
  await page.locator('[data-act="to-standard"]').click();
  await expect(win).toHaveAttribute('data-surface', 'standard');
  await page.locator('[data-act="to-capsule"]').click();
  await expect(win).toHaveAttribute('data-surface', 'capsule');
  await expect(win).not.toHaveClass(/is-morphing/);
  await page.evaluate(() => {
    // Simulate Alt+H hide in browser preview
    const btn = document.createElement('button');
    btn.dataset.act = 'hide-window';
    document.body.appendChild(btn);
    btn.click();
    btn.remove();
  });
  await expect(win).toBeHidden();

  // Advance pause by 9 minutes -> Stage 3 reveals Warning Card even from hidden!
  await advanceClock(page, 9 * 60_000);
  await expect(win).toBeVisible();
  await expect(page.locator('[data-pause-warning-card]')).toBeVisible();

  // Dismissing returns cleanly to hidden state!
  await page.locator('[data-act="warning-dismiss"]').click();
  await expect(win).toBeHidden();
});
