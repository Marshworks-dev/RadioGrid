/* ================================================================
   FIRST-RUN SETUP
   A new radio offers, in a bar above the stations, to walk whoever is
   setting it up through three short steps: stations, look, lock. The
   bar never covers the stations, which play as usual under it. Each
   step is a dialog with Back, Skip and Next: Next saves that step the
   way Apply does (saveSettings(), then setPin()), Skip and Back save
   nothing from it, and Escape or the idle timeout keep the steps
   already saved.

   Whether the bar shows is its own top-level key, outside rgxl_cfg and
   backups:
     missing    offered only to a radio with nothing saved yet
     'pending'  offered: setup was started from the bar and a step was
                saved, or Reset to Defaults asked for it again
     'done'     never again: Not now, setup finished, Apply, an import
   Only the generic build offers it, hosted or in the iOS app. A branded
   radio and the file:// APK are set up another way.

   This file runs after init(), so init() calls nothing in it: the bar
   is offered at the end of this file instead.
   ================================================================ */

const SETUP_KEY = 'rgxl_setup';
const SETUP_PENDING = 'pending';
const SETUP_DONE = 'done';
const GENERIC_ORG_NAME = 'RadioGrid'; // the default profile's name (profiles/default.json)
const SETUP_STEPS = ['setup-stations', 'setup-look', 'setup-lock'];
const SETUP_PIN_SHORT = 'A PIN is 4 digits. Finish it, or clear the box for no PIN.';
// Apply's message (SAVE_FAILED_MESSAGE) in setup's words: there's no Apply here.
const SETUP_SAVE_FAILED_MESSAGE = "Couldn't save on this device, so this step would be lost when the app restarts. Try Next again, or Skip to leave it as it was.";

/* var, not let: the idle and Escape handlers read it, and an event that
   arrived before this file ran would otherwise throw. -1 = no step open. */
var setupStep = -1;
let setupReturnFocus = null; // what had focus before setup opened
let setupFromBar = false;    // started from the bar: a saved step keeps the bar for next launch
let setupAfterDiscard = false; // Run setup again is waiting on the Discard question
let setupStations = null;    // the Stations step's list, saved by Next
let setupShelf = null;       // the shelf open in the Stations step, or null
let setupLookBefore = null;  // the radio's saved look, put back if the Look step isn't saved
let setupHide = null;        // the Lock step's Settings button: 'on' shown, 'off' hidden

function readSetupFlag() {
  try {
    return localStorage.getItem(SETUP_KEY);
  } catch (e) {
    console.warn('[setup] could not read rgxl_setup:', e && e.name);
    return SETUP_DONE; // storage unavailable: nothing could be saved anyway
  }
}

function writeSetupFlag(value) {
  try {
    localStorage.setItem(SETUP_KEY, value);
    return true;
  } catch (e) {
    console.error('[setup] could not save rgxl_setup:', e && e.name, e && e.message);
    return false;
  }
}

/** The generic build, hosted over http(s) or inside the iOS app. Never a
    file:// copy, and never a build with its own name or PIN. */
function setupAvailable() {
  if (PROFILE.pin !== '' || PROFILE.orgName !== GENERIC_ORG_NAME) return false;
  if (location.protocol === 'file:') return false;
  return /^https?:$/.test(location.protocol) || !!window.Capacitor;
}

/** Nothing saved on this radio yet: no settings and no PIN. */
function nothingSaved() {
  try {
    return localStorage.getItem('rgxl_cfg') === null && localStorage.getItem('rgxl_pin') === null;
  } catch (e) {
    return false;
  }
}

/** Whether the bar should show now. A radio with a PIN in force, or with
    the Settings button hidden, never shows it: Set up would be a way past
    either. */
function setupWanted() {
  if (!setupAvailable()) return false;
  const flag = readSetupFlag();
  if (flag === null) return nothingSaved();
  return flag === SETUP_PENDING && !getPin() && settingsButtonShown();
}

function offerSetup() {
  document.getElementById('setup-again-section').hidden = !setupAvailable();
  showSetupBar(setupWanted());
}

/** Show or hide the bar. The stations are laid out again around it, and
    focus that was on it goes to the first station. */
function showSetupBar(show) {
  const bar = document.getElementById('setup-bar');
  if (bar.hidden === !show) return;
  const hadFocus = bar.contains(document.activeElement);
  bar.hidden = !show;
  renderButtons();
  if (hadFocus) restoreFocus(document.querySelector('#buttons .stream-btn'));
}

/** For good: Not now, setup finished, Apply, or a restored backup. */
function markSetupDone() {
  if (setupAvailable()) writeSetupFlag(SETUP_DONE);
  showSetupBar(false);
}

/** Reset to Defaults: offer setup again, even with settings now saved. */
function offerSetupAgain() {
  if (!setupAvailable()) return;
  writeSetupFlag(SETUP_PENDING);
  offerSetup();
}

function setupBarStart() {
  if (document.getElementById('setup-bar').hidden) return;
  openSetup(true);
}

function setupNotNow() {
  if (document.getElementById('setup-bar').hidden) return;
  markSetupDone();
}

/** Settings → Setup → Run setup again: settings close first, through the
    usual question about unsaved changes, so setup starts from what's saved. */
function runSetupAgain() {
  if (!settingsOpen) return;
  closeSettings();
  if (settingsOpen) { setupAfterDiscard = true; return; } // Discard Changes? is up
  openSetup(false);
}

function openSetup(fromBar) {
  if (settingsOpen || setupStep >= 0 || !setupAvailable()) return;
  setupFromBar = fromBar;
  setupReturnFocus = document.activeElement;
  showSetupStep(0);
  startSettingsIdle();
}

/** Open step i, closing the one before it. Focus goes to the title, so a
    screen reader hears the step's name and number first. */
function showSetupStep(i) {
  if (setupStep >= 0) {
    const prev = document.getElementById(SETUP_STEPS[setupStep]);
    prev._returnFocus = null;
    hideOverlay(prev);
  }
  setupStep = i;
  const el = document.getElementById(SETUP_STEPS[i]);
  setSetupStatus(el, '');
  [prepareStationsStep, prepareLookStep, prepareLockStep][i]();
  showOverlay(el);
  el._returnFocus = null; // setup keeps its own, for when it ends
  requestAnimationFrame(() => { if (el.classList.contains('visible')) el.querySelector('.setup-title').focus(); });
}

function setupNext() {
  if (setupStep < 0) return;
  if (![saveStationsStep, saveLookStep, saveLockStep][setupStep]()) return;
  leaveSetupStep(true);
  goToSetupStep(setupStep + 1);
}

function setupSkip() {
  if (setupStep < 0) return;
  leaveSetupStep(false);
  goToSetupStep(setupStep + 1);
}

function setupBack() {
  if (setupStep <= 0) return;
  leaveSetupStep(false);
  showSetupStep(setupStep - 1);
}

function goToSetupStep(i) {
  if (i >= SETUP_STEPS.length) finishSetup();
  else showSetupStep(i);
}

/** Whatever leaving the open step undoes: a station preview stops, and an
    unsaved look goes back to the saved one. */
function leaveSetupStep(saved) {
  if (setupStep === 0) { stopSbPreview(); setupShelf = null; }
  if (setupStep === 1 && !saved) restoreLook();
}

function finishSetup() {
  markSetupDone();
  endSetup(false);
}

/** Escape, or (quiet) the idle timeout: the open step is left unsaved and
    the steps saved before it stay. The bar stays until setup finishes. */
function closeSetup(quiet) {
  if (setupStep < 0) return;
  leaveSetupStep(false);
  endSetup(quiet);
}

/** Close the open step. Quiet moves no focus: the idle timeout may close
    setup on someone asleep with the radio on. */
function endSetup(quiet) {
  const el = document.getElementById(SETUP_STEPS[setupStep]);
  setupStep = -1;
  stopSettingsIdle();
  el._returnFocus = quiet ? null : setupReturnTarget();
  hideOverlay(el);
  setupReturnFocus = null;
  setupFromBar = false;
}

/** Back where setup was opened from, or the first station when that's
    gone (the bar, once setup finished). */
function setupReturnTarget() {
  const t = setupReturnFocus;
  if (t && t.isConnected && t !== document.body && !t.closest('[hidden]')) return t;
  return document.querySelector('#buttons .stream-btn');
}

/** The open step's error line; '' hides it. */
function setSetupStatus(el, msg) {
  const status = el.querySelector('.setup-status');
  status.hidden = !msg;
  status.textContent = msg;
}

/** Save cfg as Apply does. If storage refuses, `revert` puts the live
    config back and the step stays open and says so. */
function saveSetupStep(revert) {
  // A step saved from the bar is setup under way: the bar comes back next
  // launch even though settings are saved now.
  if (setupFromBar && readSetupFlag() === null) writeSetupFlag(SETUP_PENDING);
  if (saveSettings()) return true;
  revert();
  setSetupStatus(document.getElementById(SETUP_STEPS[setupStep]), storedConfigIsNewer ? NEWER_CONFIG_MESSAGE : SETUP_SAVE_FAILED_MESSAGE);
  return false;
}

/** For the screen reader: what an add or take-off did. */
function setupSay(msg) {
  document.getElementById('setup-stations-said').textContent = msg;
}


/* ── Step 1: Stations ────────────────────────────────────────────── */

function prepareStationsStep() {
  setupStations = JSON.parse(JSON.stringify(cfg.streams));
  setupShelf = null;
  setupSay('');
  showSetupShelves();
  renderSetupStations();
}

/** The stations on the radio, each with Take off, and the limits. */
function renderSetupStations() {
  const list = document.getElementById('setup-on-radio');
  const n = setupStations.length;
  list.replaceChildren();
  setupStations.forEach(function(s, i) {
    const li = document.createElement('li');
    const icon = document.createElement('span');
    icon.className = 'setup-station-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = s.emoji || '';
    const name = document.createElement('span');
    name.className = 'setup-station-name';
    name.textContent = s.label;
    const off = document.createElement('button');
    off.type = 'button';
    off.className = 'setup-take-off';
    off.textContent = 'Take off';
    off.setAttribute('aria-label', 'Take off ' + s.label);
    off.disabled = n <= 1;
    off.addEventListener('click', function() { takeOffSetupStation(i); });
    li.append(icon, name, off);
    list.appendChild(li);
  });
  document.getElementById('setup-station-count').textContent = n + ' of ' + MAX_STREAMS;
  const limit = document.getElementById('setup-station-limit');
  limit.textContent = n >= MAX_STREAMS ? SETUP_FULL_MESSAGE : n <= 1 ? SETUP_LAST_MESSAGE : '';
  limit.hidden = !limit.textContent;
  syncSetupRows();
}

const SETUP_FULL_MESSAGE = '8 of 8 stations, the most a radio holds. Take one off to add another.';
const SETUP_LAST_MESSAGE = 'A radio needs at least one station, so the last one stays.';

function takeOffSetupStation(i) {
  if (setupStations.length <= 1 || !setupStations[i]) return;
  const gone = setupStations.splice(i, 1)[0];
  renderSetupStations();
  const offs = document.querySelectorAll('#setup-on-radio .setup-take-off:not([disabled])');
  restoreFocus(offs[Math.min(i, offs.length - 1)] || document.getElementById('setup-on-radio-label'));
  setupSay('Took off ' + gone.label + '. ' + setupStations.length + ' of ' + MAX_STREAMS + ' stations.' +
    (setupStations.length <= 1 ? ' ' + SETUP_LAST_MESSAGE : ''));
}

function setupHas(url) {
  return setupStations.some(function(s) { return s.url === url; });
}

/** The starter shelves, as the station browser opens on. */
function showSetupShelves(focusShelf) {
  stopSbPreview();
  setupShelf = null;
  const box = document.getElementById('setup-shelves');
  box.replaceChildren();
  const grid = document.createElement('div');
  grid.className = 'sb-shelves';
  SHELVES.forEach(function(shelf) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sb-shelf';
    btn.dataset.shelf = shelf.id;
    const icon = document.createElement('span');
    icon.className = 'sb-shelf-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = shelf.icon;
    btn.append(icon, document.createTextNode(shelf.label));
    btn.addEventListener('click', function() { openSetupShelf(shelf.id); });
    grid.appendChild(btn);
  });
  box.appendChild(grid);
  if (focusShelf) restoreFocus(grid.querySelector('.sb-shelf[data-shelf="' + focusShelf + '"]'));
}

/** One shelf's stations, each with a preview and + Add (or Added). Built
    with DOM APIs, as the station browser's rows are. */
function openSetupShelf(id) {
  const shelf = SHELVES.find(function(sh) { return sh.id === id; });
  if (!shelf) return;
  stopSbPreview();
  setupShelf = shelf;
  const box = document.getElementById('setup-shelves');
  box.replaceChildren();
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'sb-back';
  back.innerHTML = '<span aria-hidden="true">&#8249; </span>All shelves';
  back.addEventListener('click', function() { showSetupShelves(shelf.id); });
  box.appendChild(back);
  shelf.stations.forEach(function(st) {
    const row = document.createElement('div');
    row.className = 'sb-result';
    row.dataset.url = st.url;
    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'sb-result-play';
    play.setAttribute('aria-label', 'Preview ' + st.name);
    play.title = 'Preview';
    play.innerHTML = '&#9654;';
    play.addEventListener('click', function() { toggleSbPreview(st.url, play); });
    const info = document.createElement('div');
    info.className = 'sb-result-info';
    info.setAttribute('aria-hidden', 'true');
    const name = document.createElement('div');
    name.className = 'sb-result-name';
    name.textContent = st.name;
    const meta = document.createElement('div');
    meta.className = 'sb-result-meta';
    meta.textContent = st.sub;
    info.append(name, meta);
    row.append(play, info, setupAddSlot(st, shelf));
    box.appendChild(row);
  });
  back.focus();
  setupSay(shelf.label + ': ' + shelf.stations.length + ' stations.');
}

/** + Add for a station not on the radio yet, Added for one that is. */
function setupAddSlot(st, shelf) {
  if (setupHas(st.url)) return addedMark(st.name);
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'sb-result-add';
  add.textContent = '+ Add';
  add.setAttribute('aria-label', 'Add ' + st.name);
  add.disabled = setupStations.length >= MAX_STREAMS;
  add.addEventListener('click', function() { addSetupStation(st, shelf); });
  return add;
}

/** Keep the open shelf's rows in step with the list: Added or + Add, and
    every + Add off at 8 stations. */
function syncSetupRows() {
  if (!setupShelf) return;
  const shelf = setupShelf;
  document.querySelectorAll('#setup-shelves .sb-result').forEach(function(row) {
    const st = shelf.stations.find(function(s) { return s.url === row.dataset.url; });
    if (!st) return;
    const slot = row.lastElementChild;
    const added = slot.classList.contains('sb-result-added');
    if (added !== setupHas(st.url)) slot.replaceWith(setupAddSlot(st, shelf));
    else if (!added) slot.disabled = setupStations.length >= MAX_STREAMS;
  });
}

function addSetupStation(st, shelf) {
  if (setupStations.length >= MAX_STREAMS || setupHas(st.url) || !isValidStreamUrl(st.url)) return;
  const taken = new Set(setupStations.map(function(s) { return s.id; }));
  let id = 's' + Date.now();
  if (taken.has(id)) id = uniqueStreamId(id, taken);
  const station = Object.assign({ id: id, url: st.url }, smartStation({ name: st.name, meta: st.sub, icon: shelf.icon }, setupStations));
  setupStations.push(station);
  renderSetupStations();
  const row = Array.prototype.find.call(document.querySelectorAll('#setup-shelves .sb-result'), function(r) { return r.dataset.url === st.url; });
  const mark = row && row.querySelector('.sb-result-added');
  if (mark) mark.focus();
  setupSay('Added ' + station.label + '. ' + setupStations.length + ' of ' + MAX_STREAMS + ' stations.' +
    (setupStations.length >= MAX_STREAMS ? ' ' + SETUP_FULL_MESSAGE : ''));
}

function saveStationsStep() {
  const before = cfg.streams;
  cfg.streams = JSON.parse(JSON.stringify(setupStations));
  if (!saveSetupStep(function() { cfg.streams = before; })) return false;
  // A station taken off while it played stops, as Remove in settings does.
  if (playing && !cfg.streams.some(function(s) { return s.id === playing; })) stopPlayback();
  renderButtons();
  return true;
}


/* ── Step 2: Look ────────────────────────────────────────────────── */

const SETUP_LOOK_WORDS = {
  'Standard': 'Light or dark to match the device, large text, a tone when a station starts.',
  'Low Vision': 'High Contrast, the largest text, and station names said aloud.',
  'Simplest': 'Extra-large text, no tones, no voice and no vibration.'
};

function prepareLookStep() {
  setupLookBefore = {};
  PRESET_FIELDS.forEach(function(f) { setupLookBefore[f] = cfg[f]; });
  const box = document.getElementById('setup-presets');
  box.replaceChildren();
  PRESETS.forEach(function(p) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'setup-preset';
    btn.dataset.preset = p.name;
    btn.setAttribute('role', 'radio');
    const name = document.createElement('span');
    name.className = 'setup-preset-name';
    name.textContent = p.label;
    const words = document.createElement('span');
    words.className = 'setup-preset-words';
    words.textContent = SETUP_LOOK_WORDS[p.name] || '';
    btn.append(name, words);
    btn.addEventListener('click', function() { pickSetupLook(p.name); });
    box.appendChild(btn);
  });
  syncSetupLook();
}

/** Mark the look the radio has now; a look of its own marks none. */
function syncSetupLook() {
  const now = matchingPresetName();
  document.querySelectorAll('#setup-presets .setup-preset').forEach(function(b) {
    b.setAttribute('aria-checked', b.dataset.preset === now ? 'true' : 'false');
  });
  document.getElementById('setup-look-own').hidden = now !== 'custom';
}

/** Shown on the radio at once, behind the step. Saved only by Next. */
function pickSetupLook(name) {
  if (setupStep !== 1) return;
  applyPreset(name);
  syncSetupLook();
}

function restoreLook() {
  if (!setupLookBefore) return;
  Object.assign(cfg, setupLookBefore);
  setupLookBefore = null;
  cfg.preset = matchingPresetName();
  applyTheme();
  snapTheme();
  updateMode();
  renderButtons();
  syncChips();
}

function saveLookStep() {
  // The picked look is already on the radio: on a refusal it stays as the
  // preview while the step is open, and leaving puts the saved one back.
  if (!saveSetupStep(function() {})) return false;
  setupLookBefore = null;
  return true;
}


/* ── Step 3: Lock ────────────────────────────────────────────────── */

function prepareLockStep() {
  setupHide = cfg.settingsButton;
  const field = document.getElementById('setup-pin');
  field.value = getPin();
  setSetupPinShown(false);
  document.getElementById('setup-pin-hint').textContent = getPin()
    ? 'This radio has a PIN. Change it, or clear the box for none.'
    : 'This radio has no PIN. Type 4 digits to set one, or leave it empty.';
  syncSetupHide();
}

function syncSetupHide() {
  document.getElementById('setup-hide-switch').setAttribute('aria-checked', setupHide === 'off' ? 'true' : 'false');
}

/** Hiding the button goes through the five-tap practice first, as in
    settings; showing it again is one tap. */
function toggleSetupHide(sw) {
  if (setupStep !== 2) return;
  if (setupHide === 'on') {
    openHidePractice(sw, function() { setupHide = 'off'; syncSetupHide(); });
    return;
  }
  setupHide = 'on';
  syncSetupHide();
}

function setSetupPinShown(shown) {
  document.getElementById('setup-pin').classList.toggle('pin-masked', !shown);
  const btn = document.getElementById('setup-pin-show');
  btn.textContent = shown ? 'Hide' : 'Show';
  btn.setAttribute('aria-pressed', shown ? 'true' : 'false');
}

function toggleSetupPinShown() {
  setSetupPinShown(document.getElementById('setup-pin').classList.contains('pin-masked'));
}

function saveLockStep() {
  const field = document.getElementById('setup-pin');
  const pin = field.value.replace(/\D/g, '');
  // The pad takes exactly 4 digits: a shorter PIN could never be entered.
  if (pin.length > 0 && pin.length < 4) {
    setSetupStatus(document.getElementById('setup-lock'), SETUP_PIN_SHORT);
    field.focus();
    return false;
  }
  // Config first, then the PIN, as Apply does: a failed save never leaves
  // a new PIN guarding old settings.
  const before = cfg.settingsButton;
  cfg.settingsButton = setupHide;
  if (!saveSetupStep(function() { cfg.settingsButton = before; })) return false;
  applyAccessOptions();
  // A button hidden just now takes the bar with it at once, even if the
  // PIN below fails to save and setup is then closed unfinished.
  showSetupBar(setupWanted());
  if (pin !== getPin() && !setPin(pin)) {
    setSetupStatus(document.getElementById('setup-lock'), SETUP_SAVE_FAILED_MESSAGE);
    return false;
  }
  return true;
}


offerSetup();

