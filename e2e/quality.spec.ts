import { expect, test } from '@playwright/test';

test('unconfirmed delete and timeout keep the unsaved record note', async ({ page }) => {
  await page.goto('/');
  await page.locator('.home-nav [data-view="stats"]').click();
  await page.locator('[data-act="stats-tab"][data-val="records"]').click();
  await page.locator('button.log-row').first().click();
  const note = page.locator('#sdNote');
  await note.fill('draft');
  const del = page.locator('[data-act="delete-session"]');
  await del.click();
  await expect(del).toHaveText('确认删除？');
  expect(await note.inputValue()).toBe('draft');
  await note.fill('draft 2');
  await expect(del).not.toHaveText('确认删除？');
  await expect(note).toHaveValue('draft 2');
  await expect(page.locator('#sdNoteCount')).toHaveText('7/200');
});

test('deep records survive refresh and a late page cannot cross filters', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const { ipc } = await import('/src/ipc/client.ts');
    for (let i = 0; i < 250; i++) await ipc.createManualSession(null, 5, 'row ' + i);
    const query = ipc.queryFocusSessions;
    ipc.queryFocusSessions = async (params) => {
      const result = await query(params);
      if (params.offset === 240 && params.filter === 'all') {
        await new Promise<void>((resolve) => window.addEventListener('release-page', () => resolve(), { once: true }));
      }
      return result;
    };
  });
  await page.locator('.home-nav [data-view="stats"]').click();
  await page.locator('[data-act="stats-tab"][data-val="records"]').click();
  const more = page.locator('[data-act="stats-load-more"]');
  const rows = page.locator('.log-row');
  for (let i = 0; i < 5; i++) await more.click();
  await expect(rows).toHaveCount(240);
  await rows.last().click();
  await page.locator('.back-btn').click();
  await expect(rows).toHaveCount(240);
  await more.click();
  await expect(more).toBeDisabled();
  await page.locator('[data-act="stats-filter"][data-val="valid"]').click();
  await page.evaluate(() => window.dispatchEvent(new Event('release-page')));
  await expect(more).toBeEnabled();
  await expect(rows).toHaveCount(40);
});

test('failed quick add keeps input for retry', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const { ipc } = await import('/src/ipc/client.ts');
    const create = ipc.createTask;
    ipc.createTask = async () => {
      ipc.createTask = create;
      throw new Error('test write failure');
    };
  });
  await page.locator('.home-nav [data-view="tasks"]').click();
  const input = page.locator('#taskQuickInput');
  await input.fill('retry task');
  await input.press('Enter');
  await expect(input).toHaveValue('retry task');
  await input.press('Enter');
  await expect(page.locator('.task-name').filter({ hasText: 'retry task' })).toHaveCount(1);
});
