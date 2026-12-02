// Merging two copies of the saved progress (this device and the account in the cloud).
// Pure functions, no browser or Firebase needed, so they are easy to test.
// Rule of thumb: never lose progress. Per card the most recently reviewed copy wins,
// days, words, lessons and achievements are combined, counters take the larger value.

import { STEPS } from './course.js';

// Settings that belong to one device (its voices and speakers), not to the account.
export const DEVICE_SETTINGS = ['voiceURI', 'volume', 'sfxVolume'];

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const max = (a, b) => Math.max(Number(a) || 0, Number(b) || 0);

function pickCard(a, b) {
  const la = a.srs?.last || 0, lb = b.srs?.last || 0;
  let win = a, lose = b;
  if (lb > la || (lb === la && (b.srs?.reps || 0) > (a.srs?.reps || 0))) { win = b; lose = a; }
  const out = { ...win };
  // A card's example and "seen" time are only ever filled in, never cleared.
  if (!out.ex && lose.ex) out.ex = lose.ex;
  if (lose.seen && (!out.seen || (win.srs?.reps || 0) === 0)) out.seen = max(out.seen, lose.seen);
  return out;
}

function mergeCards(a = {}, b = {}, deleted = {}) {
  const out = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const c = a[id] && b[id] ? pickCard(a[id], b[id]) : (a[id] ?? b[id]);
    // A card deleted on one device stays deleted, unless it was studied again afterwards.
    if (deleted[id] && Math.max(c.created || 0, c.srs?.last || 0, c.seen || 0) <= deleted[id]) continue;
    out[id] = c;
  }
  return out;
}

function mergeLesson(a, b) {
  if (!a || !b) return { ...(a ?? b) };
  const step = (x) => (x.done ? STEPS.length : Math.max(0, STEPS.indexOf(x.step)));
  const win = step(b) > step(a) ? b : a;
  const out = { ...a, ...b, ...win };
  out.done = !!(a.done || b.done);
  if (out.done) out.step = 'done';
  const ca = [a.completedAt, b.completedAt].filter(Boolean);
  if (ca.length) out.completedAt = Math.min(...ca); else delete out.completedAt;
  out.wordsDone = max(a.wordsDone, b.wordsDone);
  return out;
}

function mergeBy(a = {}, b = {}, fn) {
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) out[k] = a[k] != null && b[k] != null ? fn(a[k], b[k], k) : (a[k] ?? b[k]);
  return out;
}

const mergeMax = (a, b) => mergeBy(a, b, (x, y) => max(x, y));

function mergeDays(a = {}, b = {}) {
  return mergeBy(a, b, (x, y) => {
    const out = { ...x };
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) out[k] = max(x[k], y[k]);
    return out;
  });
}

function mergeLog(a = [], b = []) {
  const seen = new Set();
  const out = [];
  for (const e of [...a, ...b]) {
    const key = `${e[0]}|${e[1]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  out.sort((x, y) => x[1] - y[1]);
  return out.length > 6000 ? out.slice(-5000) : out;
}

function mergeGame(a, b, newer) {
  if (!a || !b) return a || b ? JSON.parse(JSON.stringify(a ?? b)) : null;
  const n = newer === 'b' ? b : a, o = newer === 'b' ? a : b;
  const out = { ...o, ...n };
  // XP per day: the larger of the two. Total XP: the copy with more, plus any day where the other had more.
  out.xpDays = mergeMax(a.xpDays, b.xpDays);
  const base = (a.xp || 0) >= (b.xp || 0) ? a : b;
  let xp = base.xp || 0;
  for (const [k, v] of Object.entries(out.xpDays)) xp += Math.max(0, v - (base.xpDays?.[k] || 0));
  out.xp = xp;
  out.frozen = { ...(a.frozen || {}), ...(b.frozen || {}) };
  out.achievements = mergeBy(a.achievements, b.achievements, (x, y) => Math.min(x || y, y || x));
  out.missions = { ...(o.missions || {}), ...(n.missions || {}) };
  out.bestCombo = max(a.bestCombo, b.bestCombo);
  out.mined = max(a.mined, b.mined);
  out.chats = max(a.chats, b.chats);
  out.onboarded = !!(a.onboarded || b.onboarded);
  out.toured = !!(a.toured || b.toured);
  out.plan = n.plan ?? o.plan ?? null;
  for (const k of ['streakShownDay', 'dayDone']) out[k] = [a[k] || '', b[k] || ''].sort().pop();
  return out;
}

/**
 * Merge two saved states. `a` is this device (its device-only settings are kept),
 * `b` the other copy. Returns a new state; neither input is changed.
 */
export function mergeStates(a, b) {
  if (!isObj(b)) return a;
  if (!isObj(a)) return b;
  // On a tie the other copy wins, so two devices settle on the same values.
  const newer = (b.updatedAt || 0) >= (a.updatedAt || 0) ? 'b' : 'a';
  const deleted = mergeMax(a.deleted, b.deleted);
  const sNewer = (b.settingsAt || 0) >= (a.settingsAt || 0) ? b : a;
  const settings = { ...(a.settings || {}), ...(sNewer.settings || {}) };
  for (const k of DEVICE_SETTINGS) if (a.settings && k in a.settings) settings[k] = a.settings[k];
  return {
    ...b, ...a,
    version: Math.max(a.version || 1, b.version || 1),
    createdAt: Math.min(a.createdAt || Infinity, b.createdAt || Infinity, Date.now()),
    updatedAt: max(a.updatedAt, b.updatedAt),
    settingsAt: max(a.settingsAt, b.settingsAt),
    deleted,
    cards: mergeCards(a.cards, b.cards, deleted),
    known: { ...(a.known || {}), ...(b.known || {}) },
    lessons: mergeBy(a.lessons, b.lessons, mergeLesson),
    stories: mergeBy(a.stories, b.stories, (x, y) => ({ ...x, ...y, read: max(x.read, y.read), last: max(x.last, y.last) })),
    roleplays: mergeBy(a.roleplays, b.roleplays, (x, y) => {
      const out = { ...((x.last || 0) >= (y.last || 0) ? x : y) }; // the latest try (and its retry list)
      if (x.best != null || y.best != null) out.best = max(x.best, y.best);
      return out;
    }),
    stats: { ...(b.stats || {}), ...(a.stats || {}), days: mergeDays(a.stats?.days, b.stats?.days) },
    log: mergeLog(a.log, b.log),
    settings,
    game: mergeGame(a.game, b.game, newer),
  };
}

/** JSON with object keys sorted, so equal content always gives the same text. */
export function canonical(x) {
  if (Array.isArray(x)) return `[${x.map(canonical).join(',')}]`;
  if (isObj(x)) return `{${Object.keys(x).sort().filter((k) => x[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(x[k])}`).join(',')}}`;
  return JSON.stringify(x) ?? 'null';
}

/** The same progress, ignoring when it was saved. Used to skip needless saves and uploads. */
export function sameProgress(a, b) {
  if (!a || !b) return a === b;
  return canonical({ ...a, updatedAt: 0 }) === canonical({ ...b, updatedAt: 0 });
}

/** A copy small enough for one cloud document (Firestore allows 1 MB): the oldest review log goes first. */
export function forUpload(state, limit = 800_000) {
  let s = { ...state, log: (state.log || []).slice(-3000) };
  let json = JSON.stringify(s);
  while (json.length > limit && s.log.length) {
    s = { ...s, log: s.log.slice(Math.ceil(s.log.length / 2)) };
    json = JSON.stringify(s);
  }
  return json;
}
