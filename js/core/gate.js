// The owner lock. Only the owner's account can use the app; everyone else sees the lock
// screen with a countdown to the opening time. After the opening time, every signed-in
// account can use the app (signed-out visitors are asked to sign in).
//
// Honest limits: this is a public static website, so the lock only hides the app's
// screens. The files themselves are public on GitHub Pages. What really protects data
// is firestore.rules: progress (users/{uid}) is private to each account, and only the
// owner can change the opening time (config/gate).
//
// The opening time lives in Firestore at config/gate { opensAt: <ms since 1970> }.
// Everyone (also signed out) reads it through Firestore's REST API, so the Firebase SDK
// isn't needed for that. Only the owner writes it (Settings, through cloud.js).

import { FIREBASE_CONFIG } from './firebase-config.js';
import { account, cloudConfigured, onCloud } from './cloud.js';

// The owner's Firebase user ID (Firebase console: Authentication, Users, "User UID").
// Must match OWNER_UID in firestore.rules. While it's the placeholder the lock is off.
export const OWNER_UID = 'PASTE_OWNER_UID_HERE';

const CACHE_KEY = 'norsk-na.gate'; // { opensAt, checkedAt } last opening time seen
const POLL_MS = 60_000;

// On this computer only (localhost, *.localhost, 127.0.0.1) the lock is skipped, so the end-to-end
// tests can run signed out. It never applies on the real site. A test can switch the
// lock on with localStorage 'norsk-na.gate-test' = '1' (and pick an owner with
// 'norsk-na.gate-test-owner').
const LOCAL = /(^|\.)localhost$|^127\./.test(location.hostname);
const local = (k) => { try { return LOCAL ? localStorage.getItem(k) : null; } catch { return null; } };
const testing = () => local('norsk-na.gate-test') === '1';
const ownerUid = () => (testing() && local('norsk-na.gate-test-owner')) || OWNER_UID;

const read = () => { try { return JSON.parse(localStorage.getItem(CACHE_KEY)); } catch { return null; } };
const write = (v) => { try { localStorage.setItem(CACHE_KEY, JSON.stringify(v)); } catch { /* private mode */ } };

/** Next day at 12:00 local time. */
export function nextNoon(from = new Date()) {
  const d = new Date(from);
  d.setDate(d.getDate() + 1);
  d.setHours(12, 0, 0, 0);
  return d.getTime();
}

/** Is the lock active in this copy at all? */
export function gateEnabled() {
  if (LOCAL && !testing()) return false;
  return /^[A-Za-z0-9]{10,}$/.test(ownerUid()) && cloudConfigured();
}

/** Is the account on this device the owner's? (Known right away, also offline.) */
export function isOwner() {
  const a = account();
  return !!a && a.uid === ownerUid();
}

// What we know about the opening time.
const state = { opensAt: read()?.opensAt ?? null, checked: false, failed: false };
// Nothing known (first visit and offline, or nothing set yet): next day at 12:00.
let fallback = nextNoon();

/** The opening time to show: from Firestore, else the last one seen, else next day at 12:00. */
export function opensAt() {
  if (state.opensAt == null && Date.now() >= fallback) fallback = nextNoon(); // the fallback just rolls on
  return state.opensAt ?? fallback;
}
/** { checked: read from Firestore this visit, failed: couldn't reach it } */
export function gateStatus() { return { checked: state.checked, failed: state.failed, known: state.opensAt != null }; }

/** May this device use the app right now? */
export function gateOpen() {
  if (!gateEnabled()) return true;
  if (isOwner()) return true; // also offline: this device was last signed in as the owner
  // Only a time the owner actually set opens the app; the fallback never does.
  return !!account() && state.opensAt != null && Date.now() >= state.opensAt;
}

// ---------- Changes ----------
const listeners = new Set();
/** fn() runs whenever the answer to gateOpen() or the opening time may have changed. */
export function onGate(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = () => { for (const fn of listeners) { try { fn(); } catch (e) { console.error(e); } } };

/** The owner just saved a new time: use it right away. */
export function setLocalOpensAt(ms) {
  state.opensAt = ms; state.checked = true; state.failed = false;
  write({ opensAt: ms, checkedAt: Date.now() });
  emit();
}

function parseValue(f) {
  if (!f) return null;
  if (f.integerValue != null) return Number(f.integerValue);
  if (f.doubleValue != null) return Math.round(f.doubleValue);
  if (f.timestampValue) return Date.parse(f.timestampValue);
  return null;
}

/** Read the opening time from Firestore (REST, works signed out). */
export async function checkGate() {
  if (!gateEnabled() || !navigator.onLine) { if (!navigator.onLine) { state.failed = true; emit(); } return; }
  const { projectId, apiKey } = FIREBASE_CONFIG;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/config/gate?key=${encodeURIComponent(apiKey)}`;
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (res.status === 404) {
      // Nothing set yet: next day at 12:00.
      state.opensAt = null; fallback = nextNoon();
    } else if (res.ok) {
      const ms = parseValue((await res.json())?.fields?.opensAt);
      if (Number.isFinite(ms)) { state.opensAt = ms; write({ opensAt: ms, checkedAt: Date.now() }); }
    } else throw new Error(`HTTP ${res.status}`);
    state.checked = true; state.failed = false;
  } catch (e) {
    console.warn('gate', e);
    state.failed = true;
  }
  emit();
}

let started = false;
/** Start checking (once now, then every minute while the app is visible and locked or open to others). */
export function initGate() {
  if (started) return;
  started = true;
  if (!gateEnabled()) return;
  onCloud((evt) => { if (evt === 'account') emit(); });
  checkGate();
  const again = () => { if (document.visibilityState === 'visible' && !isOwner()) checkGate(); };
  setInterval(again, POLL_MS);
  document.addEventListener('visibilitychange', again);
  addEventListener('online', again);
}
