// App bootstrap: routes, top bar (streak · profile), three tabs, celebrations.

import { load, subscribe, settings, getState } from './core/store.js';
import { route, start, navigate, current, render } from './ui/router.js';
import { h, $, clear, toast, confetti, sfx, modal, haptic, add, preloadSfx, armWelcome } from './ui/dom.js';
import { icon } from './ui/icons.js';
import { avatarFace } from './ui/components.js';
import * as G from './core/gamify.js';
import { homeView } from './views/home.js';
import { learnView } from './views/learn.js';
import { lessonView } from './views/lesson.js';
import { reviewView } from './views/review.js';
import { readHub, storyView } from './views/read.js';
import { speakView } from './views/speak.js';
import { roleplayView } from './views/roleplay.js';
import { practiceView } from './views/practice.js';
import { wordsView } from './views/words.js';
import { progressView, meView } from './views/progress.js';
import { friendsView } from './views/friends.js';
import { settingsView } from './views/settings.js';
import { accountView } from './views/account.js';
import { soundTestView } from './views/sound-test.js'; // SOUND TEST (owner-only panel, js/views/sound-test.js)
import { initCloud, onCloud } from './core/cloud.js';
import { initGate, gateOpen, onGate } from './core/gate.js';
import { lockView } from './views/lock.js';
import { APP_VERSION } from './core/version.js';
import { maybeOnboard } from './views/onboarding.js';
import { onVoiceProblem, deviceTip } from './core/speech.js';
import { queueCelebration, flushCelebrations } from './ui/celebrate.js';

let booted = false; // the app itself has started (the owner lock let this device in)

load();
G.reconcileStreak();

function applyTheme() {
  const t = settings().theme;
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}
applyTheme();

route('/', homeView);
route('/learn', learnView);
route('/lesson/:unitId/:step', lessonView);
route('/lesson/:unitId', lessonView);
route('/review', reviewView);
route('/review/:mode', reviewView);
route('/read', readHub);
route('/read/story/:id', storyView);
route('/speak', speakView);
route('/roleplay/:unitId', roleplayView);
route('/practice/:kind', practiceView);
route('/words', wordsView);
route('/progress', progressView);
route('/friends', friendsView);
route('/me', meView);
route('/settings', settingsView);
route('/account', accountView);
route('/sounds', soundTestView); // SOUND TEST (owner-only panel, js/views/sound-test.js)

// ---------- Chrome ----------
const TABS = [
  ['/', 'home', 'Today', (p) => p === '/' || p.startsWith('/review')],
  ['/learn', 'course', 'Course', (p) => /^\/(learn|lesson|read|speak|roleplay|practice)/.test(p)],
  ['/friends', 'race', 'Race', (p) => p.startsWith('/friends')],
];

function renderChrome() {
  if (!booted) return; // locked: no top bar or menu
  const top = $('#topbar'), tabs = $('#tabbar');
  const st = G.streak();
  const path = current();
  add(clear(top),
    h('a.brand', { href: '#/' }, h('span.flag', { 'aria-hidden': 'true' }), h('span', 'Norsk ', h('b', 'Nå'))),
    h('div.top-right',
      h('a.chip-streak', { href: '#/me', title: `${st}-day streak`, class: st ? 'on' : '' }, icon('flame', 18), h('b', String(st))),
      h('a.avatar-btn', { href: '#/me', 'aria-label': 'Profile', class: /^\/(me|progress|words|settings|account)/.test(path) ? 'active' : '' },
        avatarFace(getState().settings, 18))));
  renderTabs(tabs, path);
  requestAnimationFrame(() => document.documentElement.style.setProperty('--topbar-h', `${top.offsetHeight}px`));
}

// The tabs are chambers of a revolver cylinder, seen from behind: three slots on
// a tilted ring. The current page is the chamber at the top (in the middle,
// raised). Tapping a side tab turns the cylinder one step: that tab rolls to
// the top, and the one on the far side rolls round underneath and comes back up
// on the other side.
let centerTab = 0;
let tabEls = null;
let spin = 0;          // cylinder rotation in steps (keeps counting, so turns always go the short way)
let shown = 0;         // the rotation currently drawn (animates towards `spin`)
let spinFrame = 0;
const STEP = 360 / TABS.length;
function placeTabs(rot) {
  const wide = Math.min(innerWidth, 440);
  const rx = (wide / 3) / Math.sin((STEP * Math.PI) / 180); // side tabs land a third of the bar from the middle
  tabEls.forEach((el, i) => {
    const a = ((i - rot) * STEP * Math.PI) / 180;         // 0 = top of the cylinder
    const depth = Math.cos(a);                            // 1 front/top … −1 underneath
    // Middle chamber raised; side ones centred in the bar (not resting on its bottom edge).
    const x = rx * Math.sin(a), y = 0.5 - 12.5 * (depth + 0.5) / 1.5;
    // Side slots (depth −0.5) are fully visible; only the chamber passing underneath shrinks and fades.
    const under = Math.max(0, Math.min(1, (depth + 1) / 0.5));
    el.style.transform = `translate(calc(-50% + ${x.toFixed(1)}px), ${y.toFixed(1)}px) scale(${(0.55 + 0.45 * under).toFixed(3)})`;
    el.style.opacity = under.toFixed(2);
    el.style.zIndex = String(Math.round((depth + 1) * 10));
  });
}
function turnTo(target) {
  cancelAnimationFrame(spinFrame);
  const from = shown, t0 = performance.now(), ms = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 520;
  const ease = (t) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2; // ease-out with a small click into place
  const frame = (now) => {
    const t = ms ? Math.min(1, (now - t0) / ms) : 1;
    shown = from + (target - from) * ease(t);
    placeTabs(shown);
    if (t < 1) spinFrame = requestAnimationFrame(frame); else shown = target;
  };
  spinFrame = requestAnimationFrame(frame);
}
// Pages outside the three tabs: the middle slot shows them; hovering it reveals the tab
// you came from, and tapping goes back there.
const AWAY = [
  [/^\/settings/, 'settings', 'Settings'],
  [/^\/progress/, 'chart', 'Progress'],
  [/^\/words/, 'words', 'My words'],
  [/^\/me/, 'user', 'Me'],
  [/^\/account/, 'cloud', 'Account'],
];
let ctxEl = null;
function renderTabs(bar, path) {
  const hit = TABS.findIndex(([, , , isActive]) => isActive(path));
  const n = TABS.length;
  if (!tabEls) {
    tabEls = TABS.map(([p, ic, label]) => h('a.tab', { href: `#${p}`, 'aria-label': label },
      h('span.tab-bubble', icon(ic, 24, 'tab-icon')), h('span.tab-label', label)));
    ctxEl = h('div.tab.center.tab-ctx', { 'aria-hidden': 'true' });
    add(clear(bar), h('div.tab-track', ...tabEls, ctxEl));
    if (hit >= 0) centerTab = hit;
    spin = shown = centerTab;
    placeTabs(shown);
    addEventListener('resize', () => placeTabs(shown));
  } else if (hit >= 0 && hit !== centerTab) {
    // Turn one step the short way round (right tab → turn right, left tab → turn left).
    const diff = ((hit - centerTab + n) % n);
    const step = diff === 1 ? 1 : diff === n - 1 ? -1 : diff;
    spin += step;
    centerTab = hit;
    sfx.spin(Math.sign(step));
    turnTo(spin);
  }
  const away = hit < 0 && AWAY.find(([re]) => re.test(path));
  bar.classList.toggle('away', !!away);
  if (away) {
    const [, ic, label] = away;
    add(clear(ctxEl), h('span.tab-bubble', icon(ic, 24, 'tab-icon')), h('span.tab-label', label));
    tabEls[centerTab].setAttribute('aria-label', `Back to ${TABS[centerTab][2]}`);
  } else tabEls[centerTab].setAttribute('aria-label', TABS[centerTab][2]);
  tabEls.forEach((el, i) => {
    const isCenter = i === centerTab;
    el.classList.toggle('active', isCenter && hit >= 0);
    el.classList.toggle('center', isCenter);
    if (isCenter) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
  });
}

// The top bar is see-through over the background glow, and solid once the page scrolls under it.
const markScrolled = () => $('#topbar')?.classList.toggle('scrolled', scrollY > 4);
addEventListener('scroll', markScrolled, { passive: true });
addEventListener('hashchange', () => requestAnimationFrame(markScrolled));

// A soft sound for everything you press. Answers keep their own right/wrong sounds,
// and the bottom menu has its own page-change sound. It plays when the finger lifts
// off a real tap, not when a scroll happens to start on a button (iPhone cancels the
// pointer then), so scrolling through lists stays silent.
const PRESSABLE = 'button, a[href], [role="button"], summary, label.toggle-row, .tile';
const QUIET = '.tab, .answer-row .btn.primary, .choice, [data-quiet]';
let pressAt = null;
preloadSfx(); // the sounds are ready before the first touch; the entrance sound plays once loaded, if allowed
document.addEventListener('pointerdown', (e) => {
  preloadSfx(); // recorded effects (if any) load on the first touch, once
  const el = e.target.closest?.(PRESSABLE);
  pressAt = el && !el.closest(QUIET) && !el.disabled ? { el, x: e.clientX, y: e.clientY } : null;
}, { capture: true, passive: true });
// Back after a while away counts as opening the app again (iPhone resumes a Home Screen
// app rather than reloading it).
let hiddenAt = null;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = performance.now();
  else if (hiddenAt != null && performance.now() - hiddenAt > 5 * 60_000) armWelcome();
});
document.addEventListener('pointercancel', () => { pressAt = null; }, { capture: true, passive: true });
document.addEventListener('pointerup', (e) => {
  const p = pressAt; pressAt = null;
  if (!p || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12 || !p.el.contains(e.target)) return;
  sfx.press();
}, { capture: true, passive: true });

let chromeTimer = null;
subscribe(() => { clearTimeout(chromeTimer); chromeTimer = setTimeout(renderChrome, 120); });

// ---------- Celebrations ----------
// Level-ups celebrate without blocking, never break someone's flow mid-exercise.
G.on('levelup', (lv) => {
  sfx.levelUp(); haptic([20, 40, 20, 40, 60]); confetti(160);
  toast(h('span.levelup-toast', h('span.small', 'Nytt nivå!'), h('b', ` Level ${lv.level} · ${lv.title}`), h('br'), h('span.small', lv.titleEn)),
    { icon: '⬆️', kind: 'gold', ms: 4200 });
});
G.on('streak', (data) => queueCelebration('streak', data));
G.on('comeback', ({ days }) => {
  setTimeout(() => {
    const m = modal(h('div.stack.center-col',
      h('div.big-emoji', '🌈'),
      h('h2', 'Velkommen tilbake!'),
      h('p', `It’s been ${days} days.`),
      h('button.btn.primary.big', { onclick: () => m.close() }, 'Let’s go')));
    G.unlock('comeback');
  }, 600);
});

// ---------- Voice problems ----------
let voiceWarned = false;
onVoiceProblem(() => {
  if (voiceWarned) return;
  voiceWarned = true;
  toast(h('span', h('b', 'No Norwegian voice on this device.'), h('br'), deviceTip()), { icon: '🔇', kind: 'warn', ms: 8000 });
});

// ---------- Start ----------
// The owner lock (js/core/gate.js): until the app is open for this device, the lock screen
// is the only thing drawn. No routes, menu, onboarding or tour start behind it.
let unlock = null;   // cleanup of the lock screen while it's shown
let lockTimer = 0;
function boot() {
  if (booted) return;
  booted = true;
  start($('#view'), {
    changed: () => {
      const focus = $('#view').classList.contains('focus-view');
      document.body.classList.toggle('focus', focus);
      if (!focus) flushCelebrations();
      renderChrome();
    },
  });
  setTimeout(maybeOnboard, 300);
}
function applyGate() {
  if (gateOpen()) {
    if (unlock) {
      unlock(); unlock = null;
      clearInterval(lockTimer); lockTimer = 0;
      document.body.classList.remove('locked');
      $('#view').replaceChildren();
    }
    boot();
  } else if (booted) {
    location.reload(); // locked again (e.g. the opening time moved): start over behind the lock
  } else if (!unlock) {
    document.body.classList.add('locked');
    clear($('#topbar')); clear($('#tabbar'));
    unlock = lockView(clear($('#view')));
    lockTimer = setInterval(() => { if (gateOpen()) applyGate(); }, 1000); // the countdown reached zero
  }
}
onGate(applyGate);
initGate();
applyGate();

// ---------- Account sync ----------
// Progress from your other device, or a friend's new race card: redraw the page you're
// looking at, but never in the middle of a lesson or review (it shows up afterwards).
const LIVE = /^\/(|learn|friends|me|progress|words)$/;
let refreshTimer = 0;
onCloud((evt) => {
  if (evt !== 'remote' && evt !== 'friends') return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (!booted) return;
    if (document.body.classList.contains('focus') || document.querySelector('.modal-back, .tour')) return;
    if (evt === 'friends' && !/^\/(friends)?$/.test(current())) return;
    if (!LIVE.test(current())) return;
    const y = scrollY;
    render();
    scrollTo(0, y);
  }, 300);
});
initCloud();

if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !location.hostname.match(/^(localhost|127\.)/)) {
  // When an update is installed, switch to it right away, but never in the middle of a lesson or review.
  const hadController = !!navigator.serviceWorker.controller;
  let pendingReload = false;
  const reloadWhenIdle = () => {
    if (!document.body.classList.contains('focus')) location.reload();
    else if (!pendingReload) { pendingReload = true; addEventListener('hashchange', reloadWhenIdle); }
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) reloadWhenIdle(); });
  const reg = navigator.serviceWorker.register('./sw.js');
  reg.then((r) => r.update()).catch(() => { /* offline support is optional */ });

  // On iPhone an app added to the Home Screen is usually resumed, not restarted, so it would
  // never look for updates. Each time it comes back to the front (at most once a minute),
  // ask whether a newer version is online; if so, switch to it (never mid-lesson).
  let lastCheck = Date.now();
  const checkForUpdate = async () => {
    if (document.visibilityState !== 'visible' || !navigator.onLine || Date.now() - lastCheck < 60_000) return;
    lastCheck = Date.now();
    reg.then((r) => r.update()).catch(() => {});
    try {
      const res = await fetch(`./js/core/version.js?check=${Date.now()}`, { cache: 'no-store' });
      const online = (await res.text()).match(/APP_VERSION = '([^']+)'/)?.[1];
      if (online && online !== APP_VERSION) reloadWhenIdle();
    } catch { /* offline: try next time */ }
  };
  document.addEventListener('visibilitychange', checkForUpdate);
  addEventListener('focus', checkForUpdate);
  addEventListener('pageshow', checkForUpdate);
}

// Ask the browser to keep our data (prevents eviction on some platforms).
navigator.storage?.persist?.().catch(() => {});

export { navigate, getState };
