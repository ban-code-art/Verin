/**
 * Verin · 墨刻时仪 — Deterministic Brand & Multi-Resolution Icon Generator
 *
 * Generates:
 * - Editable master SVG sources in `src/assets/brand/`
 * - Browser / WebView favicon in `public/favicon.svg`
 * - Optically tuned PNG icons + multi-resolution Windows `icon.ico` (16..256px)
 *   + dedicated crisp `tray.png` + NSIS installer `nsis-header.bmp` & `nsis-sidebar.bmp`
 *   in `src-tauri/icons/`
 * - Optional visual audit & brand-book PNGs when `--audit-dir <path>` is passed.
 */
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const BRAND_DIR = resolve(ROOT, 'src/assets/brand');
const ICONS_DIR = resolve(ROOT, 'src-tauri/icons');
const PUBLIC_DIR = resolve(ROOT, 'public');

const auditFlagIdx = process.argv.indexOf('--audit-dir');
const AUDIT_DIR =
  auditFlagIdx !== -1 && process.argv[auditFlagIdx + 1]
    ? resolve(process.argv[auditFlagIdx + 1])
    : null;

mkdirSync(BRAND_DIR, { recursive: true });
mkdirSync(ICONS_DIR, { recursive: true });
if (AUDIT_DIR) mkdirSync(AUDIT_DIR, { recursive: true });

// Apple-style continuous superellipse squircle on 1024x1024 grid
function squirclePath(inset = 48) {
  const a = inset;
  const b = 1024 - inset;
  const w = b - a;
  const r = w * 0.285;
  const k = r * 0.34;
  return [
    `M 512 ${a}`,
    `L ${(b - r).toFixed(2)} ${a}`,
    `C ${(b - k).toFixed(2)} ${a}, ${b} ${(a + k).toFixed(2)}, ${b} ${(a + r).toFixed(2)}`,
    `L ${b} ${(b - r).toFixed(2)}`,
    `C ${b} ${(b - k).toFixed(2)}, ${(b - k).toFixed(2)} ${b}, ${(b - r).toFixed(2)} ${b}`,
    `L ${(a + r).toFixed(2)} ${b}`,
    `C ${(a + k).toFixed(2)} ${b}, ${a} ${(b - k).toFixed(2)}, ${a} ${(b - r).toFixed(2)}`,
    `L ${a} ${(a + r).toFixed(2)}`,
    `C ${a} ${(a + k).toFixed(2)}, ${(a + k).toFixed(2)} ${a}, ${(a + r).toFixed(2)} ${a}`,
    'Z'
  ].join(' ');
}

// Exact G1-tangent Verin carved V-meridian geometry
// Two symmetrical arms inclined at +/-alphaDeg, tangent to bottom cradle arc radius R at (cx, cyArc).
// Upper-right arm cleanly parted by a calibrated carved notch; detached meridian pill aligned along +alphaDeg.
function verinGeometry({
  cx = 512,
  cyArc = 646,
  R = 78,
  alphaDeg = 21,
  leftLen = 382,
  rightStubLen = 82,
  gapLen = 162,
  pillLen = 138,
  strokeW = 114
} = {}) {
  const rad = (alphaDeg * Math.PI) / 180;
  const sinA = Math.sin(rad);
  const cosA = Math.cos(rad);

  const tLx = cx - R * cosA;
  const tLy = cyArc + R * sinA;
  const tRx = cx + R * cosA;
  const tRy = cyArc + R * sinA;

  const lTopX = tLx - leftLen * sinA;
  const lTopY = tLy - leftLen * cosA;

  const rStubX = tRx + rightStubLen * sinA;
  const rStubY = tRy - rightStubLen * cosA;

  const vStartX = rStubX + gapLen * sinA;
  const vStartY = rStubY - gapLen * cosA;
  const vEndX = vStartX + pillLen * sinA;
  const vEndY = vStartY - pillLen * cosA;

  const basePath = `M ${lTopX.toFixed(2)} ${lTopY.toFixed(2)} L ${tLx.toFixed(2)} ${tLy.toFixed(2)} A ${R} ${R} 0 0 0 ${tRx.toFixed(2)} ${tRy.toFixed(2)} L ${rStubX.toFixed(2)} ${rStubY.toFixed(2)}`;
  const pill = {
    x1: vStartX.toFixed(2),
    y1: vStartY.toFixed(2),
    x2: vEndX.toFixed(2),
    y2: vEndY.toFixed(2)
  };
  return { basePath, pill, strokeW, lTopX, lTopY, tLx, tLy, tRx, tRy, rStubX, rStubY, vStartX, vStartY, vEndX, vEndY, cx, cyArc, R };
}

// Optical tier presets:
// - master (128..1024px): full architectural elegance, delicate etched meridian ring, refined inner rim
// - mid    (40..64px):    cleaner rim, slightly bolder stroke, tighter margin for crisp taskbar presence
// - compact (16..32px):   maximum legibility for Windows tray & small taskbar icons (wide notch, bold stroke, 96% tile)
const TIERS = {
  master: {
    inset: 48,
    innerOffset: 7,
    rimStroke: 5,
    outerStroke: 5,
    dialRing: true,
    geom: { cx: 512, cyArc: 646, R: 78, alphaDeg: 21, leftLen: 382, rightStubLen: 82, gapLen: 162, pillLen: 138, strokeW: 114 }
  },
  mid: {
    inset: 34,
    innerOffset: 8,
    rimStroke: 7,
    outerStroke: 8,
    dialRing: false,
    geom: { cx: 512, cyArc: 650, R: 80, alphaDeg: 21, leftLen: 394, rightStubLen: 82, gapLen: 168, pillLen: 144, strokeW: 124 }
  },
  compact: {
    inset: 20,
    innerOffset: 10,
    rimStroke: 10,
    outerStroke: 14,
    dialRing: false,
    geom: { cx: 512, cyArc: 656, R: 82, alphaDeg: 21, leftLen: 408, rightStubLen: 80, gapLen: 180, pillLen: 148, strokeW: 138 }
  }
};

function buildAppIconSvg({ tier = 'master', theme = 'night', uid = 'v' } = {}) {
  const cfg = TIERS[tier];
  const sq = squirclePath(cfg.inset);
  const sqIn = squirclePath(cfg.inset + cfg.innerOffset);
  const g = verinGeometry(cfg.geom);
  const isNight = theme === 'night';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    ${
      isNight
        ? `<linearGradient id="${uid}_bg" x1="0.5" y1="0" x2="0.5" y2="1">
      <stop offset="0%" stop-color="#26282F"/>
      <stop offset="48%" stop-color="#1B1C21"/>
      <stop offset="100%" stop-color="#131418"/>
    </linearGradient>
    <linearGradient id="${uid}_rim" x1="0.5" y1="0" x2="0.5" y2="1">
      <stop offset="0%" stop-color="#FFF9EE" stop-opacity="0.22"/>
      <stop offset="35%" stop-color="#FFF9EE" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.24"/>
    </linearGradient>
    <linearGradient id="${uid}_main" x1="0.3" y1="0" x2="0.7" y2="1">
      <stop offset="0%" stop-color="#FCFBF7"/>
      <stop offset="100%" stop-color="#E9E3D7"/>
    </linearGradient>
    <linearGradient id="${uid}_verm" x1="0.35" y1="0" x2="0.65" y2="1">
      <stop offset="0%" stop-color="#F07A5E"/>
      <stop offset="100%" stop-color="#C94D32"/>
    </linearGradient>`
        : `<linearGradient id="${uid}_bg" x1="0.5" y1="0" x2="0.5" y2="1">
      <stop offset="0%" stop-color="#FCFBF7"/>
      <stop offset="52%" stop-color="#F4F0E7"/>
      <stop offset="100%" stop-color="#E5DED1"/>
    </linearGradient>
    <linearGradient id="${uid}_rim" x1="0.5" y1="0" x2="0.5" y2="1">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.90"/>
      <stop offset="45%" stop-color="#FFFFFF" stop-opacity="0.25"/>
      <stop offset="100%" stop-color="#262018" stop-opacity="0.08"/>
    </linearGradient>
    <linearGradient id="${uid}_main" x1="0.3" y1="0" x2="0.7" y2="1">
      <stop offset="0%" stop-color="#262420"/>
      <stop offset="100%" stop-color="#171614"/>
    </linearGradient>
    <linearGradient id="${uid}_verm" x1="0.35" y1="0" x2="0.65" y2="1">
      <stop offset="0%" stop-color="#DF6347"/>
      <stop offset="100%" stop-color="#BA4329"/>
    </linearGradient>`
    }
  </defs>
  <path d="${sq}" fill="url(#${uid}_bg)"/>
  <path d="${sqIn}" fill="none" stroke="url(#${uid}_rim)" stroke-width="${cfg.rimStroke}"/>
  <path d="${sq}" fill="none" stroke="${isNight ? '#F5F2EB' : '#2E271E'}" stroke-opacity="${isNight ? (tier === 'compact' ? '0.16' : '0.11') : '0.18'}" stroke-width="${cfg.outerStroke}"/>
  ${
    cfg.dialRing
      ? `<circle cx="512" cy="512" r="350" fill="none" stroke="${isNight ? '#F5F2EB' : '#1F1D1A'}" stroke-opacity="${isNight ? '0.055' : '0.055'}" stroke-width="5"/>`
      : ''
  }
  <path d="${g.basePath}" fill="none" stroke="url(#${uid}_main)" stroke-width="${g.strokeW}" stroke-linecap="round" stroke-linejoin="round"/>
  <line x1="${g.pill.x1}" y1="${g.pill.y1}" x2="${g.pill.x2}" y2="${g.pill.y2}" stroke="url(#${uid}_verm)" stroke-width="${g.strokeW}" stroke-linecap="round"/>
</svg>
`;
}

// Standalone borderless Verin brand mark (viewBox 0 0 256 256, centered optically)
function buildStandaloneMarkSvg({ mainColor = '#1F1D1A', accentColor = '#C34A30', accentOpacity = 1 } = {}) {
  // Scale master geometry from 1024 -> 256 cleanly (factor 0.25, centered with crisp 18% breathing padding)
  const g = verinGeometry({
    cx: 128,
    cyArc: 170,
    R: 25,
    alphaDeg: 21,
    leftLen: 122,
    rightStubLen: 26,
    gapLen: 52,
    pillLen: 44,
    strokeW: 36
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
  <path d="${g.basePath}" fill="none" stroke="${mainColor}" stroke-width="${g.strokeW}" stroke-linecap="round" stroke-linejoin="round"/>
  <line x1="${g.pill.x1}" y1="${g.pill.y1}" x2="${g.pill.x2}" y2="${g.pill.y2}" stroke="${accentColor}" stroke-opacity="${accentOpacity}" stroke-width="${g.strokeW}" stroke-linecap="round"/>
</svg>
`;
}

// Horizontal Brand Lockup SVG (Mark + Wordmark + Chinese Poetic Subtitle)
function buildLockupSvg({ theme = 'day' } = {}) {
  const isNight = theme === 'night';
  const main = isNight ? '#F0ECE3' : '#1F1D1A';
  const sub = isNight ? '#A19B90' : '#625D54';
  const div = isNight ? 'rgba(242,238,228,0.18)' : 'rgba(38,32,24,0.16)';
  const accent = isNight ? '#E26B50' : '#C34A30';
  const g = verinGeometry({
    cx: 48,
    cyArc: 62,
    R: 9.5,
    alphaDeg: 21,
    leftLen: 46,
    rightStubLen: 10,
    gapLen: 19.5,
    pillLen: 16.5,
    strokeW: 13.5
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 96" width="420" height="96">
  <g transform="translate(10, -2)">
    <path d="${g.basePath}" fill="none" stroke="${main}" stroke-width="${g.strokeW}" stroke-linecap="round" stroke-linejoin="round"/>
    <line x1="${g.pill.x1}" y1="${g.pill.y1}" x2="${g.pill.x2}" y2="${g.pill.y2}" stroke="${accent}" stroke-width="${g.strokeW}" stroke-linecap="round"/>
  </g>
  <text x="104" y="62" fill="${main}" font-family="Plus Jakarta Sans, Segoe UI, sans-serif" font-size="42" font-weight="600" letter-spacing="-0.025em">Verin</text>
  <line x1="226" y1="31" x2="226" y2="65" stroke="${div}" stroke-width="1.5" stroke-linecap="round"/>
  <text x="246" y="57" fill="${sub}" font-family="Noto Serif SC, Songti SC, Georgia, serif" font-size="22" font-weight="400" letter-spacing="0.12em">墨刻时仪</text>
</svg>
`;
}

// 1. Write master SVG sources into src/assets/brand/ and public/favicon.svg
const svgMasterNight = buildAppIconSvg({ tier: 'master', theme: 'night', uid: 'vm' });
const svgMidNight = buildAppIconSvg({ tier: 'mid', theme: 'night', uid: 'vmd' });
const svgCompactNight = buildAppIconSvg({ tier: 'compact', theme: 'night', uid: 'vc' });
const svgMasterDay = buildAppIconSvg({ tier: 'master', theme: 'day', uid: 'vd' });

writeFileSync(resolve(BRAND_DIR, 'verin-icon-master.svg'), svgMasterNight);
writeFileSync(resolve(BRAND_DIR, 'verin-icon-compact.svg'), svgCompactNight);
writeFileSync(resolve(BRAND_DIR, 'verin-icon-day.svg'), svgMasterDay);
writeFileSync(resolve(BRAND_DIR, 'verin-mark-day.svg'), buildStandaloneMarkSvg({ mainColor: '#1F1D1A', accentColor: '#C34A30' }));
writeFileSync(resolve(BRAND_DIR, 'verin-mark-night.svg'), buildStandaloneMarkSvg({ mainColor: '#F0ECE3', accentColor: '#E26B50' }));
writeFileSync(resolve(BRAND_DIR, 'verin-mark-mono.svg'), buildStandaloneMarkSvg({ mainColor: 'currentColor', accentColor: 'currentColor', accentOpacity: 0.52 }));
writeFileSync(resolve(BRAND_DIR, 'verin-lockup-day.svg'), buildLockupSvg({ theme: 'day' }));
writeFileSync(resolve(BRAND_DIR, 'verin-lockup-night.svg'), buildLockupSvg({ theme: 'night' }));

// Browser / WebView favicon (compact crisp Night Inkstone icon at 64x64 viewBox via 1024 coords)
writeFileSync(resolve(PUBLIC_DIR, 'favicon.svg'), svgCompactNight.replace('width="1024" height="1024"', 'width="64" height="64"'));

// Helper: pack array of { size, pngBuffer } into a valid multi-resolution Windows .ico file
function packIco(entries) {
  const count = entries.length;
  const headerSize = 6;
  const dirEntrySize = 16;
  let offset = headerSize + count * dirEntrySize;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = 1 (ICO)
  header.writeUInt16LE(count, 4);

  const dirBuffers = [];
  const dataBuffers = [];

  for (const { size, data } of entries) {
    const dir = Buffer.alloc(dirEntrySize);
    dir.writeUInt8(size >= 256 ? 0 : size, 0); // width (0 means 256)
    dir.writeUInt8(size >= 256 ? 0 : size, 1); // height (0 means 256)
    dir.writeUInt8(0, 2); // color palette
    dir.writeUInt8(0, 3); // reserved
    dir.writeUInt16LE(1, 4); // planes
    dir.writeUInt16LE(32, 6); // bit count
    dir.writeUInt32LE(data.length, 8); // image size
    dir.writeUInt32LE(offset, 12); // image offset
    dirBuffers.push(dir);
    dataBuffers.push(data);
    offset += data.length;
  }

  return Buffer.concat([header, ...dirBuffers, ...dataBuffers]);
}

// Helper: encode RGBA raw pixel buffer (top-down) into 24-bit uncompressed Windows BMP (NSIS requirement)
function encodeBmp24(width, height, rgba) {
  const rowStride = Math.ceil((width * 3) / 4) * 4;
  const pixelArraySize = rowStride * height;
  const fileSize = 54 + pixelArraySize;
  const buf = Buffer.alloc(fileSize);

  // BITMAPFILEHEADER (14 bytes)
  buf.write('BM', 0, 'ascii');
  buf.writeUInt32LE(fileSize, 2);
  buf.writeUInt32LE(0, 6);
  buf.writeUInt32LE(54, 10);

  // BITMAPINFOHEADER (40 bytes)
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22); // positive = bottom-up
  buf.writeUInt16LE(1, 26); // planes
  buf.writeUInt16LE(24, 28); // 24-bit RGB
  buf.writeUInt32LE(0, 30); // BI_RGB (uncompressed)
  buf.writeUInt32LE(pixelArraySize, 34);
  buf.writeInt32LE(2835, 38); // 72 DPI
  buf.writeInt32LE(2835, 42);
  buf.writeUInt32LE(0, 46);
  buf.writeUInt32LE(0, 50);

  for (let y = 0; y < height; y++) {
    const srcRow = height - 1 - y; // BMP is bottom-up
    const dstOffset = 54 + y * rowStride;
    for (let x = 0; x < width; x++) {
      const i = (srcRow * width + x) * 4;
      buf[dstOffset + x * 3 + 0] = rgba[i + 2]; // B
      buf[dstOffset + x * 3 + 1] = rgba[i + 1]; // G
      buf[dstOffset + x * 3 + 2] = rgba[i + 0]; // R
    }
  }
  return buf;
}

const browser = await chromium.launch();

async function renderSvgToPng(svg, size) {
  const page = await browser.newPage({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1
  });
  const html = `<!doctype html><html><head><style>*{margin:0;padding:0;background:transparent;}html,body{width:${size}px;height:${size}px;overflow:hidden;background:transparent;}svg{display:block;width:${size}px;height:${size}px;}</style></head><body>${svg}</body></html>`;
  await page.setContent(html, { waitUntil: 'load' });
  const buf = await page.screenshot({ type: 'png', omitBackground: true });
  await page.close();
  return buf;
}

// Rasterize all optical ICO frames (16..256px) + Tauri PNGs + high-DPI tray icon + 1024px master PNG
const icoSizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const icoEntries = [];

for (const size of icoSizes) {
  const svg = size <= 32 ? svgCompactNight : size <= 64 ? svgMidNight : svgMasterNight;
  const png = await renderSvgToPng(svg, size);
  icoEntries.push({ size, data: png });
  if (size === 32) writeFileSync(resolve(ICONS_DIR, '32x32.png'), png);
  if (size === 64) writeFileSync(resolve(ICONS_DIR, '64x64.png'), png);
  if (size === 128) writeFileSync(resolve(ICONS_DIR, '128x128.png'), png);
  if (size === 256) writeFileSync(resolve(ICONS_DIR, '128x128@2x.png'), png);
}

// Master 1024px PNG & dedicated 64px optical compact tray icon (crisp across 100%-200% Windows tray scaling)
const master1024 = await renderSvgToPng(svgMasterNight, 1024);
writeFileSync(resolve(ICONS_DIR, 'icon.png'), master1024);
const tray64 = await renderSvgToPng(svgCompactNight, 64);
writeFileSync(resolve(ICONS_DIR, 'tray.png'), tray64);

// Pack multi-resolution Windows icon.ico
const icoBuffer = packIco(icoEntries);
writeFileSync(resolve(ICONS_DIR, 'icon.ico'), icoBuffer);

// 2. Render bespoke NSIS Windows Installer graphics (164x314 sidebar BMP + 150x57 header BMP)
const fontJakarta = readFileSync(resolve(ROOT, 'src/assets/fonts/PlusJakartaSans-Variable.woff2')).toString('base64');
const fontSerif = readFileSync(resolve(ROOT, 'src/assets/fonts/NotoSerifSC-Regular.ttf')).toString('base64');
const fontMono = readFileSync(resolve(ROOT, 'src/assets/fonts/JetBrainsMono-Variable.woff2')).toString('base64');

const fontCss = `
@font-face { font-family: "Plus Jakarta Sans"; font-weight: 400 700; src: url("data:font/woff2;base64,${fontJakarta}") format("woff2"); }
@font-face { font-family: "Noto Serif SC"; font-weight: 400; src: url("data:font/ttf;base64,${fontSerif}") format("truetype"); }
@font-face { font-family: "JetBrains Mono"; font-weight: 300 500; src: url("data:font/woff2;base64,${fontMono}") format("woff2"); }
`;

async function renderHtmlToBmp24(html, width, height, previewPngPath = null) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const pngBuf = await page.screenshot({ type: 'png' });
  if (previewPngPath) writeFileSync(previewPngPath, pngBuf);

  // Decode PNG via HTMLCanvasElement inside page to exact 24-bit RGB bytes
  const rgbaArr = await page.evaluate(
    async ({ b64, w, h }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      return Array.from(ctx.getImageData(0, 0, w, h).data);
    },
    { b64: pngBuf.toString('base64'), w: width, h: height }
  );
  await page.close();
  return encodeBmp24(width, height, Uint8Array.from(rgbaArr));
}

// NSIS Sidebar (164 x 314px) — Deep Night Inkstone atelier panel with Verin Mark + subtle vernier ruler motif
const nsisSidebarHtml = `<!doctype html><html><head><style>
${fontCss}
*{box-sizing:border-box;margin:0;padding:0;}
body{
  width:164px;height:314px;overflow:hidden;
  background:linear-gradient(175deg,#212328 0%,#18191D 52%,#121317 100%);
  color:#F0ECE3;
  font-family:"Plus Jakarta Sans",sans-serif;
  display:flex;flex-direction:column;justify-content:space-between;
  padding:26px 20px 22px;
  position:relative;
}
.top-line{position:absolute;top:0;left:18px;right:18px;height:2px;background:#E26B50;border-radius:0 0 2px 2px;opacity:.85;}
.ring{position:absolute;right:-58px;bottom:-42px;width:184px;height:184px;border-radius:50%;border:1px solid rgba(240,236,227,0.07);}
.ring2{position:absolute;right:-32px;bottom:-16px;width:132px;height:132px;border-radius:50%;border:1px solid rgba(226,107,80,0.12);}
.mark-wrap{width:54px;height:54px;}
.brand-name{margin-top:14px;font-size:21px;font-weight:600;letter-spacing:-0.025em;color:#FCFBF7;}
.brand-sub{margin-top:4px;font-family:"Noto Serif SC",serif;font-size:11px;letter-spacing:0.14em;color:#A19B90;}
.vernier{display:flex;align-items:flex-end;gap:6px;margin-top:26px;opacity:0.75;}
.vt{width:1px;height:6px;background:#6E6A62;}
.vt.m{height:10px;background:#A19B90;}
.vt.v{width:2px;height:15px;background:#E26B50;border-radius:1px;}
.foot{position:relative;z-index:2;}
.tagline{font-family:"Noto Serif SC",serif;font-size:10px;color:#A19B90;line-height:1.55;}
.ver{margin-top:8px;font-family:"JetBrains Mono",monospace;font-size:9px;color:#6E6A62;letter-spacing:0.05em;}
</style></head><body>
  <div class="top-line"></div>
  <div class="ring"></div>
  <div class="ring2"></div>
  <div>
    <div class="mark-wrap">${svgMasterNight.replace('width="1024" height="1024"', 'width="54" height="54"')}</div>
    <div class="brand-name">Verin</div>
    <div class="brand-sub">墨刻时仪</div>
    <div class="vernier">
      <i class="vt"></i><i class="vt"></i><i class="vt m"></i><i class="vt"></i><i class="vt"></i>
      <i class="vt v"></i>
      <i class="vt"></i><i class="vt"></i><i class="vt m"></i><i class="vt"></i><i class="vt"></i><i class="vt m"></i>
    </div>
  </div>
  <div class="foot">
    <div class="tagline">静刻时光<br/>安顿专注</div>
    <div class="ver">WINDOWS DESKTOP</div>
  </div>
</body></html>`;

// NSIS Header (150 x 57px) — Clean Archival Cotton header strip with Verin Icon + subtle wordmark
const nsisHeaderHtml = `<!doctype html><html><head><style>
${fontCss}
*{box-sizing:border-box;margin:0;padding:0;}
body{
  width:150px;height:57px;overflow:hidden;
  background:#F5F2EB;
  border-bottom:1px solid #E5DFD3;
  display:flex;align-items:center;justify-content:flex-end;
  gap:9px;padding:0 14px;
  font-family:"Plus Jakarta Sans",sans-serif;
}
.title{font-size:15px;font-weight:600;color:#1F1D1A;letter-spacing:-0.02em;line-height:1.1;}
.sub{font-family:"Noto Serif SC",serif;font-size:8.5px;color:#625D54;letter-spacing:0.08em;margin-top:2px;}
.txt{text-align:right;}
</style></head><body>
  <div class="txt"><div class="title">Verin</div><div class="sub">墨刻时仪</div></div>
  ${svgMidNight.replace('width="1024" height="1024"', 'width="34" height="34"')}
</body></html>`;

const sidebarBmp = await renderHtmlToBmp24(
  nsisSidebarHtml,
  164,
  314,
  AUDIT_DIR ? resolve(AUDIT_DIR, 'nsis-sidebar-preview.png') : null
);
const headerBmp = await renderHtmlToBmp24(
  nsisHeaderHtml,
  150,
  57,
  AUDIT_DIR ? resolve(AUDIT_DIR, 'nsis-header-preview.png') : null
);
writeFileSync(resolve(ICONS_DIR, 'nsis-sidebar.bmp'), sidebarBmp);
writeFileSync(resolve(ICONS_DIR, 'nsis-header.bmp'), headerBmp);

// 3. If --audit-dir is supplied, render the Studio Brand Identity Guidelines Board & Multi-Size Scale Audit Sheet
if (AUDIT_DIR) {
  const gMaster = verinGeometry(TIERS.master.geom);
  const constructionSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="320" height="320">
    <rect width="1024" height="1024" rx="140" fill="#141519"/>
    <!-- Modular construction grid -->
    <g stroke="#F0ECE3" stroke-opacity="0.08" stroke-width="2">
      <line x1="64" y1="64" x2="64" y2="960"/><line x1="960" y1="64" x2="960" y2="960"/>
      <line x1="64" y1="64" x2="960" y2="64"/><line x1="64" y1="960" x2="960" y2="960"/>
      <line x1="512" y1="24" x2="512" y2="1000" stroke-dasharray="10 10"/>
      <line x1="24" y1="512" x2="1000" y2="512" stroke-dasharray="10 10"/>
      <circle cx="512" cy="512" r="350" fill="none" stroke-dasharray="8 8"/>
      <circle cx="512" cy="${gMaster.cyArc}" r="${gMaster.R}" fill="none" stroke="#E26B50" stroke-opacity="0.45" stroke-width="3"/>
      <circle cx="512" cy="${gMaster.cyArc}" r="${gMaster.R + 57}" fill="none" stroke="#62BE96" stroke-opacity="0.32" stroke-width="2.5"/>
    </g>
    <!-- +/- 21 deg meridian construction rays -->
    <g stroke="#E26B50" stroke-opacity="0.38" stroke-width="2.5" stroke-dasharray="8 8">
      <line x1="${gMaster.lTopX - 40}" y1="${gMaster.lTopY - 104}" x2="${gMaster.tLx + 60}" y2="${gMaster.tLy + 156}"/>
      <line x1="${gMaster.vEndX + 40}" y1="${gMaster.vEndY - 104}" x2="${gMaster.tRx - 60}" y2="${gMaster.tRy + 156}"/>
    </g>
    <!-- Squircle outline -->
    <path d="${squirclePath(48)}" fill="none" stroke="#F0ECE3" stroke-opacity="0.28" stroke-width="3"/>
    <!-- Rendered mark -->
    <path d="${gMaster.basePath}" fill="none" stroke="#F5F2EB" stroke-opacity="0.92" stroke-width="114" stroke-linecap="round" stroke-linejoin="round"/>
    <line x1="${gMaster.pill.x1}" y1="${gMaster.pill.y1}" x2="${gMaster.pill.x2}" y2="${gMaster.pill.y2}" stroke="#E26B50" stroke-width="114" stroke-linecap="round"/>
    <!-- Geometry callout labels -->
    <text x="82" y="114" fill="#989184" font-family="JetBrains Mono,monospace" font-size="28">1024×1024 · SQUIRCLE 928u</text>
    <text x="82" y="924" fill="#E26B50" font-family="JetBrains Mono,monospace" font-size="28">±21° AXIS · R=78u · GAP=162u</text>
  </svg>`;

  // 3x3 Brand Identity Overview Board (inspired by brandkit reference craft)
  const brandBoardHtml = `<!doctype html><html><head><meta charset="utf-8"/><style>
  ${fontCss}
  *{box-sizing:border-box;margin:0;padding:0;}
  body{
    width:1680px;padding:36px;background:#0F1013;color:#F0ECE3;
    font-family:"Plus Jakarta Sans",sans-serif;
  }
  .board{
    display:grid;grid-template-columns:repeat(3,1fr);grid-auto-rows:340px;gap:18px;
  }
  .panel{
    border-radius:18px;padding:28px;position:relative;overflow:hidden;
    border:1px solid rgba(242,238,228,0.08);display:flex;flex-direction:column;justify-content:space-between;
  }
  .p-dark{background:#18191D;}
  .p-recess{background:#131418;}
  .p-paper{background:#F5F2EB;color:#1F1D1A;border-color:rgba(38,32,24,0.10);}
  .p-celadon{background:#ECF2ED;color:#1F1D1A;border-color:rgba(45,120,89,0.16);}
  .idx{font-family:"JetBrains Mono",monospace;font-size:10.5px;letter-spacing:0.08em;opacity:0.55;display:flex;justify-content:space-between;}
  .center{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;}
  .wordmark-big{font-size:64px;font-weight:600;letter-spacing:-0.035em;line-height:1;}
  .sub-serif{font-family:"Noto Serif SC",serif;font-size:16px;letter-spacing:0.18em;opacity:0.68;}
  .tagline-en{font-size:32px;font-weight:600;letter-spacing:-0.025em;line-height:1.18;}
  .tagline-zh{margin-top:10px;font-family:"Noto Serif SC",serif;font-size:18px;color:#C34A30;letter-spacing:0.1em;}
  .swatches{display:grid;grid-template-columns:repeat(5,1fr);gap:10px;flex:1;align-items:end;padding-top:14px;}
  .sw{height:100%;border-radius:12px;padding:12px 10px;display:flex;flex-direction:column;justify-content:space-between;font-family:"JetBrains Mono",monospace;font-size:10px;}
  .type-specimen{display:flex;flex-direction:column;gap:14px;flex:1;justify-content:center;}
  .ts-row{display:flex;justify-content:space-between;align-items:baseline;border-bottom:1px solid rgba(38,32,24,0.08);padding-bottom:8px;}
  .app-cap{
    width:320px;height:52px;border-radius:17px;background:#F5F2EB;color:#1F1D1A;
    border:1px solid rgba(38,32,24,0.12);position:relative;display:flex;align-items:center;gap:10px;padding:0 14px;
    box-shadow:0 12px 30px rgba(0,0,0,0.35);
  }
  .cap-fil{position:absolute;top:0;left:18px;right:18px;height:2.5px;background:rgba(38,32,24,0.08);border-radius:0 0 3px 3px;overflow:hidden;}
  .cap-fil i{display:block;width:68%;height:100%;background:#C34A30;}
  .led{width:7px;height:7px;border-radius:50%;background:#C34A30;box-shadow:0 0 0 3px rgba(195,74,48,0.15);}
  .ct{font-family:"JetBrains Mono",monospace;font-size:16px;font-weight:500;color:#C34A30;}
  .cn{font-size:13px;font-weight:500;flex:1;}
  .cp{width:28px;height:28px;border-radius:8px;background:#EAE5DA;display:flex;align-items:center;justify-content:center;font-size:16px;color:#625D54;}
  .icons-pair{display:flex;align-items:center;gap:28px;}
  .taskbar-sim{
    width:100%;border-radius:12px;padding:12px 16px;display:flex;align-items:center;justify-content:space-between;
  }
  .tb-l{background:#F3F3F3;color:#333;}
  .tb-d{background:#202020;color:#AAA;}
  .tb-row{display:flex;align-items:center;gap:14px;}
  .motif-vernier{display:flex;align-items:flex-end;gap:10px;padding:18px 22px;background:#EAE5DA;border-radius:12px;width:100%;justify-content:center;}
  .mv{width:1.5px;height:14px;background:#989184;}
  .mv.m{height:24px;background:#625D54;}
  .mv.a{width:3px;height:36px;background:#C34A30;border-radius:2px;}
  </style></head><body>
  <div class="board">
    <!-- 01 LOGO COVER -->
    <div class="panel p-paper">
      <div class="idx"><span>01 / BRAND IDENTITY</span><span>VERIN · 墨刻时仪</span></div>
      <div class="center">
        ${buildLockupSvg({ theme: 'day' }).replace('width="420" height="96"', 'width="380" height="87"')}
      </div>
      <div class="idx"><span>PRIMARY LOCKUP</span><span>DAYLIGHT EDITION</span></div>
    </div>

    <!-- 02 CONSTRUCTION -->
    <div class="panel p-recess">
      <div class="idx"><span>02 / GEOMETRIC CONSTRUCTION</span><span>G1 TANGENT GRID</span></div>
      <div class="center">
        ${constructionSvg.replace('width="320" height="320"', 'width="248" height="248"')}
      </div>
      <div class="idx"><span>CARVED MERIDIAN V-SEAL</span><span>OPTICAL CENTER +14u</span></div>
    </div>

    <!-- 03 APP ICON SYSTEM -->
    <div class="panel p-dark">
      <div class="idx"><span>03 / APP ICON EDITIONS</span><span>INKSTONE + COTTON</span></div>
      <div class="center">
        <div class="icons-pair">
          <div style="text-align:center">
            ${svgMasterNight.replace('width="1024" height="1024"', 'width="148" height="148"')}
            <div style="margin-top:8px;font-family:JetBrains Mono,monospace;font-size:10px;color:#A19B90">PRIMARY · NIGHT INKSTONE</div>
          </div>
          <div style="text-align:center">
            ${svgMasterDay.replace('width="1024" height="1024"', 'width="148" height="148"')}
            <div style="margin-top:8px;font-family:JetBrains Mono,monospace;font-size:10px;color:#A19B90">EDITORIAL · MORNING COTTON</div>
          </div>
        </div>
      </div>
      <div class="idx"><span>16px–1024px 3-TIER OPTICAL</span><span>WIN11 &amp; NSIS</span></div>
    </div>

    <!-- 04 BRAND ESSENCE -->
    <div class="panel p-paper">
      <div class="idx"><span>04 / BRAND PROMISE</span><span>TAGLINE</span></div>
      <div style="margin:auto 0;">
        <div class="tagline-en">Quiet time,<br/>held in order.</div>
        <div class="tagline-zh">静刻时光，安顿专注</div>
      </div>
      <div class="idx"><span>QUIET DESK COMPANION</span><span>ZERO CLUTTER · LOCAL FIRST</span></div>
    </div>

    <!-- 05 COLOR SYSTEM -->
    <div class="panel p-dark">
      <div class="idx"><span>05 / MINERAL &amp; PAPER PALETTE</span><span>5 SEMANTIC PIGMENTS</span></div>
      <div class="swatches">
        <div class="sw" style="background:#F5F2EB;color:#1F1D1A;"><span>晨纸</span><span>#F5F2EB</span></div>
        <div class="sw" style="background:#18191D;color:#F0ECE3;border:1px solid rgba(242,238,228,0.14)"><span>夜墨</span><span>#18191D</span></div>
        <div class="sw" style="background:#C34A30;color:#FCFBF7;"><span>朱砂</span><span>#C34A30</span></div>
        <div class="sw" style="background:#2D7859;color:#FCFBF7;"><span>青瓷</span><span>#2D7859</span></div>
        <div class="sw" style="background:#355E8B;color:#FCFBF7;"><span>靛蓝</span><span>#355E8B</span></div>
      </div>
      <div class="idx" style="margin-top:12px;"><span>AMBER PAUSE #B5761A / #E0A44B</span><span>1:1 UI TOKEN SYNC</span></div>
    </div>

    <!-- 06 TYPOGRAPHY -->
    <div class="panel p-paper">
      <div class="idx"><span>06 / TYPOGRAPHY SYSTEM</span><span>OFFLINE BUNDLED</span></div>
      <div class="type-specimen">
        <div class="ts-row">
          <span style="font-size:28px;font-weight:600;letter-spacing:-0.025em">Plus Jakarta Sans</span>
          <span style="font-family:JetBrains Mono,monospace;font-size:10px;color:#625D54">UI / WORDMARK</span>
        </div>
        <div class="ts-row">
          <span style="font-family:'Noto Serif SC',serif;font-size:24px;">思源宋体 · 气韵展卷</span>
          <span style="font-family:JetBrains Mono,monospace;font-size:10px;color:#625D54">EDITORIAL / REST</span>
        </div>
        <div class="ts-row" style="border-bottom:none">
          <span style="font-family:'JetBrains Mono',monospace;font-size:32px;font-weight:300;letter-spacing:-0.04em;color:#C34A30">24:59</span>
          <span style="font-family:JetBrains Mono,monospace;font-size:10px;color:#625D54">HOROLOGY / TNUM</span>
        </div>
      </div>
      <div class="idx"><span>TABULAR NUMERALS</span><span>ZERO EXTERNAL FONTS</span></div>
    </div>

    <!-- 07 PRODUCT HARMONY -->
    <div class="panel p-recess">
      <div class="idx"><span>07 / SURFACE HARMONY</span><span>FLOATING CAPSULE</span></div>
      <div class="center">
        <div class="app-cap">
          <div class="cap-fil"><i></i></div>
          <span class="led"></span>
          <span class="ct">18:42</span>
          <span class="cn">精读论文第三章 · 笔记整理</span>
          <span class="cp">+</span>
        </div>
        <div style="font-size:11.5px;color:#A19B90;margin-top:6px;">52px Unobtrusive Capsule · Inkbox Drawer · Unfurling Rest</div>
      </div>
      <div class="idx"><span>ALWAYS PRESENT, NEVER LOUD</span><span>ALT+H</span></div>
    </div>

    <!-- 08 TASKBAR & TRAY SCALE AUDIT -->
    <div class="panel p-dark">
      <div class="idx"><span>08 / MULTI-SIZE LEGIBILITY</span><span>WIN11 LIGHT &amp; DARK</span></div>
      <div class="center" style="gap:12px;">
        <div class="taskbar-sim tb-l">
          <span style="font-family:JetBrains Mono,monospace;font-size:10px;">LIGHT</span>
          <div class="tb-row">
            ${[48, 32, 24, 16].map((s) => (s <= 32 ? svgCompactNight : svgMidNight).replace('width="1024" height="1024"', `width="${s}" height="${s}"`)).join('')}
          </div>
        </div>
        <div class="taskbar-sim tb-d">
          <span style="font-family:JetBrains Mono,monospace;font-size:10px;">DARK</span>
          <div class="tb-row">
            ${[48, 32, 24, 16].map((s) => (s <= 32 ? svgCompactNight : svgMidNight).replace('width="1024" height="1024"', `width="${s}" height="${s}"`)).join('')}
          </div>
        </div>
      </div>
      <div class="idx"><span>OPTICAL MICRO-SCALE</span><span>9-FRAME ICO + TRAY</span></div>
    </div>

    <!-- 09 AUXILIARY GRAPHIC MOTIFS -->
    <div class="panel p-celadon">
      <div class="idx"><span>09 / AUXILIARY GRAPHICS</span><span>VERNIER + HORIZON</span></div>
      <div class="center" style="gap:18px;">
        <div class="motif-vernier">
          <i class="mv"></i><i class="mv"></i><i class="mv m"></i><i class="mv"></i><i class="mv"></i>
          <i class="mv"></i><i class="mv"></i><i class="mv a"></i><i class="mv"></i><i class="mv"></i>
          <i class="mv m"></i><i class="mv"></i><i class="mv"></i><i class="mv"></i><i class="mv m"></i>
        </div>
        <div style="display:flex;align-items:center;gap:22px;">
          ${buildStandaloneMarkSvg({ mainColor: '#1F1D1A', accentColor: '#C34A30' }).replace('width="256" height="256"', 'width="44" height="44"')}
          ${buildStandaloneMarkSvg({ mainColor: '#2D7859', accentColor: '#2D7859', accentOpacity: 0.48 }).replace('width="256" height="256"', 'width="44" height="44"')}
          ${buildStandaloneMarkSvg({ mainColor: '#355E8B', accentColor: '#355E8B', accentOpacity: 0.48 }).replace('width="256" height="256"', 'width="44" height="44"')}
          ${buildStandaloneMarkSvg({ mainColor: '#1F1D1A', accentColor: '#1F1D1A', accentOpacity: 0.48 }).replace('width="256" height="256"', 'width="44" height="44"')}
        </div>
      </div>
      <div class="idx"><span>MONO &amp; SEMANTIC SEALS</span><span>REST HORIZON</span></div>
    </div>
  </div>
  </body></html>`;

  const boardPage = await browser.newPage({ viewport: { width: 1680, height: 1120 }, deviceScaleFactor: 2 });
  await boardPage.setContent(brandBoardHtml, { waitUntil: 'load' });
  await boardPage.evaluate(() => document.fonts.ready);
  await boardPage.screenshot({ path: resolve(AUDIT_DIR, 'verin-brand-board.png'), fullPage: true });
  await boardPage.close();

  // Also save actual rasterized PNG pixel inspection sheet (proving zero blur/clipping in actual generated .png/.ico frames!)
  const pixelAuditHtml = `<!doctype html><html><head><style>
  *{box-sizing:border-box;margin:0;padding:0;}
  body{width:1280px;padding:32px;background:#121317;color:#F0ECE3;font-family:Consolas,monospace;}
  h2{font-size:16px;margin-bottom:18px;font-family:"Segoe UI",sans-serif;}
  .row{display:flex;align-items:flex-end;gap:24px;padding:24px;border-radius:14px;margin-bottom:16px;}
  .light{background:#F3F3F3;color:#333;}
  .dark{background:#202020;color:#BBB;}
  .cell{display:flex;flex-direction:column;align-items:center;gap:8px;font-size:11px;}
  img{display:block;image-rendering:pixelated;}
  .nsis{display:flex;gap:24px;align-items:flex-start;padding:24px;background:#1C1E23;border-radius:14px;}
  </style></head><body>
    <h2>Actual Rasterized ICO / PNG Frames &amp; NSIS Installer Assets Audit (1:1 Native Pixels)</h2>
    <div class="row light">
      ${icoEntries.map(({ size, data }) => `<div class="cell"><img src="data:image/png;base64,${data.toString('base64')}" width="${size}" height="${size}"/><span>${size}px</span></div>`).join('')}
    </div>
    <div class="row dark">
      ${icoEntries.map(({ size, data }) => `<div class="cell"><img src="data:image/png;base64,${data.toString('base64')}" width="${size}" height="${size}"/><span>${size}px</span></div>`).join('')}
    </div>
    <div class="nsis">
      <div class="cell"><img style="image-rendering:auto;border:1px solid #333" src="data:image/png;base64,${readFileSync(resolve(AUDIT_DIR, 'nsis-sidebar-preview.png')).toString('base64')}" width="164" height="314"/><span>nsis-sidebar.bmp (164×314)</span></div>
      <div class="cell"><img style="image-rendering:auto;border:1px solid #333" src="data:image/png;base64,${readFileSync(resolve(AUDIT_DIR, 'nsis-header-preview.png')).toString('base64')}" width="150" height="57"/><span>nsis-header.bmp (150×57)</span></div>
      <div class="cell"><img style="image-rendering:auto" src="data:image/png;base64,${tray64.toString('base64')}" width="64" height="64"/><span>tray.png (64×64 optical)</span></div>
    </div>
  </body></html>`;
  const auditPage = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  await auditPage.setContent(pixelAuditHtml, { waitUntil: 'load' });
  await auditPage.screenshot({ path: resolve(AUDIT_DIR, 'verin-pixel-audit.png'), fullPage: true });
  await auditPage.close();
}

await browser.close();
console.log('Generated all Verin brand vectors, PNGs, 9-frame ICO, tray.png, and NSIS BMPs successfully.');
