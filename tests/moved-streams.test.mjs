/**
 * A shelf station that moved to a new stream address keeps playing on radios
 * that saved the old one: loading or restoring swaps that exact address, and
 * nothing else on the radio changes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadApp } from './harness.mjs';
import { readShelves } from '../check-shelves.mjs';

const OLD = 'https://kbem-live.streamguys1.com/kbem_aac';
const NEW = 'https://kbem-live-a.edge.audiocdn.com/12437_128k';

const html = readFileSync(new URL('../RadioGridXL.html', import.meta.url), 'utf-8');

/** A radio saved before the move, with the station renamed and trimmed. */
const SAVED = {
  v: 1,
  theme: 'light',
  volume: 60,
  settingsButton: 'on',
  streams: [
    { id: 's1', label: 'Folk', sub: '', url: 'https://example.com/folk', emoji: '🪕', color: 'teal' },
    { id: 's2', label: "Dad's jazz", sub: 'Minneapolis', url: OLD, emoji: '🎷', color: 'purple', gain: 0.5 },
  ],
};
const MOVED = SAVED.streams.map((s) => (s.url === OLD ? { ...s, url: NEW } : s));

const boot = (cfg) => loadApp({ beforeParse: (win) => win.localStorage.setItem('rgxl_cfg', JSON.stringify(cfg)) });
const stored = (w) => JSON.parse(w.localStorage.getItem('rgxl_cfg'));

test('a radio that saved the old address loads the new one, and keeps it on the next save', () => {
  const w = boot(SAVED);
  assert.deepEqual(stored(w).streams, SAVED.streams, 'loading alone writes nothing');
  w.saveSettings();
  const after = stored(w);
  assert.deepEqual(after.streams, MOVED, 'only the address changed');
  assert.equal(after.v, 1);
  assert.equal(after.theme, 'light');
  assert.equal(after.volume, 60);
  w.close();
});

test('restoring a backup made before the move swaps the address too', () => {
  const w = loadApp();
  w.openSettings();
  w.importBackupText(JSON.stringify(SAVED));
  assert.equal(w.document.getElementById('backup-status').textContent, 'Backup restored.');
  assert.deepEqual(stored(w).streams, MOVED);
  w.close();
});

test('any other address is kept exactly — unhappy path', () => {
  const w = loadApp();
  for (const url of [
    NEW, OLD + '?x=1', OLD + '/', OLD.replace('https:', 'http:'), OLD.toUpperCase().replace('HTTPS', 'https'),
    'https://kbem-live.streamguys1.com/other', 'https://example.com/?u=' + OLD,
  ]) {
    assert.equal(w.validateConfig({ streams: [{ id: 'a', label: 'A', url }] }).streams[0].url, url, url);
  }
  // Text that names a built-in property isn't an address, and still blanks.
  for (const url of ['constructor', '__proto__', '', 7, null]) {
    assert.equal(w.validateConfig({ streams: [{ id: 'a', label: 'A', url }] }).streams[0].url, '', String(url));
  }
  w.close();
});

test('every moved address leads to a station on the shelf, and no shelf station uses an old one', () => {
  const block = html.match(/const MOVED_STREAMS = new Map\(\[([\s\S]*?)\]\);/)[1];
  const pairs = [...block.matchAll(/\['([^']+)', '([^']+)'\]/g)].map((m) => [m[1], m[2]]);
  assert.ok(pairs.some(([from, to]) => from === OLD && to === NEW), 'found the list');
  const shelf = new Set(readShelves(html).flatMap((s) => s.stations.map((st) => st.url)));
  for (const [from, to] of pairs) {
    assert.ok(shelf.has(to), `${to} is on the shelf, so the weekly check plays it`);
    assert.equal(shelf.has(from), false, `${from} is off the shelf`);
  }
});
