// Accounts end to end, against a small fake of Firebase (no real project or network needed):
// sign up on one device, sign in on a second, progress syncs both ways, a friend shows up
// in the race, password reset and sign out. Also checks that signed-out use never loads Firebase.
// Usage: start a static server on :8123, then  node tests/e2e-accounts.cjs [screenshot-dir]
const { chromium } = require('playwright');
const assert = require('assert');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8123/';
const SHOTS = process.argv[2] || '';
const SDK = 'https://www.gstatic.com/firebasejs/13.4.0/';
const log = (...a) => console.log('✓', ...a);

// ---------- The fake backend (lives here, shared by every browser context) ----------
const accounts = new Map(); // email -> { uid, password }
const docs = new Map();     // 'col/id' -> { data, v }
let resets = [];
let sdkLoads = 0;
let v = 0;
function backend(op, a) {
  const err = (code) => ({ error: code });
  switch (op) {
    case 'signup':
      if (!/^\S+@\S+\.\S+$/.test(a.email)) return err('auth/invalid-email');
      if (accounts.has(a.email)) return err('auth/email-already-in-use');
      if (a.password.length < 6) return err('auth/weak-password');
      accounts.set(a.email, { uid: `uid-${accounts.size + 1}`, password: a.password });
      return { uid: accounts.get(a.email).uid, email: a.email };
    case 'signin': {
      const u = accounts.get(a.email);
      if (!u || u.password !== a.password) return err('auth/invalid-credential');
      return { uid: u.uid, email: a.email };
    }
    case 'reset': resets.push(a.email); return {};
    case 'get': { const d = docs.get(a.path); return d ? { data: d.data, v: d.v } : { data: null, v: 0 }; }
    case 'set': {
      const [col, id] = a.path.split('/');
      // The same checks as firestore.rules: only your own documents.
      if (a.uid !== id || !['users', 'race'].includes(col)) return err('permission-denied');
      docs.set(a.path, { data: a.data, v: ++v });
      return {};
    }
    case 'list': {
      if (!a.uid) return err('permission-denied');
      return { docs: [...docs].filter(([p]) => p.startsWith(`${a.col}/`)).map(([p, d]) => ({ id: p.split('/')[1], data: d.data, v: d.v })) };
    }
    default: return err('unknown');
  }
}

const FAKE = {
  'firebase-app.js': 'export function initializeApp(config) { return { config }; }',
  'firebase-auth.js': `
    const call = async (op, a) => { const r = await window.__fb(op, a); if (r && r.error) { const e = new Error(r.error); e.code = r.error; throw e; } return r; };
    export const indexedDBLocalPersistence = {}, browserLocalPersistence = {};
    export function initializeAuth(app) {
      let user = null; try { user = JSON.parse(localStorage.getItem('__fakeAuth')); } catch {}
      window.__fakeUid = user?.uid;
      return { app, user, cbs: new Set() };
    }
    const setUser = (auth, u) => { auth.user = u; window.__fakeUid = u?.uid; localStorage.setItem('__fakeAuth', JSON.stringify(u)); for (const cb of auth.cbs) cb(u); };
    export function onAuthStateChanged(auth, cb) { auth.cbs.add(cb); setTimeout(() => cb(auth.user), 20); return () => auth.cbs.delete(cb); }
    export async function createUserWithEmailAndPassword(auth, email, password) { const u = await call('signup', { email, password }); setUser(auth, u); return { user: u }; }
    export async function signInWithEmailAndPassword(auth, email, password) { const u = await call('signin', { email, password }); setUser(auth, u); return { user: u }; }
    export async function sendPasswordResetEmail(auth, email) { await call('reset', { email }); }
    export async function signOut(auth) { setUser(auth, null); }
  `,
  'firebase-firestore.js': `
    const call = async (op, a) => { const r = await window.__fb(op, { ...a, uid: window.__fakeUid }); if (r && r.error) { const e = new Error(r.error); e.code = r.error; throw e; } return r; };
    const snap = (id, data) => ({ id, exists: () => data != null, data: () => data, metadata: { hasPendingWrites: false, fromCache: false } });
    export const memoryLocalCache = () => ({});
    export const initializeFirestore = () => ({});
    export const serverTimestamp = () => Date.now();
    export const doc = (db, col, id) => ({ path: col + '/' + id, id });
    export const collection = (db, col) => ({ col });
    export async function getDocFromServer(ref) { const r = await call('get', { path: ref.path }); return snap(ref.id, r.data); }
    export async function setDoc(ref, data) { await call('set', { path: ref.path, data }); }
    export async function runTransaction(db, fn) {
      const writes = [];
      const out = await fn({ get: (ref) => getDocFromServer(ref), set: (ref, data) => writes.push([ref, data]) });
      for (const [ref, data] of writes) await setDoc(ref, data);
      return out;
    }
    export function onSnapshot(target, cb, onErr) {
      let last = -1, stop = false;
      const tick = async () => {
        if (stop) return;
        try {
          if (target.path) {
            const r = await call('get', { path: target.path });
            if (r.v !== last) { last = r.v; cb(snap(target.id, r.data)); }
          } else {
            const r = await call('list', { col: target.col });
            const sig = r.docs.map((d) => d.id + d.v).join();
            if (sig !== last) { last = sig; cb({ forEach: (f) => r.docs.forEach((d) => f(snap(d.id, d.data))) }); }
          }
        } catch (e) { onErr?.(e); }
        setTimeout(tick, 300);
      };
      tick();
      return () => { stop = true; };
    }
  `,
};

async function device(browser, seed) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.exposeFunction('__fb', backend);
  await ctx.route('**/js/core/firebase-config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "export const FIREBASE_CONFIG = { apiKey: 'test-key', projectId: 'test-project', authDomain: 'test-project.firebaseapp.com' };" }));
  await ctx.route(`${SDK}**`, (r) => {
    sdkLoads++;
    const file = r.request().url().slice(SDK.length);
    r.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: FAKE[file] ?? 'export {}' });
  });
  if (seed) await ctx.addInitScript((s) => { if (!localStorage.getItem('norsk-na.v1')) localStorage.setItem('norsk-na.v1', JSON.stringify(s)); }, seed);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  return page;
}

const today = () => {
  const d = new Date(Date.now() - 4 * 3600_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const seeded = (name, xp) => ({
  settings: { name }, settingsAt: 1, updatedAt: 1,
  stats: { days: { [today()]: { reviews: 3, correct: 3, lessons: 0, newCards: 0, ms: 0 } } },
  game: { onboarded: true, toured: true, xp, xpDays: { [today()]: xp } },
});
const savedXp = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('norsk-na.v1')).game.xp);
const shot = (page, n) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${n}.png` }) : null);

async function signUpOrIn(page, mode, email, password) {
  if (mode === 'signup') await page.click('.acct-form .segmented button[data-mode="signup"]');
  await page.fill('#acct-email', email);
  await page.fill('#acct-pass', password);
  await page.click('.acct-form button[type="submit"]');
}

(async () => {
  const browser = await chromium.launch();

  // Signed out, never signed in: Firebase is never downloaded.
  const plain = await device(browser, seeded('Solo', 10));
  await plain.goto(BASE);
  await plain.waitForSelector('.today-card');
  await plain.goto(`${BASE}#/friends`);
  await plain.waitForSelector('text=Waiting for your friend…');
  await plain.waitForSelector('text=Sign in or create an account');
  await plain.goto(`${BASE}#/me`);
  await plain.waitForSelector('text=Sign in to sync your devices and race a friend');
  assert.equal(sdkLoads, 0, 'Firebase must not load for signed-out use');
  log('signed out: app works, Firebase not loaded, race shows the waiting spot');

  // Device 1 (computer): existing progress, create an account.
  const pc = await device(browser, seeded('Jan', 200));
  await pc.goto(`${BASE}#/account`);
  await pc.waitForSelector('.acct-form');
  await shot(pc, 'acct-01-signed-out');
  await signUpOrIn(pc, 'signup', 'jan@example.com', '123');
  await pc.waitForSelector('text=Choose a password with at least 6 characters.');
  await signUpOrIn(pc, 'signup', 'jan@example.com', 'secret123');
  await pc.waitForSelector('text=jan@example.com');
  await pc.waitForSelector('text=/Synced/', { timeout: 10000 });
  await shot(pc, 'acct-02-signed-in');
  const up = JSON.parse(docs.get('users/uid-1').data.data);
  assert.equal(up.game.xp, 200);
  assert.equal(docs.get('race/uid-1').data.name, 'Jan');
  log('sign up uploads existing progress and the race card');

  // Device 2 (iPhone): fresh, signs in from the welcome screen.
  const phone = await device(browser);
  await phone.goto(BASE);
  await phone.waitForSelector('.onboard');
  await phone.click('text=I already have an account');
  await signUpOrIn(phone, 'signin', 'jan@example.com', 'wrong-pass');
  await phone.waitForSelector('text=Wrong email or password.');
  await signUpOrIn(phone, 'signin', 'jan@example.com', 'secret123');
  await phone.waitForSelector('.onboard', { state: 'detached', timeout: 10000 });
  await phone.waitForSelector('h1:has-text("Jan")', { timeout: 10000 });
  assert.equal(await savedXp(phone), 200);
  await shot(phone, 'acct-03-phone-home');
  log('second device signs in from the welcome screen and gets the same progress');

  // Practise on the phone: the computer gets it a few seconds later (live).
  await phone.evaluate(async () => { (await import('/js/core/gamify.js')).addXp(30, 'test'); });
  await pc.waitForFunction(() => JSON.parse(localStorage.getItem('norsk-na.v1')).game.xp === 230, null, { timeout: 15000 });
  // …and the other way round.
  await pc.evaluate(async () => { (await import('/js/core/gamify.js')).addXp(20, 'test'); });
  await phone.waitForFunction(() => JSON.parse(localStorage.getItem('norsk-na.v1')).game.xp === 250, null, { timeout: 15000 });
  log('progress syncs both ways (230, then 250 XP on both)');

  // A friend joins: the race shows her real progress.
  const kari = await device(browser, seeded('Kari', 340));
  await kari.goto(`${BASE}#/account`);
  await signUpOrIn(kari, 'signup', 'kari@example.com', 'hemmelig1');
  await kari.waitForSelector('text=/Synced/', { timeout: 10000 });
  await pc.goto(`${BASE}#/friends`);
  await pc.waitForSelector('.race-row:has-text("Kari")', { timeout: 10000 });
  assert.equal(await pc.$('text=Waiting for your friend…'), null);
  await pc.waitForSelector('text=⚔️ You vs Kari');
  await shot(pc, 'acct-04-race');
  await pc.goto(BASE);
  await pc.waitForSelector('.race-card:has-text("Kari")');
  await kari.goto(`${BASE}#/friends`);
  await kari.waitForSelector('.race-row:has-text("Jan")', { timeout: 10000 });
  log('both see each other in the race (race page and Today card)');

  // Password reset.
  await phone.goto(`${BASE}#/account`);
  await phone.click('text=Sign out');
  await phone.click('.modal .btn.primary');
  await phone.waitForSelector('.acct-form');
  await phone.click('button:has-text("Forgot password?")');
  await phone.waitForSelector('text=/Type your email above first/');
  await phone.fill('#acct-email', 'jan@example.com');
  await phone.click('button:has-text("Forgot password?")');
  await phone.waitForSelector('text=/a link to choose a new password is on its way/');
  assert.deepEqual(resets, ['jan@example.com']);
  log('sign out, and password reset sends the email');

  // Signed out: progress stays on the device, the friend leaves the race.
  assert.equal(await savedXp(phone), 250);
  await phone.goto(`${BASE}#/friends`);
  await phone.waitForSelector('text=Waiting for your friend…');
  log('after signing out the progress stays and the race shows the waiting spot');

  // Signing back in later keeps everything.
  await phone.goto(`${BASE}#/account`);
  await signUpOrIn(phone, 'signin', 'jan@example.com', 'secret123');
  await phone.waitForSelector('text=/Synced/', { timeout: 10000 });
  assert.equal(await savedXp(phone), 250);
  assert.equal(JSON.parse(docs.get('users/uid-1').data.data).game.xp, 250);
  log('signing back in keeps the same progress');

  for (const p of [plain, pc, phone, kari]) assert.deepEqual(p.errors, []);
  await browser.close();
  console.log('All account tests passed');
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
