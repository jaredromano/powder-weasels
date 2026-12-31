// Draws the PNG icons in public/ from src/web/icon.svg, using the installed Chrome.
// Run it after changing the SVG: node scripts/make-icons.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const publicDir = new URL('../public/', import.meta.url);
const icon = readFileSync(new URL('../src/web/icon.svg', import.meta.url), 'utf8');

// Phones may cut a maskable icon to a circle 80% as wide, so the weasel is smaller and lower in it.
const maskable = icon.replace(/(id="weasel" transform=")[^"]*/, '$1translate(0 24)');
if (maskable === icon) throw new Error('icon.svg has no group with the id "weasel"');

// Android shows only the shape of a badge, in one color.
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
  <mask id="cut">
    <rect width="96" height="96" fill="#fff"/>
    <path d="M10 39h76" stroke="#000" stroke-width="4"/>
    <rect x="20" y="46" width="56" height="21" rx="10" fill="#000"/>
    <path d="M43 80h10l-5 6z"/>
  </mask>
  <g fill="#fff" mask="url(#cut)">
    <circle cx="48" cy="9" r="8"/>
    <path d="M20 37c1-17 12-24 28-24s27 7 28 24z"/>
    <circle cx="15" cy="50" r="10"/><circle cx="81" cy="50" r="10"/>
    <path d="M15 41h66c3 20-9 33-25 49-5 5-11 5-16 0-16-16-28-29-25-49z"/>
  </g>
</svg>`;

// Chrome can ignore a new picture at an old address, so rename the weasel files, here, in the manifest and in sw.js, when the design changes.
const files = [
  { name: 'weasel-192.png', size: 192, svg: icon, radius: '18%' },
  { name: 'weasel-512.png', size: 512, svg: icon, radius: '18%' },
  // The phone cuts these to its own shape, so they fill the whole square.
  { name: 'weasel-maskable-192.png', size: 192, svg: maskable },
  { name: 'weasel-maskable-512.png', size: 512, svg: maskable },
  { name: 'apple-touch-icon.png', size: 180, svg: icon },
  { name: 'badge-96.png', size: 96, svg: badge },
];

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  for (const { name, size, svg, radius = '0' } of files) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<style>body{margin:0}svg{display:block;width:100vw;height:100vh;border-radius:${radius}}</style>${svg}`,
    );
    await page.screenshot({ path: fileURLToPath(new URL(name, publicDir)), omitBackground: true });
  }
} finally {
  await browser.close();
}
