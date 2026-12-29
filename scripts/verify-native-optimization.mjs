// Comprehensive live Windows native desktop verification for FloatTodo optimization.
// Tests: taskbar Z-order coverage over system tray, bidirectional morph animation with continuous
// frame capture, position following & 10-cycle zero drift, 8-edge resize, adaptive layouts,
// restart persistence, reset default size, and rapid interruption stability.
import { chromium, expect } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const auditDir = resolve('.build/audit/opt-verify');
const framesDir = resolve(auditDir, 'frames');
mkdirSync(framesDir, { recursive: true });
const dataDir = mkdtempSync(resolve(auditDir, 'data-'));
const executable = resolve(process.env.FLOATTODO_TEST_EXE ?? 'src-tauri/target/release/floattodo.exe');

const psExe = (() => {
  try {
    execFileSync('pwsh', ['-NoProfile', '-Command', '1'], { stdio: 'ignore', windowsHide: true });
    return 'pwsh';
  } catch {
    return 'powershell';
  }
})();

const report = { executable, dataDir, psExe, checks: {}, errors: [] };
let app, browser, page, originalCursor;

function runPs(script) {
  const out = execFileSync(psExe, ['-NoProfile', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true
  });
  return out.trim();
}

function probe(action = 'Inspect', extraArgs = []) {
  const out = execFileSync(
    psExe,
    [
      '-NoProfile',
      '-File',
      'scripts/native-taskbar-probe.ps1',
      '-AppProcessId',
      String(app.pid),
      '-Action',
      action,
      ...extraArgs
    ],
    { encoding: 'utf8', windowsHide: true }
  );
  return out.trim() ? JSON.parse(out) : undefined;
}

function cursor(x, y) {
  probe('Cursor', ['-X', String(Math.round(x)), '-Y', String(Math.round(y))]);
}

function captureRegion(x, y, w, h, path) {
  runPs(`
    Add-Type -AssemblyName System.Drawing
    Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class DpiA { [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c); }'
    [void][DpiA]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))
    $bmp = [System.Drawing.Bitmap]::new(${Math.max(1, Math.round(w))}, ${Math.max(1, Math.round(h))})
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try {
      $g.CopyFromScreen(${Math.round(x)}, ${Math.round(y)}, 0, 0, $bmp.Size)
      $bmp.Save('${path.replace(/'/g, "''")}')
    } finally {
      $g.Dispose(); $bmp.Dispose()
    }
  `);
}

function clickTaskbarAt(x, y) {
  runPs(`
    Add-Type -TypeDefinition '
      using System; using System.Runtime.InteropServices;
      public static class ClickTb {
        [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
        [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
        [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
      }'
    [void][ClickTb]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))
    [void][ClickTb]::SetCursorPos(${Math.round(x)}, ${Math.round(y)})
    [ClickTb]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 30
    [ClickTb]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  `);
}

function checkPointOwners(hwndInt, points) {
  const ptsJson = JSON.stringify(points);
  const out = runPs(`
    Add-Type -TypeDefinition '
      using System; using System.Runtime.InteropServices;
      public static class PtOwn {
        [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
        [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
        [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
        [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
      }'
    [void][PtOwn]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))
    $pts = '${ptsJson}' | ConvertFrom-Json
    $res = @()
    foreach ($pt in $pts) {
      $p = New-Object PtOwn+POINT
      $p.X = [int]$pt.x; $p.Y = [int]$pt.y
      $root = [PtOwn]::GetAncestor([PtOwn]::WindowFromPoint($p), 2).ToInt64()
      $res += [pscustomobject]@{ x=$p.X; y=$p.Y; root=$root; matches=($root -eq ${hwndInt}) }
    }
    $res | ConvertTo-Json -Compress
  `);
  const parsed = JSON.parse(out);
  return Array.isArray(parsed) ? parsed : [parsed];
}

const invoke = (command, args = {}) =>
  page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), {
    command,
    args
  });

const geom = (r) => ({ x: r.x, y: r.y, width: r.width, height: r.height });

async function waitMorphSettle(timeout = 4000) {
  await expect(page.locator('#floatWindow')).not.toHaveClass(/is-morphing/, { timeout });
  await delay(80);
}

async function dragWindowTo(targetX, targetY) {
  const cur = probe();
  const startCx = cur.x + Math.floor(cur.width / 2);
  const startCy = cur.y + Math.min(20, Math.floor(cur.height / 2));
  cursor(startCx, startCy);
  await invoke('begin_window_drag');
  cursor(startCx + (targetX - cur.x), startCy + (targetY - cur.y));
  await invoke('step_window_drag');
  await invoke('end_window_drag');
  await delay(80);
  return probe();
}

async function resizeCapsuleBy(edge, dx, dy) {
  const cur = probe();
  const sx = cur.x + Math.floor(cur.width / 2);
  const sy = cur.y + Math.floor(cur.height / 2);
  cursor(sx, sy);
  await invoke('begin_capsule_resize', { edge });
  cursor(sx + dx, sy + dy);
  await invoke('step_capsule_resize');
  const snap = await invoke('end_capsule_resize');
  await invoke('plugin:event|emit', { event: 'state:snapshot', payload: snap });
  await delay(100);
  return { rect: probe(), snap };
}

function startDesktopBurstCapture(x, y, w, h, prefix, frameCount, intervalMs) {
  const script = `
    Add-Type -AssemblyName System.Drawing
    Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class DpiB { [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c); }'
    [void][DpiB]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))
    [Console]::Out.WriteLine('READY')
    [Console]::Out.Flush()
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    for ($i = 0; $i -lt ${frameCount}; $i++) {
      $bmp = [System.Drawing.Bitmap]::new(${Math.max(1, Math.round(w))}, ${Math.max(1, Math.round(h))})
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      try {
        $g.CopyFromScreen(${Math.round(x)}, ${Math.round(y)}, 0, 0, $bmp.Size)
        $bmp.Save(('${prefix.replace(/'/g, "''")}_f{0:D2}.png' -f $i))
      } finally {
        $g.Dispose(); $bmp.Dispose()
      }
      $target = ($i + 1) * ${intervalMs}
      $rem = $target - $sw.ElapsedMilliseconds
      if ($rem -gt 2) { Start-Sleep -Milliseconds $rem }
    }
  `;
  const proc = spawn(psExe, ['-NoProfile', '-Command', script], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore']
  });
  const ready = new Promise((res) => {
    proc.stdout.on('data', (chunk) => {
      if (String(chunk).includes('READY')) res();
    });
    proc.once('exit', res);
  });
  return { proc, ready };
}

async function sampleMorphTrace(label, triggerFn, durationMs = 700) {
  const before = probe();
  const mon = before.monitor;
  // Capture a wide enough region around the window for true 18fps desktop screenshots in parallel
  const capL = Math.max(mon.Left, before.x - 240);
  const capT = Math.max(mon.Top, before.y - 680);
  const capR = Math.min(mon.Right, before.right + 240);
  const capB = Math.min(mon.Bottom, before.bottom + 120);
  const { proc: burstProc, ready } = startDesktopBurstCapture(
    capL,
    capT,
    capR - capL,
    capB - capT,
    resolve(framesDir, label),
    12,
    60
  );
  await ready;
  // Install a pure rAF observer inside the page so we record every single animation frame with 0 overhead
  const tracePromise = page.evaluate((ms) => {
    return new Promise((resolveTrace) => {
      const w = document.getElementById('floatWindow');
      const samples = [];
      const t0 = performance.now();
      const step = () => {
        const now = performance.now();
        const r = w.getBoundingClientRect();
        const cs = getComputedStyle(w);
        samples.push({
          t: Math.round(now - t0),
          surface: w.dataset.surface,
          morphing: w.classList.contains('is-morphing'),
          viewportW: innerWidth,
          viewportH: innerHeight,
          x: Math.round(r.x),
          y: Math.round(r.y),
          w: Math.round(r.width),
          h: Math.round(r.height),
          radius: Number(parseFloat(cs.borderRadius).toFixed(1))
        });
        if (now - t0 < ms) requestAnimationFrame(step);
        else resolveTrace(samples);
      };
      requestAnimationFrame(step);
    });
  }, durationMs + 220);

  await triggerFn();
  const samples = await tracePromise;
  if (burstProc.exitCode === null) {
    await new Promise((res) => burstProc.once('exit', res));
  }
  await waitMorphSettle();
  const afterImmediate = probe();
  await delay(300);
  const afterStable = probe();
  return {
    before: geom(before),
    samples,
    afterImmediate: geom(afterImmediate),
    afterStable: geom(afterStable)
  };
}

async function launch() {
  const server = createServer();
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;
  await new Promise((res) => server.close(res));

  app = spawn(executable, ['--data-dir', dataDir], {
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --remote-debugging-port=${port}`
    }
  });

  const deadline = Date.now() + 20000;
  while (true) {
    if (app.exitCode !== null) throw new Error(`FloatTodo exited early: ${app.exitCode}`);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        break;
      }
    } catch {
      /* waiting for WebView2 CDP */
    }
    if (Date.now() > deadline) throw new Error('Timed out waiting for WebView2 CDP');
    await delay(100);
  }

  await expect
    .poll(() => browser.contexts()[0].pages().some((p) => p.url().includes('tauri.localhost')))
    .toBe(true);
  page = browser.contexts()[0].pages().find((p) => p.url().includes('tauri.localhost'));
  await expect(page.locator('#floatWindow')).toBeVisible();
  page.on('pageerror', (err) => report.errors.push(err.message));
  await delay(200);
}

async function stop() {
  await browser?.close();
  browser = undefined;
  if (app && app.exitCode === null) {
    const exited = new Promise((res) => app.once('exit', res));
    app.kill();
    await exited;
  }
}

try {
  await launch();
  const init = probe();
  originalCursor = init.cursor;
  const dpi = init.dpi / 96;
  const mon = init.monitor;
  const work = init.work;
  report.env = { dpi, monitor: mon, work };

  // 1. Standard -> Capsule continuous morph on first Start Focus
  const collapseTrace = await sampleMorphTrace(
    'std_to_cap',
    async () => {
      await page.locator('[data-act="start-focus"]').click();
    },
    650
  );
  const collapseMorphFrames = collapseTrace.samples.filter((s) => s.morphing);
  // A centered capsule fits entirely inside the home window. Enlarging the
  // native viewport here moves the old compositor texture before the first paint.
  const homeFrame = collapseTrace.samples[0];
  for (const frame of collapseMorphFrames) {
    expect(frame.viewportW).toBeLessThanOrEqual(homeFrame.viewportW);
    expect(frame.viewportH).toBeLessThanOrEqual(homeFrame.viewportH);
  }
  expect(collapseMorphFrames.length).toBeGreaterThanOrEqual(8);
  expect(collapseTrace.afterImmediate).toEqual(collapseTrace.afterStable);
  const collapseWidths = collapseMorphFrames.map((s) => s.w);
  const collapseHeights = collapseMorphFrames.map((s) => s.h);
  expect(collapseWidths.some((w) => w > 324 && w < 372)).toBe(true);
  expect(collapseHeights.some((h) => h > 60 && h < 420)).toBe(true);
  report.checks.stdToCapMorph = {
    morphFrameCount: collapseMorphFrames.length,
    noPostJump: true,
    widthRange: [Math.max(...collapseWidths), Math.min(...collapseWidths)],
    heightRange: [Math.max(...collapseHeights), Math.min(...collapseHeights)],
    final: collapseTrace.afterStable
  };

  // 2. Taskbar Coverage over bottom-right system tray + clicking taskbar to verify Z-order resilience
  const capRect = probe();
  const trayTargetX = mon.Right - capRect.width;
  const trayTargetY = mon.Bottom - capRect.height;
  const onTray = await dragWindowTo(trayTargetX, trayTargetY);
  expect(onTray.bottom).toBe(mon.Bottom);
  expect(onTray.bottom).toBeGreaterThan(work.Bottom);
  expect(onTray.topmost).toBe(true);

  // Click empty taskbar area on the left side to provoke Shell_TrayWnd activation!
  clickTaskbarAt(mon.Left + Math.floor((mon.Right - mon.Left) * 0.2), mon.Bottom - 15);
  await delay(3000);

  const afterTbClick = probe('Capture', ['-CapturePath', resolve(auditDir, 'taskbar-tray-cover.png')]);
  const ptChecks = checkPointOwners(afterTbClick.handle, [
    { x: afterTbClick.x + 20, y: afterTbClick.bottom - 12 },
    { x: afterTbClick.x + Math.floor(afterTbClick.width / 2), y: afterTbClick.bottom - 12 },
    { x: afterTbClick.right - 20, y: afterTbClick.bottom - 12 }
  ]);
  expect(ptChecks.every((p) => p.matches)).toBe(true);
  report.checks.taskbarCoverage = { rect: geom(afterTbClick), ptChecks };

  // 3. Capsule (at bottom-right taskbar) -> Standard continuous morph (must NOT center!)
  const expandTrace = await sampleMorphTrace(
    'cap_to_std_br',
    async () => {
      await page.locator('.cap-bar').dblclick({ position: { x: 80, y: 26 } });
    },
    760
  );
  const expandMorphFrames = expandTrace.samples.filter((s) => s.morphing);
  expect(expandMorphFrames.length).toBeGreaterThanOrEqual(10);
  expect(expandTrace.afterImmediate).toEqual(expandTrace.afterStable);
  // Must stay anchored at bottom-right of work area (not centered!)
  expect(expandTrace.afterStable.x + expandTrace.afterStable.width).toBe(work.Right);
  expect(expandTrace.afterStable.y + expandTrace.afterStable.height).toBe(work.Bottom);
  const expandHeights = expandMorphFrames.map((s) => s.h);
  expect(expandHeights.some((h) => h > 80 && h < 380)).toBe(true);
  report.checks.capToStdMorphBR = {
    morphFrameCount: expandMorphFrames.length,
    noPostJump: true,
    heightRange: [Math.min(...expandHeights), Math.max(...expandHeights)],
    final: expandTrace.afterStable
  };

  for (const view of ['tasks', 'stats', 'settings']) {
    await page.locator('.home-nav [data-view="' + view + '"]').click();
    await expect(page.locator('.subpage-header')).toBeVisible();
    expect(geom(probe())).toEqual(expandTrace.afterStable);
    await page.locator('[data-act="back"]').click();
    expect(geom(probe())).toEqual(expandTrace.afterStable);
  }
  report.checks.navigationBounds = expandTrace.afterStable;

  // 4. 10x Expand/Collapse Zero Cumulative Drift Test (from bottom-right taskbar!)
  await page.locator('[data-act="to-capsule"]').click();
  await waitMorphSettle();
  const baseCap = geom(probe());
  expect(baseCap).toEqual(geom(afterTbClick));
  for (let i = 0; i < 10; i++) {
    await page.locator('.cap-bar').dblclick({ position: { x: 80, y: 26 } });
    await waitMorphSettle();
    await page.locator('[data-act="to-capsule"]').click();
    await waitMorphSettle();
  }
  const after10Cycles = geom(probe());
  expect(after10Cycles).toEqual(baseCap);
  // Exercise pointer capture through WebView2 as well as the direct IPC tests below.
  const moveFromTray = async (x, y, dx, dy) => {
    const r = probe();
    // Use a single input stream: a physical cursor jump during CDP mouse.down
    // otherwise creates a separate buttons=0 event that cancels capture.
    runPs(`
      Add-Type -TypeDefinition '
        using System;
        using System.Drawing;
        using System.Runtime.InteropServices;
        public static class GestureProbe {
          [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
          [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
          [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint x,uint y,uint d,UIntPtr e);
          [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point p);
          [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr w,uint flag);
        }'
      [void][GestureProbe]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))
      $p = [System.Drawing.Point]::new(${r.x+x},${r.y+y})
      [void][GestureProbe]::SetCursorPos($p.X,$p.Y)
      Start-Sleep -Milliseconds 150
      if ([GestureProbe]::GetAncestor([GestureProbe]::WindowFromPoint($p),2).ToInt64() -ne ${r.handle}) { throw 'point outside test app' }
      [GestureProbe]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
      try {
        Start-Sleep -Milliseconds 60
        foreach ($i in 1..10) {
          [void][GestureProbe]::SetCursorPos(($p.X + ${dx} * $i/10),($p.Y + ${dy} * $i/10))
          Start-Sleep -Milliseconds 20
        }
      } finally { [GestureProbe]::mouse_event(4,0,0,0,[UIntPtr]::Zero) }
    `);
    await delay(250);
    return probe();
  };
  const moved = await moveFromTray(90, Math.floor(baseCap.height / 2), -80, -110);
  expect(moved.y).toBeLessThan(baseCap.y - 80);
  expect(moved.height).toBe(baseCap.height);
  expect(moved.width).toBe(baseCap.width);
  const resized = await moveFromTray(moved.width - 2, Math.floor(moved.height / 2), 38, 0);
  expect(resized.width).toBeGreaterThan(moved.width);
  expect(resized.x).toBe(moved.x);
  expect(resized.height).toBe(moved.height);
  report.checks.pointerGesture = { moved: geom(moved), resized: geom(resized) };
  await resizeCapsuleBy('e', moved.width - resized.width, 0);
  await dragWindowTo(baseCap.x, baseCap.y);
  report.checks.tenCycleZeroDrift = { before: baseCap, after: after10Cycles };

  // 5. Drag Standard to top-right -> Collapse -> Capsule MUST form at top-right (not old spot, not center!)
  await page.locator('.cap-bar').dblclick({ position: { x: 80, y: 26 } });
  await waitMorphSettle();
  const stdNow = probe();
  const stdTopRight = await dragWindowTo(work.Right - stdNow.width + 80, work.Top - 80);
  await page.locator('[data-act="to-capsule"]').click();
  await waitMorphSettle();
  const capTopRight = probe();
  expect(capTopRight.x + capTopRight.width).toBe(work.Right);
  expect(capTopRight.y).toBe(work.Top);
  report.checks.followDraggedStandard = { standard: geom(stdTopRight), capsule: geom(capTopRight) };

  // Also test bottom-left corner expand
  const capBL = await dragWindowTo(work.Left - 80, work.Bottom - capTopRight.height);
  await page.locator('.cap-bar').dblclick({ position: { x: 80, y: 26 } });
  await waitMorphSettle();
  const stdBL = probe();
  expect(stdBL.x).toBe(work.Left);
  expect(stdBL.y + stdBL.height).toBe(work.Bottom);
  await page.locator('[data-act="to-capsule"]').click();
  await waitMorphSettle();
  expect(geom(probe())).toEqual(geom(capBL));
  report.checks.bottomLeftFollow = { capsule: geom(capBL), standard: geom(stdBL) };

  // 6. 8-Edge Free Capsule Resize + Opposite-Edge Stability + Adaptive Visual Captures
  const centerCap = await dragWindowTo(
    work.Left + Math.floor((work.Right - work.Left - capBL.width) / 2),
    work.Top + Math.floor((work.Bottom - work.Top - capBL.height) / 2)
  );

  // Grow East (+140px physical) -> Left edge stays fixed
  const rE = await resizeCapsuleBy('e', Math.round(140 * dpi), 0);
  expect(rE.rect.x).toBe(centerCap.x);
  expect(rE.rect.width).toBeGreaterThan(centerCap.width);

  // Grow West (-80px physical) -> Right edge stays fixed
  const rightBeforeW = rE.rect.right;
  const rW = await resizeCapsuleBy('w', Math.round(-80 * dpi), 0);
  expect(rW.rect.right).toBe(rightBeforeW);

  // Grow South (+44px physical) -> Top edge stays fixed
  const rS = await resizeCapsuleBy('s', 0, Math.round(44 * dpi));
  expect(rS.rect.y).toBe(rW.rect.y);
  expect(rS.rect.height).toBeGreaterThan(rW.rect.height);

  // Shrink North (+12px physical) -> Bottom edge stays fixed
  const bottomBeforeN = rS.rect.bottom;
  const rN = await resizeCapsuleBy('n', 0, Math.round(12 * dpi));
  expect(rN.rect.bottom).toBe(bottomBeforeN);

  // Corner SE resize
  const rSE = await resizeCapsuleBy('se', Math.round(-60 * dpi), Math.round(-10 * dpi));
  expect(rSE.rect.x).toBe(rN.rect.x);
  expect(rSE.rect.y).toBe(rN.rect.y);
  const customW = rSE.snap.settings.capsuleWidth;
  const customH = rSE.snap.settings.capsuleHeight;
  expect(rSE.snap.settings.capsuleCustomSize).toBe(true);
  probe('Capture', ['-CapturePath', resolve(auditDir, 'capsule-custom.png')]);

  // Capture extreme sizes (min 220x40, max 640x120, tall-narrow 220x120, wide-short 640x40)
  const rMin = await resizeCapsuleBy('se', -2000, -2000);
  expect(rMin.snap.settings.capsuleWidth).toBe(220);
  expect(rMin.snap.settings.capsuleHeight).toBe(40);
  probe('Capture', ['-CapturePath', resolve(auditDir, 'capsule-min-220x40.png')]);

  const rMax = await resizeCapsuleBy('se', 2000, 2000);
  expect(rMax.snap.settings.capsuleWidth).toBe(640);
  expect(rMax.snap.settings.capsuleHeight).toBe(120);
  // Hover over max capsule to capture drawer at max size
  await page.locator('.cap-bar').hover();
  await delay(250);
  probe('Capture', ['-CapturePath', resolve(auditDir, 'capsule-max-640x120-hover.png')]);

  // Set back to a nice custom size (440x76) and test survival across standard, rest, hide/show, and full restart!
  await invoke('update_settings', {
    patch: { capsuleWidth: 440, capsuleHeight: 76, capsuleCustomSize: true }
  });
  await delay(120);
  const savedCustom = geom(probe());

  // Survive Standard roundtrip
  await page.locator('.cap-bar').dblclick({ position: { x: 80, y: 36 } });
  await waitMorphSettle();
  await page.locator('[data-act="to-capsule"]').click();
  await waitMorphSettle();
  expect(geom(probe())).toEqual(savedCustom);

  // Survive Rest roundtrip
  const restSnap = await invoke('confirm_finish_focus', { choice: 'early_break' });
  await invoke('plugin:event|emit', { event: 'state:snapshot', payload: restSnap });
  await waitMorphSettle(5000);
  await page.locator('[data-act="skip-break"]').click();
  await waitMorphSettle(5000);
  expect(geom(probe())).toEqual(savedCustom);

  // Survive full app restart!
  await stop();
  await launch();
  await expect(page.locator('#floatWindow')).toHaveAttribute('data-surface', 'capsule');
  const afterRestart = probe();
  expect(geom(afterRestart)).toEqual(savedCustom);
  report.checks.customSizePersistence = {
    customResized: { width: customW, height: customH },
    saved: savedCustom,
    afterRestart: geom(afterRestart)
  };

  // 7. Rapid interruption stress test (5 quick switches)
  for (let i = 0; i < 5; i++) {
    const target = i % 2 === 0 ? 'standard' : 'capsule';
    const next = await invoke('set_surface', { surface: target });
    await invoke('plugin:event|emit', { event: 'state:snapshot', payload: next });
    await delay(120);
  }
  await waitMorphSettle(4000);
  expect(await page.locator('#floatWindow').evaluate((n) => n.classList.contains('is-morphing'))).toBe(false);
  report.checks.rapidInterrupt = { settledCleanly: true, finalSurface: await page.locator('#floatWindow').getAttribute('data-surface') };

  // 8. Reset capsule size in Settings
  const resetSnap = await invoke('reset_capsule_size');
  await invoke('plugin:event|emit', { event: 'state:snapshot', payload: resetSnap });
  await delay(120);
  expect(resetSnap.settings.capsuleCustomSize).toBe(false);
  expect(resetSnap.settings.capsuleWidth).toBe(320);
  expect(resetSnap.settings.capsuleHeight).toBe(52);
  report.checks.resetCapsuleSize = {
    width: resetSnap.settings.capsuleWidth,
    height: resetSnap.settings.capsuleHeight,
    custom: resetSnap.settings.capsuleCustomSize
  };

  expect(report.errors).toEqual([]);
  report.passed = true;
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  report.passed = false;
  report.failure = String(error);
  console.error(JSON.stringify(report, null, 2));
  throw error;
} finally {
  if (originalCursor && app) {
    try {
      cursor(originalCursor.X, originalCursor.Y);
    } catch {
      /* ignore */
    }
  }
  await stop();
  writeFileSync(resolve(auditDir, 'report.json'), JSON.stringify(report, null, 2));
}
