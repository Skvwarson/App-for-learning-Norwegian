// Accounts (Firebase Authentication, email + password) and syncing (Cloud Firestore).
//
// The app never waits for any of this: it always runs from the progress saved on the
// device. Firebase is loaded from its CDN only once someone signs in (or has signed in
// on this device before), so offline and signed-out use stays exactly as it was.
//
// Firestore layout (see firestore.rules):
//   users/{uid}  { data: "<saved progress as JSON>", updatedAt, app }   only you can read/write
//   race/{uid}   your race card (name, XP per day, streak, words…)       everyone signed in can read, only you write

import { FIREBASE_CONFIG } from './firebase-config.js';
import { getState, replaceState, subscribe } from './store.js';
import { mergeStates, sameProgress, forUpload } from './sync.js';
import { publicSnapshot } from './social.js';
import { APP_VERSION } from './version.js';

export const SDK_VERSION = '13.4.0';
const SDK = `https://www.gstatic.com/firebasejs/${SDK_VERSION}/`;
const ACCOUNT_KEY = 'norsk-na.account'; // { uid, email } of the account signed in on this device
const OWNER_KEY = 'norsk-na.owner';     // uid whose progress this device's copy belongs to
const FRIENDS_KEY = 'norsk-na.friends'; // last friends' race cards seen, for offline use
const PUSH_DELAY = 4000;
const PUSH_MAX_WAIT = 30000;

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};

export const cloudConfigured = () => !!FIREBASE_CONFIG?.apiKey && !!FIREBASE_CONFIG?.projectId;

// ---------- Status for the screens ----------
const status = { phase: 'idle', lastSync: 0, error: '' }; // phase: idle | loading | syncing | synced | offline | error
const listeners = new Set();
/** Called with (event) on any change: 'status', 'account', 'remote' (progress arrived), 'friends'. */
export function onCloud(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(evt) { for (const fn of listeners) { try { fn(evt); } catch (e) { console.error(e); } } }
function setStatus(phase, error = '') {
  status.phase = phase; status.error = error;
  if (phase === 'synced') status.lastSync = Date.now();
  emit('status');
}
export const syncStatus = () => ({ ...status });

/** The account on this device ({ uid, email }), or null. Known right away, even offline. */
export function account() { return store.get(ACCOUNT_KEY); }

// ---------- Loading Firebase ----------
let fb = null;
let loading = null;
function sdk() {
  if (fb) return Promise.resolve(fb);
  if (!cloudConfigured()) return Promise.reject(new Error('Accounts are not set up in this copy of the app yet.'));
  loading ??= (async () => {
    const [{ initializeApp }, A, F] = await Promise.all([
      import(`${SDK}firebase-app.js`), import(`${SDK}firebase-auth.js`), import(`${SDK}firebase-firestore.js`)]);
    const app = initializeApp(FIREBASE_CONFIG);
    // No pop-up/redirect helper: email + password needs none, and it saves loading an iframe.
    const auth = A.initializeAuth(app, { persistence: [A.indexedDBLocalPersistence, A.browserLocalPersistence] });
    const db = F.initializeFirestore(app, { localCache: F.memoryLocalCache() });
    fb = { app, auth, db, A, F };
    A.onAuthStateChanged(auth, onUser);
    return fb;
  })().catch((e) => { loading = null; throw e; });
  return loading;
}

/** Start syncing in the background if this device has an account. Never blocks the app. */
export function initCloud() {
  if (!cloudConfigured()) return;
  if (account()) { setStatus('loading'); sdk().catch(() => setStatus('offline')); }
  // Back online, or back in the app: catch up (or finish the first sync if it couldn't run).
  const wake = () => {
    if (!account() || !navigator.onLine) return;
    sdk().then(() => {
      if (uid && !ready && !syncingFirst) first = runFirst();
      else schedulePush(0);
    }).catch(() => {});
  };
  addEventListener('online', wake);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
}

// ---------- Signing in and out ----------
const MESSAGES = {
  'auth/invalid-email': 'That email address doesn’t look right.',
  'auth/missing-email': 'Type your email address first.',
  'auth/missing-password': 'Type your password.',
  'auth/invalid-credential': 'Wrong email or password.',
  'auth/wrong-password': 'Wrong email or password.',
  'auth/user-not-found': 'There’s no account with that email yet.',
  'auth/email-already-in-use': 'There’s already an account with that email. Sign in instead.',
  'auth/weak-password': 'Choose a password with at least 6 characters.',
  'auth/password-does-not-meet-requirements': 'Choose a longer password (at least 6 characters).',
  'auth/too-many-requests': 'Too many tries. Wait a few minutes and try again.',
  'auth/network-request-failed': 'No connection. Check your internet and try again.',
  'auth/user-disabled': 'This account has been switched off.',
  'auth/operation-not-allowed': 'Email sign-in isn’t switched on in Firebase yet.',
};
export function friendlyError(e) {
  if (MESSAGES[e?.code]) return MESSAGES[e.code];
  if (!navigator.onLine || /Failed to fetch|import|dynamically imported/i.test(e?.message || '')) return 'No connection. Check your internet and try again.';
  return e?.message || 'Something went wrong.';
}

export async function signUp(email, password) {
  const { auth, A } = await sdk();
  const cred = await A.createUserWithEmailAndPassword(auth, email.trim(), password);
  await signedIn(cred.user);
  return cred.user;
}

export async function signIn(email, password) {
  const { auth, A } = await sdk();
  const cred = await A.signInWithEmailAndPassword(auth, email.trim(), password);
  await signedIn(cred.user);
  return cred.user;
}

export async function resetPassword(email) {
  const { auth, A } = await sdk();
  await A.sendPasswordResetEmail(auth, email.trim());
}

/** Sign out. Progress stays on this device (and in the account). */
export async function signOut() {
  stopSync();
  store.set(ACCOUNT_KEY, null);
  store.set(FRIENDS_KEY, null);
  setStatus('idle');
  emit('account'); emit('friends');
  if (fb) await fb.A.signOut(fb.auth).catch(() => {});
}

// ---------- Syncing ----------
let uid = null;
let unsubs = [];
let first = null;        // resolves after the first full sync
let pushTimer = 0, pushFirstAt = 0, pushing = null, dirty = false;
let ready = false;       // first sync done: local changes may be uploaded
let resetting = false;   // "Reset everything" is emptying the account: ignore incoming copies

function onUser(user) {
  if (user) { signedIn(user); return; }
  // Signed out elsewhere (or the sign-in expired): stop, keep the progress on the device.
  if (uid || account()) { stopSync(); store.set(ACCOUNT_KEY, null); store.set(FRIENDS_KEY, null); setStatus('idle'); emit('account'); emit('friends'); }
}

function signedIn(user) {
  if (uid === user.uid && first) return first;
  stopSync();
  uid = user.uid;
  store.set(ACCOUNT_KEY, { uid, email: user.email });
  emit('account');
  first = runFirst();
  return first;
}

let syncingFirst = false;
function runFirst() {
  syncingFirst = true;
  return firstSync()
    .catch((e) => { setStatus(navigator.onLine ? 'error' : 'offline', friendlyError(e)); })
    .finally(() => { syncingFirst = false; });
}

function stopSync() {
  for (const u of unsubs) { try { u(); } catch { /* */ } }
  unsubs = [];
  clearTimeout(pushTimer); pushTimer = 0; pushFirstAt = 0;
  uid = null; first = null; ready = false;
}

const parse = (snap) => {
  if (!snap.exists()) return null;
  try { return JSON.parse(snap.data().data); } catch { return null; }
};

async function firstSync() {
  const { db, F } = fb;
  const me = uid;
  setStatus('syncing');
  const ref = F.doc(db, 'users', me);
  const remote = parse(await F.getDocFromServer(ref));
  if (me !== uid) return;
  const owner = store.get(OWNER_KEY);
  let changed = false;
  // This device's progress belongs to another account (signed out, then a different sign-in):
  // don't mix the two people's progress; take the account's own.
  if (remote && owner && owner !== me) {
    const local = getState();
    const next = { ...remote, settings: { ...remote.settings } };
    for (const k of ['voiceURI', 'volume', 'sfxVolume']) if (local.settings && k in local.settings) next.settings[k] = local.settings[k];
    replaceState(next);
    changed = true;
  } else if (remote) {
    const merged = mergeStates(getState(), remote);
    if (!sameProgress(merged, getState())) { replaceState(merged); changed = true; }
  }
  store.set(OWNER_KEY, me);
  ready = true;
  if (changed) emit('remote');
  await push();

  // Live: progress from your other devices, and your friends' race cards.
  unsubs.push(F.onSnapshot(ref, (snap) => {
    if (snap.metadata.hasPendingWrites || snap.metadata.fromCache || me !== uid || resetting) return;
    const r = parse(snap);
    if (!r) return;
    const merged = mergeStates(getState(), r);
    if (!sameProgress(merged, getState())) { replaceState(merged); emit('remote'); }
    setStatus('synced');
  }, (e) => setStatus('error', friendlyError(e))));
  unsubs.push(F.onSnapshot(F.collection(db, 'race'), (qs) => {
    if (me !== uid) return;
    const friends = [];
    qs.forEach((d) => { if (d.id !== me) friends.push({ ...d.data(), uid: d.id }); });
    store.set(FRIENDS_KEY, friends);
    emit('friends');
  }, (e) => console.warn('race', e)));
  unsubs.push(subscribe((s, info) => { if (!info?.remote && !info?.reset) schedulePush(); }));
  const flush = () => { if (document.visibilityState === 'hidden' && pushTimer) schedulePush(0); };
  document.addEventListener('visibilitychange', flush);
  unsubs.push(() => document.removeEventListener('visibilitychange', flush));
}

function schedulePush(delay = PUSH_DELAY) {
  if (!ready) return;
  const now = Date.now();
  pushFirstAt ||= now;
  clearTimeout(pushTimer);
  const wait = Math.max(0, Math.min(delay, pushFirstAt + PUSH_MAX_WAIT - now));
  pushTimer = setTimeout(() => { pushTimer = 0; pushFirstAt = 0; push().catch(() => {}); }, wait);
}

/**
 * Upload this device's progress, merged with the account's (in one transaction, so nothing is lost).
 * With overwrite, the account gets exactly this device's copy (after "Reset everything").
 */
export async function push({ overwrite = false } = {}) {
  if (!ready || !fb) return;
  if (pushing) { if (!overwrite) { dirty = true; return pushing; } await pushing; }
  const { db, F } = fb;
  const me = uid;
  setStatus('syncing');
  pushing = (async () => {
    try {
      const ref = F.doc(db, 'users', me);
      const merged = await F.runTransaction(db, async (tx) => {
        const remote = overwrite ? null : parse(await tx.get(ref));
        const next = remote ? mergeStates(getState(), remote) : getState();
        const json = forUpload(next);
        if (!remote || !sameProgress(JSON.parse(json), remote)) tx.set(ref, { data: json, updatedAt: F.serverTimestamp(), app: APP_VERSION });
        return next;
      });
      if (me !== uid) return;
      const now = mergeStates(getState(), merged);
      if (!sameProgress(now, getState())) { replaceState(now); emit('remote'); }
      await F.setDoc(F.doc(db, 'race', me), { ...publicSnapshot(), updatedAt: Date.now() });
      setStatus('synced');
    } catch (e) {
      setStatus(navigator.onLine ? 'error' : 'offline', friendlyError(e));
      if (overwrite) throw e;
    } finally {
      pushing = null;
      if (dirty) { dirty = false; schedulePush(); }
    }
  })();
  return pushing;
}

/** Sync right now (the "Sync now" button). */
export async function syncNow() {
  await sdk();
  if (first) await first;
  await push();
}

/** After "Reset everything": make the account empty too, so the old progress doesn't come back. */
export async function resetCloud() {
  if (!account()) return;
  await sdk();
  if (first) await first;
  if (!ready) throw new Error('Not connected.');
  clearTimeout(pushTimer); pushTimer = 0;
  resetting = true;
  try { await push({ overwrite: true }); } finally { resetting = false; }
}

/** Friends' race cards as last seen (works offline). */
export function cachedFriends() {
  return account() ? (store.get(FRIENDS_KEY) || []) : [];
}

/** The owner changes the opening time (config/gate). firestore.rules only lets the owner write it. */
export async function saveGateTime(opensAt) {
  const { db, F } = await sdk();
  if (first) await first;
  if (!uid) throw new Error('Sign in first.');
  await F.setDoc(F.doc(db, 'config', 'gate'), { opensAt: Math.round(opensAt), updatedAt: F.serverTimestamp() });
}
