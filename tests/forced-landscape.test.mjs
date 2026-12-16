/**
 * A portrait tablet turned sideways by the Orientation setting: the page is
 * rotated, so its height is the screen's width, and the lists inside the icon
 * picker and the station browser take their height caps from vw, not vh.
 * The rules once named classes the page doesn't have, so both lists kept
 * their upright caps (taller than the turned screen). Real Chromium (jsdom
 * applies no CSS), so it needs Playwright's Chromium
 * (`npx playwright install chromium`), like the promise checks.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from './browser-harness.mjs';

const VIEWPORT = { width: 800, height: 1280 };
const station = { id: 's1', label: 'One', sub: '', url: 'https://stream.example/one.mp3', emoji: '📻', color: 'blue' };
const seedWith = (orientation) => `try { localStorage.setItem('rgxl_cfg', ${JSON.stringify(JSON.stringify({ orientation, streams: [station] }))}); } catch (e) {}`;

const caps = (page) => page.evaluate(() => ({
  turned: /force-landscape-/.test(document.documentElement.className),
  icons: getComputedStyle(document.querySelector('.emoji-grid')).maxHeight,
  results: getComputedStyle(document.querySelector('.stream-browser-results')).maxHeight,
}));

for (const orientation of ['landscape-cw', 'landscape-ccw']) {
  test(`turned sideways (${orientation}), the icon and station lists are capped by the screen's width`, async () => {
    const { page, close } = await openApp({ viewport: VIEWPORT, initScript: seedWith(orientation) });
    try {
      assert.deepEqual(await caps(page), { turned: true, icons: '400px', results: '440px' }); // 50vw and 55vw of 800
    } finally {
      await close();
    }
  });
}

test('upright, both lists keep their caps from the screen\'s height — unhappy path', async () => {
  const { page, close } = await openApp({ viewport: VIEWPORT, initScript: seedWith('auto') });
  try {
    assert.deepEqual(await caps(page), { turned: false, icons: '640px', results: '704px' }); // 50vh and 55vh of 1280
  } finally {
    await close();
  }
});
