import { expect, test } from '@playwright/test';

test('repository link, fixed-size restore button and explicit update confirmation', async ({page}) => {
  await page.goto('/');
  await page.locator('[data-view="settings"]').click();
  const restore = page.locator('[data-act="reset-capsule-size"]');
  await expect(restore.locator('..')).toContainText('拖动四角调节');
  const size = (act: string) => page.locator('[data-act="' + act + '"]').evaluate(el => [el.offsetWidth, el.offsetHeight]);
  expect(await size('reset-capsule-size')).toEqual(await size('open-data-dir'));
  expect(await restore.evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.evaluate(async () => {
    window.open = url => { document.title = String(url); return null; };
    const {updates} = await import(/* @vite-ignore */ String('/src/ipc/updates.ts'));
    let attempts = 0;
    updates.check = async () => {
      if (++attempts === 1) throw Error('offline');
      return attempts === 2 ? null : '1.2.3';
    };
    updates.install = async (v: string) => { document.title = 'installed ' + v; };
  });
  await page.getByRole('button', {name: '打开 Verin GitHub 仓库'}).click();
  await expect(page).toHaveTitle('https://github.com/ban-code-art/Verin');
  const check = page.locator('[data-act="check-update"]');
  await check.click();
  await expect(page.locator('.update-row')).toContainText('更新失败');
  await check.click();
  await expect(page.locator('.update-row')).toContainText('已是最新');
  await check.click();
  await page.locator('[data-act="cancel-update"]').click();
  await expect(page).toHaveTitle('https://github.com/ban-code-art/Verin');
  await check.click();
  await page.locator('[data-act="install-update"]').click();
  await expect(page).toHaveTitle('installed 1.2.3');
});
