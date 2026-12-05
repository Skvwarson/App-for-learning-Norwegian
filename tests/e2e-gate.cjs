// The owner lock end to end, against a small fake of Firebase and of Firestore's REST API
// (no real project or network needed). The lock is skipped on localhost, so this test
// switches it on with the local test flags ('norsk-na.gate-test', 'norsk-na.gate-test-owner').
// Usage: start a static server on :8123, then  node tests/e2e-gate.cjs [screenshot-dir]
const { chromium } = require('playwright');
const assert = require('assert');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8123/';
const SHOTS = process.argv[2] || '';
const SDK = 'https://www.gstatic.com/firebasejs/13.4.0/';
const OWNER = 'ownerUid0000000001';
const log = (...a) => console.log('✓', ...a);

// ---------- Fake backend ----------
const accounts = new Map([
  ['owner@example.com', { uid: OWNER, password: 'secret123' }],
  ['friend@example.com', { uid: 'friendUid000000002', password: 'secret123' }],
]);
const docs = new Map();
let restFails = false;
function backend(op, a) {
  const err = (code) => ({ error: code });
  switch (op) {
    case 'signin': {
      const u = accounts.get(a.email);
      if (!u || u.password !== a.password) return err('auth/invalid-credential');
      return { uid: u.uid, email: a.email };
    }
    case 'get': { const d = docs.get(a.path); return { data: d ?? null }; }
    case 'set': {
      const [col, id] = a.path.split('/');
      // The same checks as firestore.rules.
      if (col === 'config' && id === 'gate') {
        if (a.uid !== OWNER) return err('permission-denied');
        if (!Number.isInteger(a.data.opensAt)) return err('invalid-argument');
      } else if (a.uid !== id || !['users', 'race'].includes(col)) return err('permission-denied');
      docs.set(a.path, a.data);
      return {};
    }
    default: return { docs: [] };
  }
}
const FAKE = {
  'firebase-app.js': 'export function initializeApp(config) { return { config }; }',
  'firebase-auth.js': `
    const call = async (op, a) => { const r = await window.__fb(op, a); if (r && r.error) { const e = new Error(r.error); e.code = r.error; throw e; } return r; };
    export const indexedDBLocalPersistence = {}, browserLocalPersistence = {};
    export function initializeAuth(app) { let user = null; try { user = JSON.parse(localStorage.getItem('__fakeAuth')); } catch {} window.__fakeUid = user?.uid; return { app, user, cbs: new Set() }; }
    const setUser = (auth, u) => { auth.user = u; window.__fakeUid = u?.uid; localStorage.setItem('__fakeAuth', JSON.stringify(u)); for (const cb of auth.cbs) cb(u); };
    export function onAuthStateChanged(auth, cb) { auth.cbs.add(cb); setTimeout(() => cb(auth.user), 20); return () => auth.cbs.delete(cb); }
    export async function signInWithEmailAndPassword(auth, email, password) { const u = await call('signin', { email, password }); setUser(auth, u); return { user: u }; }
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
    export async function runTransaction(db, fn) { const w = []; const out = await fn({ get: getDocFromServer, set: (r, d) => w.push([r, d]) }); for (const [r, d] of w) await setDoc(r, d); return out; }
    export function onSnapshot() { return () => {}; }
  `,
};

async function device(browser, { owner = OWNER, theme, seed = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: theme || 'light' });
  await ctx.exposeFunction('__fb', backend);
  await ctx.route(`${SDK}**`, (r) => r.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: FAKE[r.request().url().slice(SDK.length)] ?? 'export {}' }));
  await ctx.route('https://firestore.googleapis.com/**', (r) => {
    if (restFails) return r.abort();
    const d = docs.get('config/gate');
    if (!d) return r.fulfill({ status: 404, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' });
    return r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ fields: { opensAt: { integerValue: String(d.opensAt) } } }) });
  });
  await ctx.addInitScript(([o, s]) => {
    localStorage.setItem('norsk-na.gate-test', '1');
    localStorage.setItem('norsk-na.gate-test-owner', o);
    if (s && !localStorage.getItem('norsk-na.v1')) localStorage.setItem('norsk-na.v1', JSON.stringify({ settings: { name: 'Test' }, game: { onboarded: true, toured: true } }));
  }, [owner, seed]);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  return page;
}
const shot = (page, n) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${n}.png` }) : null);
const signIn = async (page, email) => {
  await page.click('.lock-signin');
  await page.fill('#acct-email', email);
  await page.fill('#acct-pass', 'secret123');
  await page.click('.acct-form button[type="submit"]');
};
const appShown = (page) => page.waitForSelector('.today-card', { timeout: 10000 });

(async () => {
  const browser = await chromium.launch();

  // Nothing set yet, signed out: the lock with a countdown to the next day at 12:00, nothing else.
  const visitor = await device(browser);
  await visitor.goto(BASE);
  await visitor.waitForSelector('.lock .lock-clock');
  await visitor.waitForSelector('text=Opening soon');
  assert.equal(await visitor.$('.today-card'), null, 'the app must not render behind the lock');
  assert.equal(await visitor.locator('#tabbar .tab').count(), 0, 'no menu while locked');
  const when = await visitor.textContent('.lock-when');
  assert.match(when, /at 12:00$/, when);
  const text = await visitor.textContent('body');
  assert.ok(!/[–—]/.test(text), 'no long dashes');
  await visitor.goto(`${BASE}#/settings`);
  await visitor.waitForSelector('.lock');
  assert.equal(await visitor.$('.settings'), null, 'routes stay locked');
  await shot(visitor, 'gate-01-locked-light');
  log('signed out: only the lock screen, countdown to next day 12:00, routes locked');

  const dark = await device(browser, { theme: 'dark' });
  await dark.goto(BASE);
  await dark.waitForSelector('.lock .lock-clock');
  await shot(dark, 'gate-02-locked-dark');

  // The owner signs in from the lock screen and gets the app.
  const owner = await device(browser);
  await owner.goto(BASE);
  await owner.waitForSelector('.lock');
  await signIn(owner, 'owner@example.com');
  await appShown(owner);
  await owner.waitForSelector('#tabbar .tab');
  log('owner signs in from the lock screen and the app opens');

  // The owner sets the opening time in Settings.
  await owner.goto(`${BASE}#/settings`);
  await owner.waitForSelector('.gate-card');
  await owner.waitForSelector('.modal-back', { state: 'detached' });
  await owner.waitForTimeout(3000); // let the sign-in toast go
  await shot(owner, 'gate-03-settings');
  await owner.click('.gate-card button:has-text("Next day at 12:00")');
  await owner.waitForSelector('text=Saved. Everyone’s lock screen now shows this time.');
  const noon = docs.get('config/gate').opensAt;
  const d = new Date(noon);
  assert.equal(d.getHours(), 12); assert.equal(d.getMinutes(), 0);
  const soon = new Date(Date.now() + 2 * 86400_000); soon.setHours(9, 30, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  await owner.fill('#gate-time', `${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}T09:30`);
  await owner.click('.gate-card button:has-text("Save")');
  await owner.waitForFunction((t) => document.querySelector('.gate-card .acct-msg.good') && true, soon.getTime());
  assert.equal(docs.get('config/gate').opensAt, soon.getTime());
  log('owner saves "next day at 12:00" and a picked date + time');

  // A friend: signed in but locked; sees the owner's time and their own user ID. Can't change the time.
  const friend = await device(browser);
  await friend.goto(BASE);
  await friend.waitForSelector('.lock');
  await signIn(friend, 'friend@example.com');
  await friend.waitForSelector('text=Signed in as');
  await friend.waitForSelector('text=/User ID: friendUid/');
  assert.match(await friend.textContent('.lock-when'), /at 09:30$/);
  assert.equal(await friend.$('.today-card'), null);
  const denied = backend('set', { path: 'config/gate', uid: 'friendUid000000002', data: { opensAt: 1 } });
  assert.equal(denied.error, 'permission-denied');
  await friend.waitForSelector('.modal-back', { state: 'detached' });
  await friend.waitForTimeout(3000);
  await shot(friend, 'gate-04-friend-locked');
  log('another account stays locked, sees the owner\'s time, can\'t change it');

  // The countdown reaches zero: the app opens for the signed-in friend…
  docs.set('config/gate', { opensAt: Date.now() + 3000 });
  await friend.reload();
  await friend.waitForSelector('.lock-clock');
  await appShown(friend);
  log('at zero the app opens for a signed-in account');

  // …while a signed-out visitor is asked to sign in.
  await visitor.reload();
  await visitor.waitForSelector('text=Norsk Nå is open');
  await visitor.waitForSelector('.lock-signin');
  await shot(visitor, 'gate-05-open-signed-out');
  log('after opening, signed-out visitors see "Sign in to start"');

  // The owner moves the time forward again: the friend is locked out again (on the next check).
  docs.set('config/gate', { opensAt: Date.now() + 86400_000 });
  await friend.reload();
  await friend.waitForSelector('.lock-clock');
  log('moving the time forward locks others again');

  // Offline (Firestore unreachable): the owner's device still opens; others see the last known time.
  restFails = true;
  await owner.goto(BASE);
  await owner.reload();
  await appShown(owner);
  await friend.reload();
  await friend.waitForSelector('text=/Offline/');
  await friend.waitForSelector('.lock-clock');
  const fresh = await device(browser);
  await fresh.goto(BASE);
  await fresh.waitForSelector('text=Offline. Couldn’t check the opening time.');
  restFails = false;
  log('offline: owner device opens, others stay locked with the last known time');

  // A device that only pretends to be the owner (edited storage) is locked once Firebase says otherwise.
  const faker = await device(browser);
  await faker.addInitScript((o) => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); localStorage.setItem('norsk-na.account', JSON.stringify({ uid: o, email: 'fake@example.com' })); } }, OWNER);
  await faker.goto(BASE);
  await faker.waitForSelector('.lock', { timeout: 10000 });
  log('a faked owner account is locked as soon as Firebase answers');

  for (const p of [visitor, dark, owner, friend, fresh, faker]) assert.deepEqual(p.errors, [], p.errors.join('\n'));
  await browser.close();
  console.log('All gate checks passed.');
})().catch((e) => { console.error(e); process.exit(1); });
