// Windows, Python 3 (py), and a Release build. Run without another instance of that build.
import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Vite's watcher cannot open a running WebView2 profile's locked files.
const dir = mkdtempSync(resolve(tmpdir(), 'verin-repaint-'));
const exe = resolve(process.env.FLOATTODO_TEST_EXE ?? 'src-tauri/target/release/floattodo.exe');
const server = createServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
await new Promise(resolve => server.close(resolve));
const app = spawn(exe, ['--data-dir', dir], {
  windowsHide: true,
  env: {
    ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: resolve(dir, 'webview'),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      '--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling ' +
      '--disable-renderer-backgrounding --remote-debugging-port=' + port
  }
});
let browser;
const results = [];
try {
  await expect.poll(async () => {
    if (app.exitCode !== null) throw Error('Check for another running instance');
    return fetch('http://127.0.0.1:' + port + '/json/version').then(r => r.ok, () => false);
  }, { timeout: 20000 }).toBe(true);
  browser = await chromium.connectOverCDP('http://127.0.0.1:' + port);
  const main = () => browser.contexts()[0].pages().find(p => p.url().includes('tauri.localhost'));
  await expect.poll(() => Boolean(main())).toBe(true);
  const page = main();
  await page.locator('#floatWindow').waitFor();
  const info = await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo');
  console.log(dir, { directComposition: info.gpu.auxAttributes.directComposition,
    gpu: info.gpu.featureStatus.gpu_compositing });
  const click = selector => page.locator(selector).evaluate(el => el.click());

  async function check(label, selector) {
    const button = page.locator(selector);
    await button.waitFor();
    const rect = await button.boundingBox();
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    await page.mouse.move(x, y - 85);
    await delay(4100);
    const strip = await page.locator('#floatWindow').evaluate(el => {
      const r = el.getBoundingClientRect();
      return [r.x + 24, r.y + 51, r.width - 48].map(n => Math.round(n * devicePixelRatio));
    });
    const probe = spawn('py', ['scripts/sample-verin-frame.py', app.pid, ...strip], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'inherit']
    });
    let text = '';
    const exit = once(probe, 'exit');
    probe.stdout.on('data', chunk => { text += chunk; });
    await expect.poll(() => text.startsWith('ready'), { intervals: [15], timeout: 3000 }).toBe(true);
    await delay(120);
    const start = Date.now();
    await page.mouse.move(x, y, { steps: 6 });
    expect((await exit)[0]).toBe(0);
    const samples = JSON.parse(text.slice(5));
    writeFileSync(resolve(dir, label + '.json'), JSON.stringify(samples));
    const frames = samples.filter(([t]) => t >= start && t <= start + 450);
    expect(frames.length).toBeGreaterThan(14);
    expect(await button.evaluate(el => el.matches(':hover'))).toBe(true);
    results.push({ label, samples: frames.length,
      maxChanged: Math.max(...frames.map(row => row[1])),
      geometryCount: new Set(samples.map(row => row.slice(2).join())).size });
  }

  await check('home', '[data-act="start-focus"]');
  await click('[data-view="settings"]');
  await delay(400);
  await click('[data-act="start-tour"]');
  await page.locator('.tour-next-btn').waitFor();
  await delay(550);
  await check('tour', '.tour-next-btn');
  console.table(results);
  for (const r of results) {
    expect(r.geometryCount, r.label).toBe(1);
    expect(r.maxChanged, r.label).toBeLessThan(0.25);
  }
} finally {
  await browser?.close();
  if (app.exitCode === null) app.kill();
}
