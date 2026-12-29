// Requires a built Windows Release executable. Uses isolated data and real Win32/IPC calls.
import { chromium, expect } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const auditDir = resolve('.build/audit');
mkdirSync(auditDir, { recursive: true });
const dataDir = mkdtempSync(resolve(auditDir, 'taskbar-data-'));
const executable = resolve(process.env.FLOATTODO_TEST_EXE ?? 'src-tauri/target/release/floattodo.exe');
const report = { dataDir, executable, checks: {} };
let app, browser, page, originalCursor;
const probe = (action = 'Inspect', args = []) => {
  const result = execFileSync('pwsh', ['-NoProfile', '-File', 'scripts/native-taskbar-probe.ps1',
    '-AppProcessId', String(app.pid), '-Action', action, ...args], { encoding: 'utf8', windowsHide: true });
  return result.trim() ? JSON.parse(result) : undefined;
};
const cursor = (x, y) => probe('Cursor', ['-X', String(x), '-Y', String(y)]);
const invoke = (command, args = {}) => page.evaluate(({ command, args }) =>
  window.__TAURI_INTERNALS__.invoke(command, args), { command, args });
const mutate = async (command, args) => {
  const snapshot = await invoke(command, args);
  await invoke('plugin:event|emit', { event: 'state:snapshot', payload: snapshot });
  return snapshot;
};
const geometry = r => ({ x: r.x, y: r.y, width: r.width, height: r.height });
async function launch() {
  // A stopped WebView2 can briefly retain its old CDP listener; each launch uses a new port.
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  app = spawn(executable, ['--data-dir', dataDir], {
    windowsHide: true, stdio: 'ignore',
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      `--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --remote-debugging-port=${port}` },
  });
  const deadline = Date.now() + 20000;
  while (true) {
    if (app.exitCode !== null) throw new Error(`FloatTodo exited: ${app.exitCode}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (response.ok) {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        break;
      }
    } catch { /* WebView2 is still starting. */ }
    if (Date.now() > deadline) throw new Error('WebView2 CDP did not become available');
    await delay(100);
  }
  await expect.poll(() => browser.contexts()[0].pages().some(p => p.url().includes('tauri.localhost'))).toBe(true);
  page = browser.contexts()[0].pages().find(p => p.url().includes('tauri.localhost'));
  await expect(page.locator('#floatWindow')).toBeVisible();
  page.on('pageerror', error => (report.errors ??= []).push(error.message));
}
async function stop() {
  await browser?.close();
  browser = undefined;
  if (app && app.exitCode === null) {
    const exited = new Promise(resolve => app.once('exit', resolve));
    app.kill();
    await exited;
  }
}
try {
  await launch();
  expect(probe().trayOnly).toBe(true);
  await mutate('set_surface', { surface: 'capsule' });
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-surface', 'capsule');
  const initial = probe();
  expect(initial.trayOnly).toBe(true);
  originalCursor = initial.cursor;
  expect(initial.work.Bottom).toBeLessThan(initial.monitor.Bottom);
  cursor(initial.x + Math.floor(initial.width / 2), initial.y + 2);
  const foreground = probe().foreground;
  await invoke('begin_window_drag');
  cursor(initial.x + Math.floor(initial.width / 2), initial.monitor.Bottom - 1);
  await invoke('step_window_drag');
  await invoke('end_window_drag');
  const bottom = probe('Capture', ['-CapturePath', resolve(auditDir, 'native-taskbar.png')]);
  report.checks.drag = bottom;
  expect(bottom.bottom).toBe(bottom.monitor.Bottom);
  expect(bottom.bottom).toBeGreaterThan(bottom.work.Bottom);
  expect(bottom.topmost).toBe(true);
  expect(bottom.pointRoot).toBe(bottom.handle);
  // An external foreground window may change while the user works; the drag must not take focus.
  if (foreground !== bottom.handle) expect(bottom.foreground).not.toBe(bottom.handle);
  report.checks.dragFocus = { before: foreground, after: bottom.foreground };

  await invoke('hide_window');
  const hidden = probe();
  expect(hidden.visible).toBe(false);
  await invoke('show_window');
  const shown = probe();
  expect(geometry(shown)).toEqual(geometry(bottom));
  expect(shown.pointRoot).toBe(shown.handle);
  expect(shown.foreground).not.toBe(shown.handle);
  report.checks.showFocus = { before: hidden.foreground, after: shown.foreground };
  report.checks.hiddenRecovery = geometry(shown);

  await page.locator('.cap-bar').hover();
  await page.locator('[data-act="toggle-slip"]').click();
  await expect(page.locator('#capSlip')).toHaveClass(/open-up/);
  await page.waitForFunction(() => innerHeight === 100);
  const expanded = probe();
  expect(expanded.bottom).toBe(bottom.bottom);
  expect(expanded.height).toBe(bottom.height + Math.round(48 * bottom.dpi / 96));
  await page.locator('#slipInput').press('Escape');
  await page.waitForFunction(() => innerHeight === 52);
  expect(geometry(probe())).toEqual(geometry(bottom));
  report.checks.slip = { expanded: geometry(expanded), restored: geometry(bottom) };

  await mutate('start_focus');
  await mutate('confirm_finish_focus', { choice: 'early_break' });
  await expect(page.locator('#floatWindow')).toHaveClass(/is-morphing/);
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-morphing/, { timeout: 5000 });
  const rest = probe();
  expect(rest.bottom).toBeLessThanOrEqual(rest.work.Bottom);
  expect(rest.right).toBeLessThanOrEqual(rest.work.Right);
  expect(await page.evaluate(() => ({ w: innerWidth, h: innerHeight }))).toEqual({ w: 376, h: 344 });
  await page.locator('[data-act="skip-break"]').click();
  await expect(page.locator('#floatWindow')).toHaveClass(/is-morphing/);
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-morphing/, { timeout: 5000 });
  expect(geometry(probe())).toEqual(geometry(bottom));
  report.checks.restRoundtrip = { rest: geometry(rest), capsule: geometry(bottom) };

  await stop();
  await launch();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-surface', 'capsule');
  const restarted = probe();
  expect(geometry(restarted)).toEqual(geometry(bottom));
  expect(restarted.pointRoot).toBe(restarted.handle);
  report.checks.restart = geometry(restarted);

  await invoke('update_settings', { patch: { pinned: false } });
  expect(probe().topmost).toBe(false);
  cursor(restarted.x + Math.floor(restarted.width / 2), restarted.y + 2);
  await invoke('begin_window_drag');
  cursor(restarted.x + Math.floor(restarted.width / 2), restarted.monitor.Bottom - 1);
  await invoke('step_window_drag');
  await invoke('end_window_drag');
  const unpinned = probe();
  expect(unpinned.topmost).toBe(false);
  expect(geometry(unpinned)).toEqual(geometry(bottom));
  await invoke('update_settings', { patch: { pinned: true } });
  const repinned = probe();
  expect(repinned.topmost).toBe(true);
  expect(repinned.pointRoot).toBe(repinned.handle);
  report.checks.pinPreference = { unpinned: unpinned.topmost, repinned: repinned.topmost };
  expect(report.errors ?? []).toEqual([]);
  report.passed = true;
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  report.passed = false;
  report.failure = String(error);
  throw error;
} finally {
  if (originalCursor && app) cursor(originalCursor.X, originalCursor.Y);
  await stop();
  writeFileSync(resolve(auditDir, 'taskbar-overlay.json'), JSON.stringify(report, null, 2));
}
