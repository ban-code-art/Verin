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

test('P0-1: returning home from BREAK_DONE cleanly resets to IDLE with working dial, Space, and quick-strike', async ({
  page
}) => {
  await installClockOffset(page);
  await page.goto('/');
  const win = page.locator('#floatWindow');

  // Start focus -> advance full 25m -> enters SHORT_BREAK
  await page.locator('[data-act="start-focus"]').click();
  await expect(win).toHaveAttribute('data-surface', 'capsule');
  await expect(win).not.toHaveClass(/is-morphing/);

  await advanceClock(page, 25 * 60 * 1000 + 2000);
  await expect(win).toHaveAttribute('data-phase', 'SHORT_BREAK');
  await expect(win).toHaveAttribute('data-surface', 'rest');
  await expect(win).not.toHaveClass(/is-morphing/);

  // Advance full 5m break -> enters BREAK_DONE
  await advanceClock(page, 5 * 60 * 1000 + 2000);
  await expect(win).toHaveAttribute('data-phase', 'BREAK_DONE');
  await expect(page.locator('.rest-actions [data-act="to-standard"]')).toBeVisible();

  // Click 「返回主页」 -> MUST exit BREAK_DONE into IDLE (not stay stuck in BREAK_DONE!)
  await page.locator('.rest-actions [data-act="to-standard"]').click();
  await expect(win).toHaveAttribute('data-surface', 'standard');
  await expect(win).toHaveAttribute('data-phase', 'IDLE');
  await expect(win).not.toHaveClass(/is-morphing/);
  await expect(page.locator('#vernierDial')).toBeVisible();
  await expect(page.locator('.hero-clock')).toContainText('25:00');

  // Pressing Space starts a fresh focus round cleanly
  await page.keyboard.press('Space');
  await expect(win).toHaveAttribute('data-phase', 'FOCUSING');
});

test('P0-2: deleting active focusing task after >=60s preserves segmented focus record without error', async ({
  page
}) => {
  await installClockOffset(page);
  await page.goto('/');
  const win = page.locator('#floatWindow');

  // Start focus on task 1, run 3 minutes (>= 60s), expand to home
  await page.locator('[data-act="start-focus"]').click();
  await expect(win).toHaveAttribute('data-surface', 'capsule');
  await expect(win).not.toHaveClass(/is-morphing/);
  await advanceClock(page, 185_000);

  await page.locator('.cap-bar').hover();
  await page.locator('[data-act="to-standard"]').click();
  await expect(win).toHaveAttribute('data-surface', 'standard');
  await expect(win).not.toHaveClass(/is-morphing/);

  // Go to Tasks page and delete the active focusing task (id=1)
  await page.locator('.home-nav [data-view="tasks"]').click();
  await page.locator('[data-act="delete-task"][data-id="1"]').click();

  // Return home: focus continues smoothly on the next open task without error
  await page.locator('[data-act="back"]').click();
  await expect(win).toHaveAttribute('data-phase', 'FOCUSING');
  await expect(page.locator('.current-task-text')).not.toContainText('精读操作系统');

  // Open Records -> 学习记录: the 3m slice for the deleted task is preserved with its title snapshot
  await page.locator('.home-nav [data-view="stats"]').click();
  await page.locator('[data-act="stats-tab"][data-val="records"]').click();
  const sliceRow = page
    .locator('button.log-row')
    .filter({ hasText: '精读操作系统虚拟内存与多级页表' })
    .filter({ hasText: '提前结束' })
    .first();
  await expect(sliceRow).toBeVisible();
  await expect(sliceRow.locator('.log-meta')).toContainText('3m');
});

test('P0-5: OVERLEARNING hides capsule pause control, ignores Space pause, and completes cleanly', async ({
  page
}) => {
  await installClockOffset(page);
  await page.goto('/');
  const win = page.locator('#floatWindow');

  // Start focus, advance > 5m, click finish -> choose Overlearning
  await page.locator('[data-act="start-focus"]').click();
  await expect(win).toHaveAttribute('data-surface', 'capsule');
  await expect(win).not.toHaveClass(/is-morphing/);
  await advanceClock(page, 6 * 60 * 1000 + 5_000);

  await page.locator('.cap-bar').hover();
  await page.locator('[data-act="finish-focus"]').click();
  await expect(page.locator('#mOverlearn')).toBeVisible();
  await page.locator('#mOverlearn').click();

  // Back in capsule under OVERLEARNING: pause button MUST NOT exist
  await expect(win).toHaveAttribute('data-surface', 'capsule');
  await expect(win).toHaveAttribute('data-phase', 'OVERLEARNING');
  await expect(win).not.toHaveClass(/is-morphing/);
  await expect(page.locator('[data-act="pause-focus"]')).toHaveCount(0);

  // Space must NOT degrade OVERLEARNING into PAUSED
  await page.keyboard.press('Space');
  await expect(win).toHaveAttribute('data-phase', 'OVERLEARNING');

  // Finish overlearning cleanly returns to IDLE
  await page.locator('.cap-bar').hover();
  await page.locator('[data-act="finish-overlearning"]').click();
  await expect(win).toHaveAttribute('data-phase', 'IDLE');
  await expect(win).toHaveAttribute('data-surface', 'standard');
});

test('P1-4 & P1-5: vernier snap persists across immediate navigation and quick task form ignores duplicate submit', async ({
  page
}) => {
  await page.goto('/');
  const win = page.locator('#floatWindow');
  await expect(win).toHaveAttribute('data-surface', 'standard');

  // Click 90m bound and IMMEDIATELY navigate to Tasks before spring animation finishes
  await page.locator('[data-act="snap-focus-min"][data-val="90"]').click();
  await page.locator('.home-nav [data-view="tasks"]').click();
  await expect(page.locator('#taskQuickInput')).toBeVisible();

  // Rapidly dispatch two submit events back-to-back -> only 1 task is created
  await page.locator('#taskQuickInput').fill('防重复提交测试任务');
  await page.evaluate(() => {
    const form = document.getElementById('taskQuickForm') as HTMLFormElement | null;
    form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await expect(page.locator('.task-item').filter({ hasText: '防重复提交测试任务' })).toHaveCount(1);

  // Return home: the 90m focus duration flushed cleanly and is still 90:00
  await page.locator('[data-act="back"]').click();
  await expect(page.locator('.hero-clock')).toContainText('90:00');
});
