// Draws the PNG icons in public/ from public/icon.svg, using the installed Chrome.
// Run it after changing the SVG: node scripts/make-icons.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const publicDir = new URL('../public/', import.meta.url);
const icon = readFileSync(new URL('icon.svg', publicDir), 'utf8');

// Android shows only the shape of a badge, in one color.
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" fill="#fff">
  <path d="M36 6h24v11H36zM36 22h24v11H36zM36 38h24v11H36zM2 72c16-16 30-18 46-14s30 4 46-6v36H2z"/>
</svg>`;

const files = [
  { name: 'icon-192.png', size: 192, svg: icon, radius: '18%' },
  { name: 'icon-512.png', size: 512, svg: icon, radius: '18%' },
  // The phone cuts these to its own shape, so they fill the whole square.
  { name: 'icon-maskable-192.png', size: 192, svg: icon },
  { name: 'icon-maskable-512.png', size: 512, svg: icon },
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
