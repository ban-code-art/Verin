import { expect, test, type Page } from '@playwright/test';

const diagnostics = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => {
  const errors: string[] = [];
  diagnostics.set(page, errors);
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
});
test.afterEach(({ page }) => expect(diagnostics.get(page)).toEqual([]));

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.locator('[data-act="start-focus"]')).toBeVisible();
}

async function startCapsule(page: Page, advance = false) {
  await ready(page);
  await page.locator('[data-act="start-focus"]').click();
  await expect(page.locator('#floatWindow[data-surface="capsule"]:not(.is-morphing)')).toBeVisible();
  if (advance) {
    await page.evaluate(() => {
      const now = Date.now;
      Date.now = () => now() + 361_000;
    });
    await expect(page.locator('.cap-time')).toHaveText(/^18:/);
  }
  await page.locator('.cap-plus').hover();
}

test('standard interruption replaces navigation without moving the window or controls', async ({ page }) => {
  await startCapsule(page);
  await page.locator('[data-act="to-standard"]').click();
  const win = page.locator('#floatWindow[data-surface="standard"]:not(.is-morphing)');
  await expect(win).toBeVisible();
  const plus = page.locator('.hero-actions [data-act="toggle-slip"]');
  const nav = page.locator('.home-nav');
  const input = page.locator('#slipInput');
  const geometry = () => Promise.all([win.boundingBox(), plus.boundingBox(), page.locator('.hero-clock').boundingBox()]);
  const before = await geometry();
  const slot = await nav.boundingBox();
  for (const key of ['Escape', 'Enter']) {
    await plus.click();
    await expect(input).toBeFocused();
    await expect(nav).toBeHidden();
    await expect(win).not.toHaveClass(/is-slip-open|is-slip-up/);
    await input.fill('还书');
    expect(await geometry()).toEqual(before);
    const box = await input.boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(slot!.y);
    expect(box!.y + box!.height).toBeLessThanOrEqual(slot!.y + slot!.height);
    await input.press(key);
    await expect(nav).toBeVisible();
    await expect(input).toBeHidden();
    expect(await geometry()).toEqual(before);
    await expect(win).toHaveAttribute('data-phase', 'FOCUSING');
  }
  await page.locator('.home-nav [data-view="tasks"]').click();
  const saved = page.locator('.section-fold .task-name', { hasText: '还书' });
  if (!(await saved.isVisible())) await page.locator('[data-act="toggle-later-fold"]').click();
  await expect(saved).toHaveCount(1);
});

test('short completion keeps feedback through the expansion', async ({ page }) => {
  await startCapsule(page);
  await page.locator('[data-act="finish-focus"]').click();
  await expect(page.locator('#toastPill.visible')).toContainText('未满 5 分钟');
  await expect(page.locator('#modalOverlay')).toBeHidden();
});

test('finish sheet joins expansion, cancels back and can finish review directly', async ({ page }) => {
  await startCapsule(page, true);
  const sheet = page.locator('#modalOverlay:not([inert])');
  const opening = page.waitForFunction(() => {
    const overlay = document.querySelector<HTMLElement>('.is-morphing #modalOverlay');
    return overlay && Number(overlay.style.opacity) > 0 && Number(overlay.style.opacity) < 1;
  });
  await page.locator('[data-act="finish-focus"]').click();
  await opening;
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#floatWindow[data-surface="capsule"]:not(.is-morphing)')).toBeVisible();
  await page.locator('.cap-plus').hover();
  await page.locator('[data-act="finish-focus"]').click();
  await expect(sheet).toBeVisible();
  await page.locator('#mOverlearn').click();
  await expect(page.locator('#floatWindow[data-surface="capsule"]:not(.is-morphing)')).toBeVisible();
  await page.locator('.cap-plus').hover();
  await page.locator('[data-act="finish-overlearning"]').click();
  await expect(page.locator('#toastPill.visible')).toContainText('已结束复盘');
});

test('reduced motion and repeated completion leave one usable sheet', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await startCapsule(page, true);
  await page.locator('[data-act="finish-focus"]').evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(page.locator('#modalOverlay:not([inert])')).toBeVisible();
  await page.locator('#modalCloseBtn').click();
  await expect(page.locator('#floatWindow[data-surface="capsule"]:not(.is-morphing)')).toBeVisible();
  await expect(page.locator('#modalOverlay')).toBeHidden();
});

for (const action of ['mEarlyIdle', 'mEarlyBreak', 'timeout']) {
  test('finish sheet closes on ' + action, async ({ page }) => {
    await startCapsule(page, true);
    await page.locator('[data-act="finish-focus"]').click();
    await expect(page.locator('#modalOverlay:not([inert])')).toBeVisible();
    if (action === 'timeout') await finishNaturally(page);
    else await page.locator('#' + action).click();
    await expect(page.locator('#floatWindow')).toHaveAttribute('data-phase', action === 'mEarlyIdle' ? 'IDLE' : 'SHORT_BREAK');
    await expect(page.locator('#floatWindow')).not.toHaveClass(/is-morphing/);
    await expect(page.locator('#modalOverlay')).toBeHidden();
  });
}

async function finishNaturally(page: Page) {
  await page.evaluate(() => {
    const original = Date.now;
    Date.now = () => original() + 1_501_000;
    Object.assign(window, { restoreTestClock: () => { Date.now = original; } });
  });
  await page.waitForFunction(() => document.getElementById('floatWindow')?.dataset.phase === 'SHORT_BREAK');
  await page.evaluate(() => (window as Window & { restoreTestClock: () => void }).restoreTestClock());
}

for (const theme of ['day', 'night']) {
  test(`${theme}: homepage matches prototype geometry`, async ({ page, context }) => {
    await ready(page);
    if (theme === 'night') {
      await page.locator('[data-view="settings"]').click();
      await page.locator('[data-act="set-theme"][data-val="night"]').click();
      await page.locator('[data-act="back"]').click();
    }
    const prototype = await context.newPage();
    await prototype.goto(`/prototype-v3/index.html?scene=home_dial&min=25&theme=${theme}`);
    await Promise.all([page.evaluate(() => document.fonts.ready), prototype.evaluate(() => document.fonts.ready)]);
    const read = (p: Page) => p.evaluate(() => {
      const window = document.querySelector('#floatWindow')!;
      return { width: window.getBoundingClientRect().width, height: window.getBoundingClientRect().height };
    });
    const expected = await read(prototype), actual = await read(page);
    expect(actual.width).toBe(expected.width);
    expect(actual.height).toBeCloseTo(expected.height, 0);
    await page.locator('[data-view="settings"]').click();
    expect(await page.locator('.subpage-body').evaluate(e => getComputedStyle(e).maxHeight)).toBe('468px');
    await prototype.close();
  });
}

test('focus completion animates an intermediate frame and returns to the capsule', async ({ page }) => {
  await ready(page);
  await page.locator('[data-act="start-focus"]').click();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-surface', 'capsule');
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-morphing/);
  const intermediate = page.waitForFunction(() => {
    const windowEl = document.querySelector('#floatWindow[data-surface="rest"].is-morphing');
    const height = windowEl?.getBoundingClientRect().height ?? 0;
    return height > 52 && height < 344;
  }, undefined, { polling: 'raf', timeout: 5000 });
  await finishNaturally(page);
  await intermediate;
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-morphing/, { timeout: 3000 });
  await expect(page.locator('.rest-screen')).toBeVisible();
  await page.locator('[data-act="skip-break"]').click();
  await expect(page.locator('#floatWindow')).toHaveClass(/is-morphing/);
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-morphing/, { timeout: 3000 });
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-surface', 'capsule');
});

test('task stays visible when expanding and collapsing with both timers hidden', async ({ page }) => {
  await ready(page);
  await page.locator('[data-view="settings"]').click();
  for (const key of ['capsuleShowTime', 'capsuleShowProgress']) {
    const toggle = page.locator('[data-key="' + key + '"]');
    if (await toggle.evaluate(el => el.classList.contains('is-on'))) await toggle.click();
    await expect(toggle).not.toHaveClass(/is-on/);
  }
  await page.locator('[data-act="back"]').click();
  await page.locator('[data-act="start-focus"]').click();
  const shell = page.locator('#floatWindow');
  await expect(shell).toHaveAttribute('data-surface', 'capsule');
  await expect(shell).not.toHaveClass(/is-morphing/);
  const title = await page.locator('.cap-task').innerText();
  await expect(page.locator('.cap-time')).toHaveCount(0);
  await page.locator('.cap-plus').hover();
  for (const action of ['to-standard', 'to-capsule']) {
    const mid = page.waitForFunction(() => {
      const w = document.querySelector('#floatWindow.is-morphing');
      if (!w || w.clientHeight < 130 || w.clientHeight > 290) return false;
      const task = w.querySelector('.shared-task-ghost');
      return task && Number(getComputedStyle(task).opacity) > 0.9 ? task.textContent : false;
    }, undefined, { timeout: 4000 });
    await page.locator('[data-act="' + action + '"]').click();
    expect(await (await mid).jsonValue()).toBe(title);
    await expect(shell).not.toHaveClass(/is-morphing/);
  }
});

test('capsule tooltip is styled, delayed and inside the viewport', async ({ page }) => {
  await ready(page);
  await page.locator('[data-act="start-focus"]').click();
  await page.locator('.cap-plus').hover();
  const pause = page.locator('[data-act="pause-focus"]');
  await pause.hover();
  await page.waitForTimeout(150);
  await expect(page.getByRole('tooltip')).toBeHidden();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await expect(page.getByRole('tooltip')).toContainText('暂停专注');
  expect(await pause.getAttribute('title')).toBeNull();
  const rect = await page.getByRole('tooltip').boundingBox();
  expect(rect!.y).toBeGreaterThanOrEqual(0);
  expect(rect!.y + rect!.height).toBeLessThanOrEqual(800);
  await page.mouse.move(0, 0);
  await expect(page.getByRole('tooltip')).toBeHidden();
});

test('hidden focus reveals the rest view and returns to a hidden capsule', async ({ page }) => {
  await ready(page);
  await page.locator('[data-act="start-focus"]').click();
  await page.locator('.cap-plus').hover();
  await page.locator('[data-act="to-standard"]').click();
  await page.locator('#floatWindow').evaluate(e => {
    Object.assign((e as HTMLElement).style, { position: 'fixed', top: '370px', left: '904px' });
  });
  await page.locator('[data-act="hide-window"]').click();
  await expect(page.locator('#floatWindow')).toBeHidden();
  await finishNaturally(page);
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-morphing/, {timeout:3000});
  const box=await page.locator('#floatWindow').boundingBox();
  expect(box!.x+box!.width).toBeLessThanOrEqual(1280);
  expect(box!.y+box!.height).toBeLessThanOrEqual(800);
  await page.locator('[data-act="skip-break"]').click();
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-morphing/, {timeout:3000});
  await expect(page.locator('#floatWindow')).toBeHidden();
});

test('bottom-edge flash note expands upward without pausing', async ({ page }) => {
  await ready(page);
  await page.locator('[data-act="start-focus"]').click();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-surface', 'capsule');
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-morphing/);
  await page.locator('#floatWindow').evaluate(e => {
    Object.assign((e as HTMLElement).style, { position: 'fixed', top: '748px', left: '400px' });
  });
  await page.locator('[data-act="toggle-slip"]').click();
  await expect(page.locator('#capSlip')).toHaveClass(/open-up/);
  await page.locator('#slipInput').fill('回归测试闪念');
  await page.locator('#slipInput').press('Enter');
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-phase', 'FOCUSING');
  await expect(page.locator('#capSlip')).toBeHidden();
});

test('route changes keep the home frame and scroll settings internally', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => document.fonts.ready);
  const shell = page.locator('#floatWindow');
  const home = await shell.boundingBox();
  for (const view of ['tasks', 'stats', 'settings']) {
    await page.locator('.home-nav [data-view="' + view + '"]').click();
    await expect(page.locator('.subpage-header')).toBeVisible();
    expect(await shell.boundingBox()).toEqual(home);
    if (view === 'settings') {
      expect(await page.locator('.subpage-body').evaluate(e => e.scrollHeight > e.clientHeight)).toBe(true);
    }
    await page.locator('[data-act="back"]').click();
    expect(await shell.boundingBox()).toEqual(home);
  }
});

test('reduced motion completes immediately and loads the local serif', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await ready(page);
  await page.locator('[data-act="start-focus"]').click();
  await finishNaturally(page);
  await expect(page.locator('.rest-screen')).toBeVisible();
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-morphing/);
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => [...document.fonts].some(f => f.family === 'Noto Serif SC' && f.status === 'loaded'))).toBe(true);
});

test('task steps, manual session and note editing remain functional', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await ready(page);
  await page.locator('[data-view="tasks"]').click();
  await page.locator('[data-act="new-task-page"]').click();
  await page.locator('#teName').fill('可重复的验收任务');
  await page.locator('#teSubs').fill('步骤一\n步骤二');
  await page.locator('#taskEditForm [type="submit"]').click();
  await expect(page.locator('.task-name').filter({ hasText: '可重复的验收任务' })).toBeVisible();
  await page.locator('[data-act="back"]').click();
  await page.locator('.home-nav [data-view="stats"]').click();
  await page.locator('[data-view="manual-log"]').click();
  await page.locator('#mlMin').fill('45');
  await page.locator('#mlNote').fill('补录验收');
  await page.locator('#manualLogForm [type="submit"]').click();
  await page.locator('.log-row').filter({ hasText: '补录验收' }).click();
  await page.locator('#sdNote').fill('备注更新验收');
  await page.locator('#sessionDetailForm [type="submit"]').click();
  await expect(page.locator('.log-row').filter({ hasText: '备注更新验收' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('capsule action tray fully covers pause button and hover highlight after morph', async ({ page }) => {
  await startCapsule(page);

  const assertCovered = async () => {
    await page.locator('.cap-plus').hover();
    const pauseBtn = page.locator('.cap-btn[data-act="pause-focus"]');
    await expect(pauseBtn).toBeVisible();
    await pauseBtn.hover();
    await expect.poll(async () => {
      return page.evaluate(() => {
        const tray = document.querySelector<HTMLElement>('.cap-bay-tray')?.getBoundingClientRect();
        const pause = document.querySelector<HTMLElement>('.cap-btn[data-act="pause-focus"]')?.getBoundingClientRect();
        const plus = document.querySelector<HTMLElement>('.cap-plus')?.getBoundingClientRect();
        const hl = document.querySelector<HTMLElement>('.cap-pill-hl')?.getBoundingClientRect();
        const hlOp = parseFloat(getComputedStyle(document.querySelector<HTMLElement>('.cap-pill-hl')!).opacity || '0');
        if (!tray || !pause || !plus || !hl || hlOp < 0.9) return null;
        return {
          leftCovered: tray.left <= pause.left - 1 && tray.left <= hl.left - 1,
          rightCovered: tray.right >= plus.right + 1,
          hlAligned: Math.abs(hl.left - pause.left) <= 1.5 && Math.abs(hl.width - pause.width) <= 1.5
        };
      });
    }, { timeout: 3000 }).toEqual({ leftCovered: true, rightCovered: true, hlAligned: true });
  };

  await assertCovered();

  // Round-trip expand -> collapse to verify post-morph cacheDom never shrinks tray width.
  await page.locator('[data-act="to-standard"]').click();
  await expect(page.locator('#floatWindow[data-surface="standard"]:not(.is-morphing)')).toBeVisible();
  await page.locator('.home-header [data-act="to-capsule"]').click();
  await expect(page.locator('#floatWindow[data-surface="capsule"]:not(.is-morphing)')).toBeVisible();
  await assertCovered();
});
