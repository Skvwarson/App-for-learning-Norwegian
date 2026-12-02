// Persistence: all learning progress lives in localStorage.

const KEY = 'norsk-na.v1';

export const DEFAULT_SETTINGS = Object.freeze({
  newPerDay: 15,          // new words/phrases per day, cognitive-load guard
  maxReviews: 200,        // cap per session so a backlog never becomes a wall
  retention: 0.9,         // desired retention for FSRS
  reviewMode: 'adaptive', // adaptive | production | recognition
  ttsRate: 0.9,
  tapSound: 'rec',        // sound for pressing things: rec (recorded, if any) | thock | drop | marimba | click | off
  navSound: 'rec',        // sound for changing page: rec (recorded, if any) | notes | swipe | dial | off
  volume: 1,              // 0-1: recordings, the device voice and sound effects
  sfxVolume: 0.7,         // 0-1: sound effects only (on top of volume)
  voiceURI: '',
  autoplay: true,
  dailyGoalXp: 100,       // daily XP goal (≈10 min); small goals make the habit easy
  theme: 'auto',
  name: '',
  photo: '',              // profile photo: a small square JPEG data URL (or empty)
  sound: true,
  haptics: true,
  autoAdvance: true,      // flow: correct typed answers move on by themselves
  shadowing: true,
  level: 'A1',
});

function freshState() {
  return {
    version: 1,
    createdAt: Date.now(),
    updatedAt: 0,    // last change on any device (for syncing with an account)
    settingsAt: 0,   // last settings change
    deleted: {},     // cardId -> when it was deleted (so syncing doesn't bring it back)
    cards: {},       // id -> card
    known: {},       // lemma -> true ("I already know this", counts for coverage)
    lessons: {},     // unitId -> { step, done, completedAt }
    stories: {},     // storyId -> { read: n, last }
    roleplays: {},   // unitId -> { best, last }
    stats: { days: {} },
    log: [],         // review log [cardId, ts, rating, verdict, ms]
    settings: { ...DEFAULT_SETTINGS },
    game: null,      // XP, achievements, missions … (see gamify.js)
  };
}

let state = null;
let saveTimer = null;
const listeners = new Set();

function safeGet() {
  try { return localStorage.getItem(KEY); } catch { return null; }
}
function safeSet(v) {
  try { localStorage.setItem(KEY, v); return true; } catch (e) { console.warn('save failed', e); return false; }
}

export function load() {
  const raw = safeGet();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      state = { ...freshState(), ...parsed, settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) } };
    } catch {
      state = freshState();
    }
  } else {
    state = freshState();
  }
  return state;
}

export function getState() {
  return state ?? load();
}

export function save(immediate = false) {
  clearTimeout(saveTimer);
  const doSave = () => {
    if (state.log.length > 6000) state.log = state.log.slice(-5000);
    safeSet(JSON.stringify(state));
  };
  if (immediate) return doSave();
  // Save when the browser is idle, so writing progress never interrupts an animation.
  saveTimer = setTimeout(() => (typeof requestIdleCallback === 'function' ? requestIdleCallback(doSave, { timeout: 1500 }) : doSave()), 400);
}

export function update(fn) {
  const s = getState();
  const before = JSON.stringify(s.settings);
  fn(s);
  s.updatedAt = Date.now();
  if (JSON.stringify(s.settings) !== before) s.settingsAt = s.updatedAt;
  save();
  notify(s);
}

function notify(s, info) {
  for (const l of listeners) { try { l(s, info); } catch (e) { console.error(e); } }
}

/** Swap in a whole new state (progress merged from your account). Listeners get { remote: true }. */
export function replaceState(next) {
  state = { ...freshState(), ...next, settings: { ...DEFAULT_SETTINGS, ...(next.settings || {}) } };
  save(true);
  notify(state, { remote: true });
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const settings = () => getState().settings;

/** Local date key; a "day" rolls over at 04:00 so late-night study counts for the same day. */
export function dayKey(ts = Date.now()) {
  const d = new Date(ts - 4 * 3600_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Epoch ms of the next 04:00 rollover. */
export function nextDayStart(ts = Date.now()) {
  const d = new Date(ts);
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 4, 0, 0, 0);
  if (r.getTime() <= ts) r.setDate(r.getDate() + 1);
  return r.getTime();
}

export function todayStats(ts = Date.now()) {
  const s = getState();
  const k = dayKey(ts);
  s.stats.days[k] ??= { reviews: 0, correct: 0, newCards: 0, ms: 0, lessons: 0 };
  return s.stats.days[k];
}

export function bump(field, n = 1, ts = Date.now()) {
  todayStats(ts)[field] = (todayStats(ts)[field] || 0) + n;
  save();
}

export function streak(ts = Date.now()) {
  const days = getState().stats.days;
  const goal = 1; // any real study counts towards the streak
  let n = 0;
  let t = ts;
  // Today counts only if done; otherwise start from yesterday
  const active = (k) => (days[k]?.reviews || 0) + (days[k]?.lessons || 0) >= goal;
  if (!active(dayKey(t))) t -= 86400_000;
  while (active(dayKey(t))) { n++; t -= 86400_000; }
  return n;
}

export function exportData() {
  return JSON.stringify({ app: 'norsk-na', exportedAt: new Date().toISOString(), state: getState() }, null, 1);
}

export function importData(json) {
  const parsed = JSON.parse(json);
  const incoming = parsed.state ?? parsed;
  if (!incoming || typeof incoming.cards !== 'object') throw new Error('This file does not look like a Norsk Nå backup.');
  state = { ...freshState(), ...incoming, settings: { ...DEFAULT_SETTINGS, ...(incoming.settings || {}) } };
  state.updatedAt = state.settingsAt = Date.now();
  save(true);
  notify(state);
}

export function resetAll() {
  state = freshState();
  state.updatedAt = state.settingsAt = Date.now();
  save(true);
  notify(state, { reset: true });
}

// Never lose the last answer when the app is closed.
if (typeof addEventListener === 'function') addEventListener('pagehide', () => { if (state) save(true); });
