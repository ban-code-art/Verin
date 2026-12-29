import { expect, test } from '@playwright/test';

test('resize follows the latest pointer while canvas setup is delayed and cleans up on failure', async ({page}) => {
  await page.goto('/');
  await page.locator('[data-act="start-focus"]').click();
  const win = page.locator('#floatWindow');
  await expect(win).toHaveAttribute('data-surface', 'capsule');
  await expect(win).not.toHaveClass(/is-morphing/);
  await page.evaluate(async () => {
    const {ipc} = await import(String('/src/ipc/client.ts'));
    const begin = ipc.beginCapsuleResize;
    ipc.beginCapsuleResize = async (...args: unknown[]) => {
      const canvas = await begin(...args);
      await new Promise<void>(resolve => window.addEventListener('test-release', () => resolve(), {once:true}));
      return canvas;
    };
    ipc.endCapsuleResize = async () => { throw Error('test: save failed'); };
  });
  const b = (await win.boundingBox())!;
  const x = b.x + b.width - 8, y = b.y + b.height - 6;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 8, y);
  await page.mouse.move(x + 155, y + 55);
  await page.evaluate(() => window.dispatchEvent(new Event('test-release')));
  await expect.soft(win).toHaveAttribute('data-cap-arch', 'studio-card', {timeout: 1500});
  await page.mouse.up();
  await expect.poll(async () => Math.round((await win.boundingBox())!.width)).toBe(Math.round(b.width));
});

test('a hidden or reduced-motion title sleeps and resumes without a pointer event', async ({page}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const {ipc} = await import(String('/src/ipc/client.ts'));
    const id = (await ipc.getBootstrapState()).runtime.currentTaskId;
    await ipc.updateTask(id, 'A long task for testing '.repeat(4), '', []);
  });
  await page.locator('[data-act="start-focus"]').click();
  const win = page.locator('#floatWindow');
  await expect(win).toHaveAttribute('data-surface', 'capsule');
  await expect(win).not.toHaveClass(/is-morphing/);
  const track = page.locator('.is-looping [data-cap-loop-track]');
  const position = () => track.evaluate(el => new DOMMatrix(el.style.transform).e);
  await expect.poll(position).toBeLessThan(-1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(100);
  const stationary = await position();
  await page.waitForTimeout(250);
  expect(await position()).toBe(stationary);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(position).toBeLessThan(stationary);
  await page.evaluate(async () => (await import(String('/src/ipc/client.ts'))).ipc.hideWindow());
  await expect(win).toHaveClass(/is-hidden-capsule/);
  const hidden = await position();
  await page.waitForTimeout(2000);
  expect(await position()).toBe(hidden);
  await page.evaluate(async () => (await import(String('/src/ipc/client.ts'))).ipc.showWindow());
  await expect.poll(position).toBeLessThan(-1);
});
