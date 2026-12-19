import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';

const svg = await readFile('build/icon.svg', 'utf8');
const sizes = [16, 24, 32, 48, 64, 128, 180, 256, 512, 1024];
await mkdir('build/icons', { recursive: true });
await mkdir('public', { recursive: true });
await mkdir('artifacts', { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });

async function render(size, path) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0">${svg.replace('width="512" height="512"', `width="${size}" height="${size}"`)}</body>`);
  await page.locator('svg').screenshot({ path, omitBackground: true });
}

for (const size of sizes) await render(size, `build/icons/icon-${size}.png`);
await copyFile('build/icons/icon-512.png', 'build/icon.png');
await copyFile('build/icon.svg', 'public/favicon.svg');
await copyFile('build/icons/icon-32.png', 'public/favicon-32.png');
await copyFile('build/icons/icon-180.png', 'public/apple-touch-icon.png');

const cell = (size, bg) => `<div style="display:flex;flex-direction:column;align-items:center;gap:10px">
  <div style="width:${Math.max(size, 48)}px;height:${Math.max(size, 48)}px;display:grid;place-items:center">${svg.replace('width="512" height="512"', `width="${size}" height="${size}"`)}</div>
  <span style="font:12px monospace;color:${bg === 'dark' ? '#9aa08c' : '#6b6f60'}">${size}px</span></div>`;
const row = (bg) => `<div style="background:${bg === 'dark' ? '#14160E' : '#F7F7F5'};padding:28px 32px;display:flex;gap:26px;align-items:flex-end">${[16, 24, 32, 48, 64, 128, 256].map((s) => cell(s, bg)).join('')}</div>`;
await page.setViewportSize({ width: 1200, height: 760 });
await page.setContent(`<body style="margin:0;font-family:system-ui">${row('light')}${row('dark')}</body>`);
await page.screenshot({ path: 'artifacts/icon-preview.png', fullPage: true });
await browser.close();
console.log('ICONS_RENDERED', sizes.join(','));