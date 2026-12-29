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

test('overview trend switches between pomos and duration with interactive day detail', async ({
  page
}) => {
  await page.goto('/');
  const shell = page.locator('#floatWindow');
  await expect(shell).toHaveAttribute('data-surface', 'standard');
  const homeBox = await shell.boundingBox();

  await page.locator('.home-nav [data-view="stats"]').click();
  await expect(page.locator('#trendDetailLine')).toContainText('今天 · 2 番茄 · 50m');

  // Switch 7-day trend metric from 番茄数 -> 专注时长
  await page.locator('[data-act="stats-trend-metric"][data-val="duration"]').click();
  await expect(page.locator('.t-col.is-selected .t-val')).toHaveText('50m');

  // Pick a prior day column via click & verify detail strip updates
  const firstCol = page.locator('.t-col').first();
  await firstCol.click();
  await expect(firstCol).toHaveClass(/is-selected/);
  await expect(page.locator('#trendDetailLine')).toContainText('0 番茄 · 0m');

  // Frame size remains strictly invariant
  expect(await shell.boundingBox()).toEqual(homeBox);
});

test('records filter, short aborted duration in seconds, and backdated manual log with presets', async ({
  page
}) => {
  await page.goto('/');

  // Start focus and immediately abort (<5s) -> creates a short aborted session
  await page.locator('[data-act="start-focus"]').click();
  await expect(page.locator('#floatWindow[data-surface="capsule"]:not(.is-morphing)')).toBeVisible();
  await page.locator('.cap-plus').hover();
  await page.locator('[data-act="to-standard"]').click();
  await expect(page.locator('#floatWindow[data-surface="standard"]:not(.is-morphing)')).toBeVisible();
  await page.locator('[data-act="abort-focus"]').click();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-phase', 'IDLE');

  // Open Records -> 学习记录: short abort displays seconds (NOT inflated to 1m)
  await page.locator('.home-nav [data-view="stats"]').click();
  await page.locator('[data-act="stats-tab"][data-val="records"]').click();
  const abortedRow = page.locator('button.log-row').filter({ hasText: '已结束' }).first();
  await expect(abortedRow).toBeVisible();
  await expect(abortedRow.locator('.log-meta')).toContainText(/秒/);

  // Filter to 仅有效 -> aborted row disappears; back to 全部 -> reappears
  await page.locator('[data-act="stats-filter"][data-val="valid"]').click();
  await expect(page.locator('button.log-row').filter({ hasText: '已结束' })).toHaveCount(0);
  await page.locator('[data-act="stats-filter"][data-val="all"]').click();
  await expect(abortedRow).toBeVisible();

  // Open + 补录: check task optgroup, use 45m preset, pick 昨天, fill note, verify preview & submit
  await page.locator('[data-view="manual-log"]').click();
  await expect(page.locator('#mlTask optgroup[label="进行中"]')).toHaveCount(1);
  await page.locator('[data-ml-preset="45"]').click();
  await expect(page.locator('#mlMin')).toHaveValue('45');
  await page.locator('[data-ml-date-mode="yesterday"]').click();
  await expect(page.locator('#mlRangePreview')).toContainText('昨天');
  await page.locator('#mlNote').fill('昨晚离线精读');
  await expect(page.locator('#mlNoteCount')).toHaveText('6/200');
  await page.locator('#manualLogForm [type="submit"]').click();

  // Lands back on records tab with yesterday divider & manual tag
  await expect(page.locator('.day-divider').filter({ hasText: '昨天' })).toBeVisible();
  await expect(page.locator('button.log-row').filter({ hasText: '昨晚离线精读' })).toContainText('补录');

  // Overview reflects +45m in 本周累计 without inflating 今日番茄
  await page.locator('[data-act="stats-tab"][data-val="stats"]').click();
  await expect(page.locator('.stat-strip .stat-num').nth(0)).toHaveText('50m');
  await expect(page.locator('.stat-strip .stat-num').nth(1)).toHaveText('1h 35m');
  await expect(page.locator('.stat-strip .stat-num').nth(2)).toHaveText('2');
});

test('session detail metadata, two-step delete rolls back task credits, and 4s undo restores cleanly', async ({
  page
}) => {
  await page.goto('/');

  // Open Records -> 学习记录 -> open paused completed session (has pauseCount=1, pausedSec=120)
  await page.locator('.home-nav [data-view="stats"]').click();
  await page.locator('[data-act="stats-tab"][data-val="records"]').click();
  const pausedRow = page.locator('button.log-row').filter({ hasText: '暂停 1 次（2m）' }).first();
  await expect(pausedRow).toBeVisible();
  await pausedRow.click();

  // Verify full metadata grid + status badge + note counter
  await expect(page.locator('.session-detail-head .log-tag')).toHaveText('完整');
  await expect(page.locator('.session-meta-grid')).toContainText('+1 完整番茄');
  await expect(page.locator('.session-meta-grid')).toContainText('暂停 1 次 · 2m');
  await expect(page.locator('#sdNoteCount')).toHaveText('0/200');

  // Two-step delete confirmation: first click arms without deleting
  const delBtn = page.locator('[data-act="delete-session"]');
  await delBtn.click();
  await expect(delBtn).toHaveText('确认删除？');
  await expect(page.locator('#sessionDetailForm')).toBeVisible();

  // Second click deletes and shows 4s Undo toast
  await delBtn.click();
  await expect(page.locator('#toastPill .toast-undo-btn[data-act="undo-delete-session"]')).toBeVisible();
  await expect(page.locator('button.log-row').filter({ hasText: '暂停 1 次（2m）' })).toHaveCount(0);

  // Undo restores the record losslessly
  await page.locator('#toastPill .toast-undo-btn[data-act="undo-delete-session"]').click();
  await expect(page.locator('button.log-row').filter({ hasText: '暂停 1 次（2m）' })).toBeVisible();

  // Delete permanently (twice) -> verify task page donePomo rolls back from 2 番茄 -> 1 番茄!
  await page.locator('button.log-row').filter({ hasText: '暂停 1 次（2m）' }).click();
  await page.locator('[data-act="delete-session"]').click();
  await page.locator('[data-act="delete-session"]').click();
  await expect(page.locator('.subpage-title')).toHaveText('记录与统计');

  // Check Overview stats dropped to 1 pomo / 25m
  await page.locator('[data-act="stats-tab"][data-val="stats"]').click();
  await expect(page.locator('.stat-strip .stat-num').nth(0)).toHaveText('25m');
  await expect(page.locator('.stat-strip .stat-num').nth(2)).toHaveText('1');

  // Return Home -> Tasks -> verify task 1 rolled back to 1 番茄
  await page.locator('[data-act="back"]').click();
  await page.locator('.home-nav [data-view="tasks"]').click();
  const firstTask = page.locator('.task-item').filter({ hasText: '精读操作系统虚拟内存与多级页表' });
  await expect(firstTask).toContainText('1 番茄');
});
