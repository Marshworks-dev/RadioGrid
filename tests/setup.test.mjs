/**
 * First-run setup (FIRST-RUN SETUP in the app): the "Set up this radio" bar
 * on a new radio and the three steps behind it, Stations, Look and Lock.
 *
 * Who sees the bar and who never does, how it goes away for good and comes
 * back after Reset; each step's controls and limits; Next saving the way
 * Apply does while Skip, Back and Escape save nothing; Run setup again from
 * settings; the idle timeout; the update reload waiting; setup never
 * playing a station. The Chromium walks (browser-harness.mjs,
 * contrast-rendered.mjs) visit every setup screen by name; the last test
 * here holds that list to the page.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadApp } from './harness.mjs';
import { installClock, installFakeAudio, installSpeech, CONNECT_MS } from './playback-fakes.mjs';

const MIN = 60 * 1000;
const frame = (w) => new Promise((r) => w.requestAnimationFrame(() => r()));
const DEFAULT_PROFILE = JSON.parse(readFileSync(new URL('../profiles/default.json', import.meta.url), 'utf-8'));

const $ = (w, sel) => w.document.querySelector(sel);
const bar = (w) => $(w, '#setup-bar');
const barShown = (w) => !bar(w).hidden;
const stepEl = (w, id) => $(w, '#' + id);
const open = (w, id) => stepEl(w, id).classList.contains('visible');
const openStep = (w) => ['setup-stations', 'setup-look', 'setup-lock'].find((id) => open(w, id)) || null;
const click = (w, sel) => { const el = $(w, sel); assert.ok(el, `${sel} is there`); el.click(); };
const inStep = (w, id, sel) => $(w, `#${id} ${sel}`);
const stored = (w) => JSON.parse(w.localStorage.getItem('rgxl_cfg') || 'null');
// theme-snap is on for a moment after any theme change, to skip the fade.
const themeClasses = (w) => w.document.documentElement.className.replace(/\s*theme-snap\b/, '');
const escape = (w) => w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

/** A radio nobody has set up yet, as the setup bar sees one. */
function newRadio(opts = {}) {
  return loadApp({ firstRun: true, ...opts });
}

/** The same radio launched again, on this one's storage. */
function relaunch(w, opts = {}) {
  const saved = {};
  for (let i = 0; i < w.localStorage.length; i++) saved[w.localStorage.key(i)] = w.localStorage.getItem(w.localStorage.key(i));
  w.close();
  return loadApp({ firstRun: true, ...opts, beforeParse(win) {
    for (const [k, v] of Object.entries(saved)) win.localStorage.setItem(k, v);
  } });
}

/** Open setup from the bar and wait for the first step's frame. */
async function startSetup(w) {
  click(w, '#setup-start');
  await frame(w);
}

/** Previews play through `new Audio()`, which jsdom can't play. */
function quietPreviews(w) {
  w.HTMLMediaElement.prototype.play = function () { return w.Promise.resolve(); };
  w.HTMLMediaElement.prototype.pause = function () {};
}

// ── Who sees the bar ───────────────────────────────────────────────────────

test('a new radio over http shows "Set up this radio" with Set up and Not now, above stations that still play', async () => {
  const w = newRadio();
  assert.ok(barShown(w));
  assert.equal($(w, '#setup-bar-text').textContent, 'Set up this radio');
  assert.equal($(w, '#setup-start').textContent, 'Set up');
  assert.equal($(w, '#setup-not-now').textContent, 'Not now');
  assert.equal(bar(w).getAttribute('aria-modal'), null, 'a bar, not a dialog');
  assert.equal(bar(w).nextElementSibling.id, 'buttons', 'right above the stations');
  assert.equal(w.document.querySelector('[inert]'), null, 'nothing behind it is shut off');
  assert.equal($(w, '#settings-btn').hidden, false, 'the Settings button is there as usual');

  const clock = installClock(w);
  const audio = installFakeAudio(w, $(w, '#audio-player'));
  $(w, '.stream-btn').click();
  await clock.tick(CONNECT_MS + 100);
  assert.equal(audio.state.paused, false, 'the station under the bar plays');
  assert.equal($(w, '.stream-btn').getAttribute('aria-current'), 'true');
  assert.deepEqual(w.__bootErrors.map((e) => e.message), []);
});

test('the iOS app (a Capacitor bridge, here on http) shows the bar too', () => {
  const w = newRadio({ beforeParse(win) { win.Capacitor = { Plugins: {} }; } });
  assert.ok(barShown(w));
});

test('never shown on a radio with saved settings or a saved PIN — unhappy path', () => {
  for (const [what, key, value] of [['saved settings', 'rgxl_cfg', JSON.stringify({ theme: 'dark' })], ['a saved PIN', 'rgxl_pin', '1234'], ['a PIN saved as none', 'rgxl_pin', '']]) {
    const w = newRadio({ beforeParse(win) { win.localStorage.setItem(key, value); } });
    assert.equal(barShown(w), false, what);
    w.close();
  }
});

test('never shown by a branded build: one with a PIN, a name of its own, or both — unhappy path', () => {
  const builds = [
    ['the example-org fixture', 'example-org'],
    ['a PIN in the profile', { ...DEFAULT_PROFILE, pin: '1357' }],
    ['a name in the profile', { ...DEFAULT_PROFILE, orgName: 'Maple Street Home' }],
  ];
  for (const [what, profile] of builds) {
    const w = newRadio({ profile });
    assert.equal(barShown(w), false, what);
    assert.equal($(w, '#setup-again-section').hidden, true, `${what}: no Run setup again either`);
    w.openSetup(true);
    assert.equal(openStep(w), null, `${what}: setup can't be opened at all`);
    w.close();
  }
});

test('never shown on a file:// copy (the Android APK), even one with a native bridge — unhappy path', () => {
  // jsdom gives file:// no storage, and a failed read already hides the bar;
  // the APK's WebView has storage, so give this copy some.
  for (const bridge of [false, true]) {
    const w = loadApp({ url: 'file:///android_asset/RadioGridXL.html', firstRun: true, beforeParse(win) {
      const items = new Map();
      const storage = {
        getItem: (k) => (items.has(k) ? items.get(k) : null),
        setItem: (k, v) => { items.set(k, String(v)); },
        removeItem: (k) => { items.delete(k); },
        key: (i) => [...items.keys()][i] ?? null,
        get length() { return items.size; },
      };
      Object.defineProperty(win, 'localStorage', { configurable: true, get: () => storage });
      if (bridge) win.Capacitor = { Plugins: {} };
    } });
    assert.equal(w.localStorage.getItem('rgxl_cfg'), null, 'storage works and holds nothing yet');
    assert.equal(barShown(w), false, bridge ? 'with a bridge' : 'without');
    assert.equal($(w, '#setup-again-section').hidden, true);
    w.close();
  }
});

test('the setup flag lives outside rgxl_cfg and backups', async () => {
  const w = newRadio();
  click(w, '#setup-not-now');
  assert.equal(w.localStorage.getItem('rgxl_setup'), 'done');
  assert.equal(w.localStorage.getItem('rgxl_cfg'), null, 'Not now saves no settings');
  w.openSettings();
  await frame(w);
  w.applySettings();
  assert.ok(stored(w));
  assert.equal('setup' in stored(w), false);
  assert.equal(Object.keys(w.buildBackupPayload(true)).some((k) => /setup/i.test(k)), false);
});

test('the stations are sized around the bar: its height comes out of their room', () => {
  const w = newRadio({ seed: {} });
  const d = w.document;
  Object.defineProperty(w, 'innerWidth', { configurable: true, value: 390 });
  Object.defineProperty(w, 'innerHeight', { configurable: true, value: 844 });
  Object.defineProperty(d.getElementById('app'), 'clientHeight', { configurable: true, get: () => 844 });
  Object.defineProperty(d.getElementById('header'), 'offsetHeight', { configurable: true, get: () => 70 });
  Object.defineProperty(d.getElementById('simple-stop'), 'offsetHeight', { configurable: true, value: 74 });
  Object.defineProperty(bar(w), 'offsetHeight', { configurable: true, get: () => 60 });
  const streams = [1, 2, 3, 4].map((n) => ({ id: 's' + n, label: 'Station ' + n, url: 'https://example.com/' + n }));
  w.eval('cfg').streams = streams; // four stations: two rows of a grid
  w.renderButtons();
  const withBar = parseFloat(d.getElementById('buttons').style.getPropertyValue('--btn-row-h'));
  click(w, '#setup-not-now');
  const without = parseFloat(d.getElementById('buttons').style.getPropertyValue('--btn-row-h'));
  assert.ok(Math.abs(without - withBar - 30) <= 1, `two rows share the bar's 60px: ${withBar} → ${without}`);
});

// ── The bar goes away for good, and Reset brings it back ───────────────────

test('Not now removes the bar for good, and focus goes to the first station', () => {
  let w = newRadio();
  $(w, '#setup-not-now').focus();
  click(w, '#setup-not-now');
  assert.equal(barShown(w), false);
  assert.equal(w.document.activeElement, $(w, '.stream-btn'));
  w = relaunch(w);
  assert.equal(barShown(w), false, 'not back on the next launch');
});

test('Apply in settings removes the bar for good', async () => {
  let w = newRadio();
  w.openSettings();
  await frame(w);
  w.applySettings();
  assert.equal(barShown(w), false);
  assert.equal(w.localStorage.getItem('rgxl_setup'), 'done');
  w = relaunch(w);
  assert.equal(barShown(w), false);
});

test('an Apply that storage refuses leaves the bar — unhappy path', async () => {
  const w = newRadio();
  w.openSettings();
  await frame(w);
  const setItem = w.Storage.prototype.setItem;
  w.Storage.prototype.setItem = function (k, v) { if (k === 'rgxl_cfg') throw new w.DOMException('full', 'QuotaExceededError'); return setItem.call(this, k, v); };
  w.applySettings();
  assert.equal(w.localStorage.getItem('rgxl_setup'), null);
  assert.ok(barShown(w));
});

test('importing a backup removes the bar for good', async () => {
  let w = newRadio();
  w.openSettings();
  await frame(w);
  w.importBackupText(JSON.stringify({ v: 1, theme: 'dark', streams: [{ id: 'a', label: 'WWOZ', url: 'https://wwoz-sc.streamguys1.com/wwoz-hi.mp3' }] }));
  assert.match($(w, '#backup-status').textContent, /restored/);
  assert.equal(barShown(w), false);
  w = relaunch(w);
  assert.equal(barShown(w), false);
});

test('a backup that fails to import leaves the bar — unhappy path', async () => {
  const w = newRadio();
  w.openSettings();
  await frame(w);
  w.importBackupText('not json');
  assert.equal(w.localStorage.getItem('rgxl_setup'), null);
});

test('Reset to Defaults brings the bar back, on this launch and the next', async () => {
  let w = newRadio();
  click(w, '#setup-not-now');
  w.openSettings();
  await frame(w);
  w.confirmReset();
  w.executeReset();
  assert.equal(w.eval('settingsOpen'), false);
  assert.ok(barShown(w), 'back at once');
  assert.ok(stored(w), 'Reset saved its settings');
  w = relaunch(w);
  assert.ok(barShown(w), 'and after a relaunch, settings saved or not');
});

test('after Reset on a radio with a PIN, the bar stays away: Set up would get past the PIN — unhappy path', async () => {
  const w = newRadio();
  click(w, '#setup-not-now');
  w.localStorage.setItem('rgxl_pin', '1234');
  w.openSettings();
  await frame(w);
  w.confirmReset();
  w.executeReset();
  assert.equal(barShown(w), false);
});

test('with setup under way but the Settings button hidden, the bar stays away: Set up would get past the five taps — unhappy path', () => {
  const w = newRadio({ beforeParse(win) {
    win.localStorage.setItem('rgxl_setup', 'pending');
    win.localStorage.setItem('rgxl_cfg', JSON.stringify({ settingsButton: 'off' }));
  } });
  assert.equal(barShown(w), false);
  const shown = newRadio({ beforeParse(win) {
    win.localStorage.setItem('rgxl_setup', 'pending');
    win.localStorage.setItem('rgxl_cfg', JSON.stringify({ settingsButton: 'on' }));
  } });
  assert.equal(barShown(shown), true, 'the same radio with the button showing is offered setup');
});

// ── The three steps ────────────────────────────────────────────────────────

test('setup is three dialogs, Stations, Look and Lock, each named with "Step n of 3", focused on its name, with Back, Skip and Next', async () => {
  const w = newRadio();
  await startSetup(w);
  const steps = [['setup-stations', 'Stations, Step 1 of 3'], ['setup-look', 'Look, Step 2 of 3'], ['setup-lock', 'Lock, Step 3 of 3']];
  for (const [i, [id, name]] of steps.entries()) {
    const el = stepEl(w, id);
    assert.equal(openStep(w), id, `step ${i + 1} is open`);
    assert.equal(el.getAttribute('role'), 'dialog');
    assert.equal(el.getAttribute('aria-modal'), 'true');
    const title = w.document.getElementById(el.getAttribute('aria-labelledby'));
    assert.equal(title.textContent, name);
    await frame(w);
    assert.equal(w.document.activeElement, title, `${id}: focus on the step's name`);
    assert.ok(bar(w).hasAttribute('inert') || bar(w).closest('[inert]'), `${id}: the radio behind is shut off`);
    const words = [...el.querySelectorAll('.setup-actions button')].map((b) => b.textContent);
    assert.deepEqual(words, i === 0 ? ['Skip', 'Next'] : i === 2 ? ['Back', 'Skip', 'Finish'] : ['Back', 'Skip', 'Next']);
    inStep(w, id, '.setup-skip').click();
  }
  assert.equal(openStep(w), null, 'Skip on the last step ends setup');
  assert.equal(barShown(w), false, 'and setup is finished');
});

test('Back goes to the step before, and saves nothing from the step it leaves', async () => {
  const w = newRadio();
  await startSetup(w);
  inStep(w, 'setup-stations', '.setup-next').click();
  const after1 = w.localStorage.getItem('rgxl_cfg');
  [...stepEl(w, 'setup-look').querySelectorAll('.setup-preset')].find((b) => b.dataset.preset === 'Simplest').click();
  inStep(w, 'setup-look', '.setup-back').click();
  assert.equal(openStep(w), 'setup-stations');
  assert.equal(w.localStorage.getItem('rgxl_cfg'), after1, 'the look was not saved');
  assert.notEqual(w.document.documentElement.dataset.size, 'xlarge', 'and the radio is back to its saved look');
});

test('Stations: the step says where to search for a station no shelf has, by the name of the button in settings', async () => {
  const w = newRadio();
  await startSetup(w);
  const hint = $(w, '#setup-stations #setup-more-stations');
  assert.ok(hint, 'the Stations step has the pointer');
  const button = $(w, '.stream-browse-btn').textContent.trim();
  assert.ok(button, 'settings has its browse button');
  assert.ok(hint.textContent.includes('Settings') && hint.textContent.includes(button), `names Settings and "${button}"`);
  $(w, '#setup-shelves .sb-shelf').click();
  assert.equal(hint.hidden, false, 'and it stays with a shelf open');
});

test('Stations: a shelf adds a station, Take off removes one, and both show on the list', async () => {
  const w = newRadio();
  await startSetup(w);
  const names = () => [...w.document.querySelectorAll('#setup-on-radio .setup-station-name')].map((n) => n.textContent);
  assert.deepEqual(names(), DEFAULT_PROFILE.streams.map((s) => s.label), 'starts from the radio\'s stations');
  assert.equal($(w, '#setup-station-count').textContent, '2 of 8');
  $(w, '#setup-shelves .sb-shelf[data-shelf="jazz"]').click();
  const add = $(w, '#setup-shelves .sb-result-add');
  assert.equal(add.getAttribute('aria-label'), 'Add Jazz 88 KBEM');
  add.click();
  assert.deepEqual(names().slice(-1), ['Jazz 88 KBEM']);
  assert.equal($(w, '#setup-station-count').textContent, '3 of 8');
  assert.equal(w.document.activeElement.className, 'sb-result-added', 'focus on the row\'s Added');
  assert.match($(w, '#setup-stations-said').textContent, /Added Jazz 88 KBEM\. 3 of 8 stations\./);
  const off = [...w.document.querySelectorAll('#setup-on-radio .setup-take-off')].find((b) => b.getAttribute('aria-label') === 'Take off Jazz 88 KBEM');
  off.click();
  assert.equal(names().includes('Jazz 88 KBEM'), false);
  assert.ok($(w, '#setup-shelves .sb-result .sb-result-add[aria-label="Add Jazz 88 KBEM"]'), 'the shelf row offers + Add again');
  assert.equal(w.localStorage.getItem('rgxl_cfg'), null, 'nothing saved before Next');
});

test('Stations: never below 1 — the last station can\'t be taken off, and the step says why (unhappy path)', async () => {
  const w = newRadio();
  await startSetup(w);
  $(w, '#setup-on-radio .setup-take-off').click();
  const offs = [...w.document.querySelectorAll('#setup-on-radio .setup-take-off')];
  assert.equal(offs.length, 1);
  assert.equal(offs[0].disabled, true);
  w.takeOffSetupStation(0); // even called directly
  assert.equal(w.document.querySelectorAll('#setup-on-radio li').length, 1);
  assert.equal($(w, '#setup-station-limit').hidden, false);
  assert.match($(w, '#setup-station-limit').textContent, /needs at least one station/);
});

test('Stations: never above 8 — every + Add turns off at 8, and the step says why (unhappy path)', async () => {
  const w = newRadio();
  await startSetup(w);
  $(w, '#setup-shelves .sb-shelf[data-shelf="classical"]').click(); // 7 stations on this shelf
  for (let i = 0; i < 6; i++) $(w, '#setup-shelves .sb-result-add:not([disabled])').click();
  assert.equal($(w, '#setup-station-count').textContent, '8 of 8');
  const adds = [...w.document.querySelectorAll('#setup-shelves .sb-result-add')];
  assert.ok(adds.length > 0 && adds.every((b) => b.disabled), 'the + Add left is off');
  assert.match($(w, '#setup-station-limit').textContent, /the most a radio holds/);
  w.addSetupStation(w.eval('SHELVES')[0].stations[1], w.eval('SHELVES')[0]); // even called directly
  assert.equal(w.document.querySelectorAll('#setup-on-radio li').length, 8);
  inStep(w, 'setup-stations', '.setup-next').click();
  assert.equal(stored(w).streams.length, 8);
});

test('Stations: a playing preview stops when the step is left, by Next, Skip, Escape or the idle timeout', async () => {
  for (const how of ['Next', 'Skip', 'Escape', 'idle']) {
    const w = newRadio();
    quietPreviews(w);
    const clock = installClock(w);
    await startSetup(w);
    $(w, '#setup-shelves .sb-shelf').click();
    $(w, '#setup-shelves .sb-result-play').click();
    assert.ok(w.sbPreviewAudio, `${how}: a preview plays`);
    if (how === 'Next') inStep(w, 'setup-stations', '.setup-next').click();
    else if (how === 'Skip') inStep(w, 'setup-stations', '.setup-skip').click();
    else if (how === 'Escape') escape(w);
    else await clock.tick(3 * MIN + 31 * 1000);
    assert.equal(w.sbPreviewAudio, null, `${how}: the preview stopped`);
    assert.notEqual(openStep(w), 'setup-stations', how);
    w.close();
  }
});

test('Look: Standard, Low Vision and Simplest, each shown on the radio at once', async () => {
  const w = newRadio();
  await startSetup(w);
  inStep(w, 'setup-stations', '.setup-skip').click();
  const presets = [...stepEl(w, 'setup-look').querySelectorAll('.setup-preset')];
  assert.deepEqual(presets.map((b) => b.querySelector('.setup-preset-name').textContent), ['Standard', 'Low Vision', 'Simplest']);
  assert.equal($(w, '#setup-presets').getAttribute('role'), 'radiogroup');
  presets[1].click();
  assert.match(w.document.documentElement.className, /theme-contrast-dark/, 'High Contrast now');
  assert.equal(w.document.documentElement.dataset.size, 'ultra');
  assert.equal(presets[1].getAttribute('aria-checked'), 'true');
  assert.equal(w.localStorage.getItem('rgxl_cfg'), null, 'shown, not saved');
  inStep(w, 'setup-look', '.setup-next').click();
  assert.equal(stored(w).theme, 'contrast-dark');
  assert.equal(stored(w).size, 'ultra');
});

test('Look: leaving by Skip, Back or Escape puts the saved look back (unhappy path)', async () => {
  for (const how of ['Skip', 'Back', 'Escape']) {
    const w = newRadio();
    await startSetup(w);
    inStep(w, 'setup-stations', '.setup-skip').click();
    const before = themeClasses(w);
    const size = w.document.documentElement.dataset.size;
    [...stepEl(w, 'setup-look').querySelectorAll('.setup-preset')][1].click();
    if (how === 'Escape') escape(w);
    else inStep(w, 'setup-look', how === 'Skip' ? '.setup-skip' : '.setup-back').click();
    assert.equal(themeClasses(w), before, how);
    assert.equal(w.document.documentElement.dataset.size, size, how);
    assert.equal(w.eval('cfg').tts, 'off', `${how}: Low Vision's voice is off again`);
    assert.equal(w.localStorage.getItem('rgxl_cfg'), null, how);
    w.close();
  }
});

test('Lock: shows the radio as it is and changes nothing unless a control is used', async () => {
  // A radio already set to hidden button and a PIN, reached by Run setup again.
  const w = loadApp({ seed: { rgxl_cfg: JSON.stringify({ v: 1, settingsButton: 'off', theme: 'dark' }), rgxl_pin: '1234' } });
  w.openSettings();
  await frame(w);
  w.runSetupAgain();
  inStep(w, 'setup-stations', '.setup-skip').click();
  inStep(w, 'setup-look', '.setup-skip').click();
  assert.equal($(w, '#setup-hide-switch').getAttribute('aria-checked'), 'true', 'the button is hidden now, and shows so');
  assert.equal($(w, '#setup-pin').value, '1234');
  assert.match($(w, '#setup-pin-hint').textContent, /has a PIN/);
  inStep(w, 'setup-lock', '.setup-next').click();
  assert.equal(openStep(w), null);
  assert.equal(stored(w).settingsButton, 'off', 'never turned back on by default');
  assert.equal(w.localStorage.getItem('rgxl_pin'), '1234');
});

test('Lock on a new radio: Finish with nothing changed saves no PIN and keeps the button', async () => {
  const w = newRadio();
  await startSetup(w);
  inStep(w, 'setup-stations', '.setup-skip').click();
  inStep(w, 'setup-look', '.setup-skip').click();
  assert.equal($(w, '#setup-hide-switch').getAttribute('aria-checked'), 'false');
  assert.equal($(w, '#setup-pin').value, '');
  assert.match($(w, '#setup-pin-hint').textContent, /no PIN/);
  inStep(w, 'setup-lock', '.setup-next').click();
  assert.equal(w.localStorage.getItem('rgxl_pin'), null);
  assert.equal($(w, '#settings-btn').hidden, false);
});

test('Lock: hiding the Settings button goes through the five-tap practice; Cancel leaves it shown', async () => {
  const w = newRadio();
  await startSetup(w);
  inStep(w, 'setup-stations', '.setup-skip').click();
  inStep(w, 'setup-look', '.setup-skip').click();
  const sw = $(w, '#setup-hide-switch');
  sw.click();
  assert.ok($(w, '#hide-overlay').classList.contains('visible'), 'the practice opens over the step');
  click(w, '#hide-cancel');
  assert.equal(sw.getAttribute('aria-checked'), 'false', 'cancelled: still shown');
  assert.equal(openStep(w), 'setup-lock');
  sw.click();
  for (let i = 0; i < 5; i++) click(w, '#hide-practice');
  click(w, '#hide-done');
  assert.equal(sw.getAttribute('aria-checked'), 'true');
  assert.equal(w.document.activeElement, sw, 'focus back on the switch');
  assert.equal($(w, '#settings-btn').hidden, false, 'not hidden until Finish');
  assert.equal(w.eval('cfgSnapshot'), null, 'no settings visit was faked');
  inStep(w, 'setup-lock', '.setup-next').click();
  assert.equal(stored(w).settingsButton, 'off');
  assert.equal($(w, '#settings-btn').hidden, true, 'the logo is the way in now');
});

test('Lock: a PIN of 1 to 3 digits is refused with a message, and nothing is saved (unhappy path)', async () => {
  const w = newRadio();
  await startSetup(w);
  inStep(w, 'setup-stations', '.setup-skip').click();
  inStep(w, 'setup-look', '.setup-skip').click();
  for (const short of ['1', '12', '123', '12a']) {
    $(w, '#setup-pin').value = short;
    inStep(w, 'setup-lock', '.setup-next').click();
    assert.equal(openStep(w), 'setup-lock', `${short}: still open`);
    assert.match(inStep(w, 'setup-lock', '.setup-status').textContent, /A PIN is 4 digits/, short);
    assert.equal(w.localStorage.getItem('rgxl_pin'), null, short);
    assert.equal(w.localStorage.getItem('rgxl_cfg'), null, `${short}: the step saved nothing`);
  }
  $(w, '#setup-pin').value = '2468';
  inStep(w, 'setup-lock', '.setup-next').click();
  assert.equal(openStep(w), null);
  assert.equal(w.localStorage.getItem('rgxl_pin'), '2468');
});

test('Lock: clearing an existing PIN removes it', async () => {
  const w = loadApp({ seed: { rgxl_cfg: JSON.stringify({ v: 1 }), rgxl_pin: '1234' } });
  w.openSettings();
  await frame(w);
  w.runSetupAgain();
  w.setupSkip();
  w.setupSkip();
  $(w, '#setup-pin').value = '';
  w.setupNext();
  assert.equal(w.localStorage.getItem('rgxl_pin'), '');
});

// ── Saving: Next as Apply does, Skip and Back nothing ──────────────────────

test('Next saves each step as Apply does; Skip saves nothing from its step', async () => {
  const w = newRadio();
  await startSetup(w);
  $(w, '#setup-shelves .sb-shelf[data-shelf="news"]').click();
  $(w, '#setup-shelves .sb-result-add').click();
  inStep(w, 'setup-stations', '.setup-skip').click();
  assert.equal(w.localStorage.getItem('rgxl_cfg'), null, 'Skip: nothing saved');
  assert.equal(w.document.querySelectorAll('.stream-btn').length, 2, 'and the radio has its two stations still');
  inStep(w, 'setup-look', '.setup-back').click();
  $(w, '#setup-shelves .sb-shelf[data-shelf="news"]').click();
  $(w, '#setup-shelves .sb-result-add').click();
  inStep(w, 'setup-stations', '.setup-next').click();
  assert.equal(stored(w).streams.length, 3, 'Next: saved');
  assert.deepEqual(Object.keys(stored(w).streams[2]).sort(), ['color', 'emoji', 'id', 'label', 'sub', 'url'], 'a whole station, as the editor saves one');
  assert.equal(stored(w).v, 1, 'the same shape Apply saves');
  assert.equal(w.document.querySelectorAll('.stream-btn').length, 3, 'and on the radio');
  assert.equal(w.localStorage.getItem('rgxl_setup'), 'pending', 'setup under way');
  assert.ok(barShown(w));
  w.setupNext();
  w.setupNext();
  assert.equal(w.localStorage.getItem('rgxl_setup'), 'done', 'Finish ends it');
  assert.equal(barShown(w), false);
  w.openSettings();
  await frame(w);
  assert.equal(w.hasUnsavedChanges(), false, 'settings open on what setup saved, with nothing to discard');
});

test('Escape mid-setup keeps the steps already saved and nothing from the open one; the bar is there next launch', async () => {
  let w = newRadio();
  await startSetup(w);
  $(w, '#setup-shelves .sb-shelf[data-shelf="jazz"]').click();
  $(w, '#setup-shelves .sb-result-add').click();
  inStep(w, 'setup-stations', '.setup-next').click();
  [...stepEl(w, 'setup-look').querySelectorAll('.setup-preset')][2].click();
  escape(w);
  assert.equal(openStep(w), null);
  assert.equal(stored(w).streams.length, 3, 'the saved stations stay');
  assert.equal(stored(w).size, 'large', 'the open step\'s look was not saved');
  assert.ok(barShown(w), 'the bar stays');
  assert.equal(w.document.querySelector('[inert]'), null, 'nothing left shut off');
  w = relaunch(w);
  assert.ok(barShown(w), 'and comes back next launch, with settings saved');
  assert.equal(w.document.querySelectorAll('.stream-btn').length, 3);
});

test('a closed app keeps the steps saved so far, and the bar', async () => {
  let w = newRadio();
  await startSetup(w);
  inStep(w, 'setup-stations', '.setup-skip').click();
  [...stepEl(w, 'setup-look').querySelectorAll('.setup-preset')][1].click();
  inStep(w, 'setup-look', '.setup-next').click();
  w = relaunch(w); // closed on the Lock step
  assert.ok(barShown(w));
  assert.match(w.document.documentElement.className, /theme-contrast-dark/);
});

test('storage refusing a save: the step stays open, says so as Apply does, and the radio keeps what was saved (unhappy path)', async () => {
  const w = newRadio();
  await startSetup(w);
  const setItem = w.Storage.prototype.setItem;
  w.Storage.prototype.setItem = function (k, v) { if (k === 'rgxl_cfg') throw new w.DOMException('full', 'QuotaExceededError'); return setItem.call(this, k, v); };
  $(w, '#setup-shelves .sb-shelf[data-shelf="jazz"]').click();
  $(w, '#setup-shelves .sb-result-add').click();
  inStep(w, 'setup-stations', '.setup-next').click();
  assert.equal(openStep(w), 'setup-stations', 'still on the step');
  const status = inStep(w, 'setup-stations', '.setup-status');
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, w.eval('SETUP_SAVE_FAILED_MESSAGE'));
  assert.equal(status.getAttribute('role'), 'alert');
  assert.equal(w.document.querySelectorAll('.stream-btn').length, 2, 'the radio keeps its saved stations');
  assert.equal(w.document.querySelectorAll('#setup-on-radio li').length, 3, 'the step keeps the choice, to try again');
  w.Storage.prototype.setItem = setItem;
  inStep(w, 'setup-stations', '.setup-next').click();
  assert.equal(openStep(w), 'setup-look', 'saved on the second try');
});

test('settings from a newer version: the step says so and saves nothing over them (unhappy path)', async () => {
  const w = loadApp({ seed: { rgxl_cfg: JSON.stringify({ v: 99, theme: 'dark' }) } });
  const before = w.localStorage.getItem('rgxl_cfg');
  w.openSettings();
  await frame(w);
  w.runSetupAgain();
  w.setupNext();
  assert.equal(openStep(w), 'setup-stations');
  assert.equal(inStep(w, 'setup-stations', '.setup-status').textContent, w.eval('NEWER_CONFIG_MESSAGE'));
  assert.equal(w.localStorage.getItem('rgxl_cfg'), before);
});

test('a refused PIN save after the settings saved says so, and the step stays open (unhappy path)', async () => {
  const w = newRadio();
  await startSetup(w);
  w.setupSkip();
  w.setupSkip();
  const setItem = w.Storage.prototype.setItem;
  w.Storage.prototype.setItem = function (k, v) { if (k === 'rgxl_pin') throw new w.DOMException('full', 'QuotaExceededError'); return setItem.call(this, k, v); };
  $(w, '#setup-pin').value = '2468';
  w.setupNext();
  assert.equal(openStep(w), 'setup-lock');
  assert.equal(inStep(w, 'setup-lock', '.setup-status').textContent, w.eval('SETUP_SAVE_FAILED_MESSAGE'));
  assert.equal(w.localStorage.getItem('rgxl_pin'), null);
});

test('the button hidden but the PIN refused, then setup closed: the bar goes at once, so Set up is no way back in (unhappy path)', async () => {
  const w = newRadio();
  await startSetup(w);
  w.setupSkip();
  w.setupSkip();
  w.openHidePractice($(w, '#setup-hide-switch'), () => w.eval("setupHide = 'off'; syncSetupHide();"));
  for (let i = 0; i < 5; i++) w.hidePracticeTap();
  w.finishHide();
  const setItem = w.Storage.prototype.setItem;
  w.Storage.prototype.setItem = function (k, v) { if (k === 'rgxl_pin') throw new w.DOMException('full', 'QuotaExceededError'); return setItem.call(this, k, v); };
  $(w, '#setup-pin').value = '2468';
  w.setupNext();
  assert.equal(openStep(w), 'setup-lock', 'the PIN did not save, so the step stays');
  assert.equal(stored(w).settingsButton, 'off', 'the hidden button did save');
  w.closeSetup(false);
  assert.equal(barShown(w), false);
});

// ── Run setup again ────────────────────────────────────────────────────────

test('Settings → Setup → Run setup again closes settings, then opens the steps on the radio as it is', async () => {
  const streams = [{ id: 'k', label: 'KUVO Jazz', sub: 'Jazz · Denver', url: 'https://kuvo.streamguys1.com/kuvo-aac-128', emoji: '🎷', color: 'blue' }];
  const w = loadApp({ seed: { rgxl_cfg: JSON.stringify({ v: 1, theme: 'night', size: 'xlarge', settingsButton: 'on', streams }) } });
  w.applyTheme();
  w.renderButtons();
  assert.equal(barShown(w), false, 'a set-up radio has no bar');
  $(w, '#settings-btn').focus();
  click(w, '#settings-btn');
  await frame(w);
  assert.equal(w.eval('settingsOpen'), true);
  assert.equal($(w, '#setup-again-section').hidden, false);
  assert.equal($(w, '#setup-again-btn').textContent, 'Run setup again');
  click(w, '#setup-again-btn');
  assert.equal(w.eval('settingsOpen'), false, 'settings closed first');
  assert.equal(openStep(w), 'setup-stations');
  assert.deepEqual([...w.document.querySelectorAll('#setup-on-radio .setup-station-name')].map((n) => n.textContent), ['KUVO Jazz']);
  w.setupSkip();
  assert.ok([...w.document.querySelectorAll('#setup-presets .setup-preset')].every((b) => b.getAttribute('aria-checked') === 'false'), 'Night at X-Large is no preset');
  assert.equal($(w, '#setup-look-own').hidden, false, 'it says the radio has a look of its own');
  w.setupSkip();
  assert.equal($(w, '#setup-hide-switch').getAttribute('aria-checked'), 'false');
  escape(w);
  assert.equal(openStep(w), null);
  assert.equal(barShown(w), false, 'Escape from a run again doesn\'t bring the bar');
  assert.equal(w.document.activeElement, $(w, '#settings-btn'), 'focus back where settings were opened from');
});

test('Run setup again with unsaved changes asks Discard first: Go Back keeps settings and no setup, Discard drops them and opens setup (unhappy path)', async () => {
  const w = loadApp({ seed: { rgxl_cfg: JSON.stringify({ v: 1, settingsButton: 'on' }) } });
  w.openSettings();
  await frame(w);
  w.selectChip($(w, '.chip[data-group="size"][data-val="ultra"]'), 'size', 'ultra');
  click(w, '#setup-again-btn');
  assert.ok($(w, '#discard-overlay').classList.contains('visible'), 'the usual question');
  assert.equal(openStep(w), null, 'no setup yet');
  w.cancelDiscard();
  assert.equal(w.eval('settingsOpen'), true);
  assert.equal(openStep(w), null, 'Go Back: still no setup');
  click(w, '#setup-again-btn');
  w.confirmDiscard();
  assert.equal(w.eval('settingsOpen'), false);
  assert.equal(w.document.documentElement.dataset.size, 'large', 'the unsaved change was dropped');
  assert.equal(openStep(w), 'setup-stations', 'then setup opened');
});

test('Escape on the Discard question, then a later plain close, opens no setup (unhappy path)', async () => {
  const w = loadApp({ seed: { rgxl_cfg: JSON.stringify({ v: 1, settingsButton: 'on' }) } });
  w.openSettings();
  await frame(w);
  w.selectChip($(w, '.chip[data-group="size"][data-val="ultra"]'), 'size', 'ultra');
  click(w, '#setup-again-btn');
  escape(w);
  assert.equal(w.eval('settingsOpen'), true);
  w.closeSettings();
  w.confirmDiscard();
  assert.equal(w.eval('settingsOpen'), false);
  assert.equal(openStep(w), null);
});

// ── Idle, updates, playback ────────────────────────────────────────────────

test('a setup step untouched for 3 minutes asks "Still setting up?"; 30 s on it closes, keeping saved steps, moving no focus and saying nothing', async () => {
  const w = newRadio();
  const clock = installClock(w);
  const spoken = installSpeech(w);
  await startSetup(w);
  w.setupNext(); // Stations saved
  [...stepEl(w, 'setup-look').querySelectorAll('.setup-preset')][1].click(); // picked, not saved
  await frame(w);
  const live = () => [...w.document.querySelectorAll('[aria-live], [role="status"]')].map((el) => el.textContent).join('|');
  const before = live();
  await clock.tick(2 * MIN);
  $(w, '#setup-presets .setup-preset').dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
  await clock.tick(2 * MIN);
  assert.equal($(w, '#idle-overlay').classList.contains('visible'), false, 'a touch restarts the 3 minutes');
  await clock.tick(1 * MIN + 1000);
  assert.ok($(w, '#idle-overlay').classList.contains('visible'));
  assert.equal($(w, '#idle-overlay-title').textContent, 'Still setting up?');
  assert.match($(w, '#idle-overlay-body').textContent, /Setup will close soon/);
  await frame(w);
  const moves = [];
  w.document.addEventListener('focusin', (e) => moves.push(e.target.id || e.target.className), true);
  await clock.tick(31 * 1000);
  await frame(w);
  assert.equal(openStep(w), null, 'closed');
  assert.equal($(w, '#idle-overlay').classList.contains('visible'), false);
  assert.deepEqual(moves, [], 'nothing took focus');
  assert.equal(w.document.activeElement, w.document.body);
  assert.deepEqual(spoken, [], 'no speech');
  assert.equal(live(), before, 'no live region changed');
  assert.equal(stored(w).streams.length, 2, 'Stations stayed saved');
  assert.equal(stored(w).theme, 'auto', 'the unsaved look did not');
  assert.doesNotMatch(w.document.documentElement.className, /theme-contrast/, 'and is off the radio');
  assert.ok(barShown(w), 'the bar stays for next time');
  assert.equal(w.document.querySelector('[inert]'), null, 'nothing left shut off');
});

test('Keep editing (or Escape) on the prompt keeps the step open and starts the 3 minutes again', async () => {
  for (const how of ['tap', 'Escape']) {
    const w = newRadio();
    const clock = installClock(w);
    await startSetup(w);
    await clock.tick(3 * MIN + 1000);
    assert.ok($(w, '#idle-overlay').classList.contains('visible'), how);
    if (how === 'tap') $(w, '#idle-overlay button').click();
    else escape(w);
    assert.equal($(w, '#idle-overlay').classList.contains('visible'), false, how);
    assert.equal(openStep(w), 'setup-stations', `${how}: the step stays`);
    await clock.tick(3 * MIN - 1000);
    assert.equal(openStep(w), 'setup-stations', `${how}: a fresh 3 minutes`);
    w.close();
  }
});

test('the settings prompt keeps its own words after setup used it', async () => {
  const w = newRadio();
  const clock = installClock(w);
  const words = $(w, '#idle-overlay-body').textContent;
  await startSetup(w);
  await clock.tick(3 * MIN + 31 * 1000);
  w.openSettings();
  await clock.tick(3 * MIN + 1000);
  assert.equal($(w, '#idle-overlay-body').textContent, words);
});

test('while a setup step is open the silent update reload waits', async () => {
  const w = newRadio();
  installClock(w);
  await startSetup(w);
  assert.equal(w.overlayShowing(), true);
  w.onNewVersion();
  assert.equal(w.sessionStorage.getItem('rgxl_update_reload'), null, 'no reload with a step open');
  escape(w);
  assert.equal(w.overlayShowing(), false, 'the bar alone doesn\'t hold it up');
  w.applyUpdateWhenQuiet();
  assert.equal(w.sessionStorage.getItem('rgxl_update_reload'), '1', 'reloads once setup is closed');
});

test('setup never starts a station: every step, Next, Skip and Back, with Resume on, and the radio stays silent', async () => {
  const w = newRadio();
  const clock = installClock(w);
  const audio = installFakeAudio(w, $(w, '#audio-player'));
  w.eval('cfg').resume = 'on';
  w.localStorage.setItem('rgxl_last', 's1');
  await startSetup(w);
  $(w, '#setup-shelves .sb-shelf').click();
  $(w, '#setup-shelves .sb-result-add').click();
  w.setupNext();
  [...stepEl(w, 'setup-look').querySelectorAll('.setup-preset')][1].click();
  w.setupBack();
  w.setupNext();
  w.setupNext();
  w.setupSkip();
  await clock.tick(10 * 1000);
  assert.equal(w.eval('playing'), null);
  assert.equal(audio.fetches.length, 0, 'the radio loaded nothing');
});

test('a station taken off while it plays stops when Next saves, as Remove in settings does', async () => {
  const w = newRadio();
  const clock = installClock(w);
  const audio = installFakeAudio(w, $(w, '#audio-player'));
  $(w, '.stream-btn').click();
  await clock.tick(CONNECT_MS + 100);
  assert.equal(audio.state.paused, false);
  await startSetup(w);
  $(w, '#setup-on-radio .setup-take-off').click();
  assert.equal(audio.state.paused, false, 'still playing until Next');
  w.setupNext();
  assert.equal(w.eval('playing'), null);
});

// ── Stays a radio; covered by the Chromium walks ───────────────────────────

test('nothing in setup is a link or opens a window, even with every control tapped', async () => {
  const w = newRadio();
  quietPreviews(w);
  let opened = 0;
  w.open = () => { opened++; return null; };
  await startSetup(w);
  $(w, '#setup-shelves .sb-shelf').click();
  for (const id of ['setup-stations', 'setup-look', 'setup-lock']) {
    const el = stepEl(w, id);
    assert.equal(el.querySelectorAll('a, [href], [target], form').length, 0, `${id}: no links`);
    for (const b of el.querySelectorAll('button:not(.setup-next):not(.setup-skip):not(.setup-back)')) b.click();
    if ($(w, '#hide-overlay').classList.contains('visible')) w.cancelHide();
    w.setupSkip();
  }
  assert.equal(bar(w).querySelectorAll('a, [href]').length, 0);
  assert.equal(opened, 0);
  assert.equal(w.location.href, 'http://localhost/');
});

test('the Chromium walk and the rendered-contrast walk name every setup screen (fails if one is missing)', async () => {
  const { SETUP_SCREENS } = await import('./browser-harness.mjs');
  const w = newRadio();
  const onPage = ['#setup-bar', ...[...w.document.querySelectorAll('.setup-step')].map((el) => '#' + el.id)];
  assert.deepEqual(Object.values(SETUP_SCREENS).sort(), onPage.sort(), 'SETUP_SCREENS lists the bar and every step');
  const walk = readFileSync(new URL('./browser-harness.mjs', import.meta.url), 'utf-8');
  const contrast = readFileSync(new URL('./contrast-rendered.mjs', import.meta.url), 'utf-8');
  for (const name of Object.keys(SETUP_SCREENS)) {
    assert.ok(walk.includes(`setupStep('${name}')`), `walkEverything() steps through "${name}"`);
  }
  assert.match(contrast, /SETUP_SCREENS/, 'the contrast walk reads the same list');
});
