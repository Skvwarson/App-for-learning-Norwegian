// SOUND TEST PANEL (temporary). Tap through every sound the app makes, to choose
// which ones to change. Everything lives in this one file (also its styles).
//
// To remove it, delete this file and the lines marked "SOUND TEST" in:
//   js/main.js (import + route), js/views/settings.js (button + import), sw.js (SHELL entry).

import { h, add, sfx } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { settings } from '../core/store.js';
import { audioContext, effectsOut, loadBuffer } from '../core/audio.js';
import { playFile, stopSpeaking } from '../core/speech.js';
import { SFX_FILES } from '../../data/sfx.js';
import { VOICEOVERS } from '../../data/voiceovers.js';
import { recordingEntries } from '../../data/recordings.js';

// ---------- Panel output: everything played from here goes through one gain, so Stop can cut it ----------
let out = null;
function panelOut() {
  const a = audioContext();
  if (!a) return null;
  if (!out) { out = a.createGain(); out.connect(effectsOut()); }
  return out;
}
function stopAll() {
  if (out) { try { out.disconnect(); } catch { /* already */ } out = null; }
  stopSpeaking();
}

// ---------- The built-in designs (copied from js/ui/dom.js before v65, when Settings had the pickers) ----------
const vary = (amt) => 1 + (Math.random() * 2 - 1) * amt;
let noiseBuf = null;
function noise(a) {
  if (!noiseBuf || noiseBuf.sampleRate !== a.sampleRate) {
    noiseBuf = a.createBuffer(1, a.sampleRate * 2, a.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}
function env(a, t0, vol, tau, attack = 0.002) {
  const g = a.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + attack);
  g.gain.setTargetAtTime(0, t0 + attack, tau);
  return g;
}
const lowpass = (a, f, dest) => { const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = f; lp.Q.value = 0.5; lp.connect(dest); return lp; };
function strike(start, { f, to, glide = 0.02, vol, tau, attack = 0.002, partials = [[1, 1, 1]], lp = 4000 }) {
  const a = audioContext(), o0 = panelOut(); if (!a || !o0) return;
  const t0 = a.currentTime + start, filt = lowpass(a, lp, o0);
  for (const [ratio, amp, tm = 1] of partials) {
    const o = a.createOscillator(), g = env(a, t0, vol * amp, tau * tm, attack);
    o.frequency.setValueAtTime(f * ratio, t0);
    if (to) o.frequency.exponentialRampToValueAtTime(to * ratio, t0 + glide);
    o.connect(g).connect(filt);
    o.start(t0); o.stop(t0 + attack + tau * tm * 8);
  }
}
function hiss(start, { vol, tau, dur, hp = 300, lp = 4000, from, to, q = 1.2 }) {
  const a = audioContext(), o0 = panelOut(); if (!a || !o0) return;
  const t0 = a.currentTime + start, len = dur ?? tau * 8, src = a.createBufferSource();
  src.buffer = noise(a);
  const hpf = a.createBiquadFilter(); hpf.type = 'highpass'; hpf.frequency.value = hp;
  let chain = src.connect(hpf);
  if (from) {
    const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = q;
    bp.frequency.setValueAtTime(from, t0); bp.frequency.exponentialRampToValueAtTime(to, t0 + len);
    chain = chain.connect(bp);
  }
  let g;
  if (dur) {
    g = a.createGain();
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + len * 0.4); g.gain.linearRampToValueAtTime(0, t0 + len);
  } else g = env(a, t0, vol, tau, 0.0008);
  chain.connect(g).connect(lowpass(a, lp, o0));
  src.start(t0, Math.random() * 1.5, len + 0.02);
}
const BAR = [[1, 1, 1], [3.93, 0.28, 0.32], [9.2, 0.07, 0.14]];
const mallet = (start, f, vol, tau = 0.075) => { strike(start, { f, vol, tau, attack: 0.0015, partials: BAR, lp: 5200 }); hiss(start, { vol: vol * 0.12, tau: 0.0015, hp: 600, lp: 2500 }); };
const PENTA = [392, 440, 493.88, 587.33, 659.25];
let lastNote = -1;

const TAP = {
  thock: () => {
    const p = vary(0.04);
    strike(0, { f: 300 * p, to: 185 * p, glide: 0.022, vol: 0.28 * vary(0.1), tau: 0.011, partials: [[1, 1, 1], [2.6, 0.2, 0.5]], lp: 1500 });
    hiss(0, { vol: 0.06, tau: 0.0025, hp: 900, lp: 3500 });
  },
  drop: () => { const p = vary(0.07); strike(0, { f: 430 * p, to: 1150 * p, glide: 0.035, vol: 0.22 * vary(0.1), tau: 0.016, attack: 0.003, lp: 2800 }); },
  marimba: () => {
    let i; do i = Math.floor(Math.random() * PENTA.length); while (i === lastNote);
    lastNote = i; mallet(0, PENTA[i], 0.16 * vary(0.1), 0.06);
  },
  click: () => {
    hiss(0, { vol: 0.13 * vary(0.12), tau: 0.0022, hp: 1400, lp: 5500 });
    strike(0, { f: 160, to: 115, glide: 0.01, vol: 0.12, tau: 0.007, lp: 700 });
  },
};
const NAV = {
  notes: (dir) => {
    const [a, b] = dir < 0 ? [783.99, 587.33] : [587.33, 783.99];
    mallet(0, a, 0.12, 0.07); mallet(0.075, b, 0.15, 0.1);
  },
  swipe: (dir) => {
    const [from, to] = dir < 0 ? [1800, 600] : [600, 1800];
    hiss(0, { vol: 0.16, dur: 0.15, hp: 250, lp: 3000, from, to, q: 1.1 });
    strike(0.13, { f: 240, to: 170, glide: 0.02, vol: 0.2, tau: 0.012, partials: [[1, 1, 1], [2.6, 0.2, 0.5]], lp: 1400 });
  },
  dial: (dir) => {
    const f = dir < 0 ? 470 : 540;
    hiss(0, { vol: 0.09, tau: 0.002, hp: 1500, lp: 5000 });
    strike(0, { f, vol: 0.13, tau: 0.018, attack: 0.001, partials: [[1, 1, 1], [2.76, 0.35, 0.4]], lp: 3200 });
    strike(0.004, { f: 150, to: 110, glide: 0.015, vol: 0.2, tau: 0.012, lp: 800 });
  },
};

/** Play one recorded effect file exactly (no random pitch), through the effects level. */
async function playSfxFile(url) {
  const buf = await loadBuffer(url);
  const a = audioContext(), o0 = panelOut();
  if (!buf || !a || !o0) return false;
  const src = a.createBufferSource();
  src.buffer = buf; src.connect(o0); src.start();
  return true;
}

// ---------- What the panel lists ----------
const has = (name) => !!SFX_FILES[name];
const COMBOS = [1, 2, 3, 5, 8, 12];

function voiceExamples() {
  const first = (dir) => VOICEOVERS.find(([, url]) => url.includes(`/${dir}`));
  const dialogue = recordingEntries()[0];
  const teacher = first('teacher-');
  const story = first('stories-narrator');
  return [
    dialogue && ['Dialogue line', `"${dialogue[0]}"`, dialogue[1]],
    teacher && ['Teacher word', `"${teacher[0]}"`, teacher[1]],
    story && ['Story sentence', `"${story[0]}"`, story[1]],
    ['Unit title', 'Spoken "Unit 1" at the start of a lesson', 'audio/units/u01.mp3'],
  ].filter(Boolean);
}

// ---------- View ----------
export function soundTestView(root) {
  injectStyles();
  const s = settings();
  const pct = (v, d) => `${Math.round((v ?? d) * 100)}%`;
  const status = h('p.small.muted.st-status', { role: 'status' }, 'Tap a sound to hear it.');

  /** A button: label, when it plays, optional badge ("Default" etc.). */
  const btn = (label, when, play, badge) => h('button.st-btn', {
    type: 'button', 'data-quiet': '',
    onclick: async (e) => {
      const b = e.currentTarget;
      b.classList.remove('st-hit'); void b.offsetWidth; b.classList.add('st-hit');
      status.textContent = `Playing: ${label}`;
      try { if ((await play()) === false) status.textContent = `Could not play: ${label}`; } catch (err) { status.textContent = `Could not play: ${label} (${err.message})`; }
    },
  }, h('span.st-play', icon('play', 14)),
  h('span.st-text', h('b', label), when ? h('span.small.muted', when) : null),
  badge ? h('span.pill.st-badge', { class: badge === 'Default' ? 'ok' : 'ghost' }, badge) : null);

  const group = (title, note, ...buttons) => h('div.card.stack.st-group',
    h('div.kicker', title), note ? h('p.small.muted', note) : null, h('div.st-grid', ...buttons));

  // Recorded files, each variant on its own.
  const files = Object.entries(SFX_FILES).flatMap(([name, n]) => Array.from({ length: n }, (_, i) => {
    const file = `audio/sfx/${name}-${i + 1}.mp3`;
    return btn(`${name}-${i + 1}.mp3`, file, () => playSfxFile(file), 'In use');
  }));

  add(root, h('div.stack.sound-test',
    h('a.back-link.sticky-back', { href: '#/settings' }, '‹ Settings'),
    h('div.page-head', h('h1', 'Sound test'),
      h('p.small.muted', 'Every sound in the app. Tap to listen, then tell Claude which ones to change.')),
    h('div.card.stack.st-top',
      h('div.row.wrap.st-levels',
        h('span.pill', icon('sound', 14), `Volume ${pct(s.volume, 1)}`),
        h('span.pill', `Effects ${pct(s.sfxVolume, 0.7)}`),
        h('a.small', { href: '#/settings' }, 'Change in Settings')),
      s.sound ? null : h('p.small.st-warn', 'Sound effects are off in Settings, so the "App plays" buttons stay silent. The recorded files and built-in designs still play here.'),
      h('button.btn.danger.st-stop', { type: 'button', 'data-quiet': '', onclick: () => { stopAll(); status.textContent = 'Stopped.'; } }, '■ Stop'),
      status),

    group('Answers', 'What the app plays now (built-in unless a recording is added).',
      btn('Right answer', 'A correct answer, no combo', () => sfx.correct(0)),
      ...COMBOS.map((c) => btn(`Right answer, combo ×${c}`, c >= 12 ? 'Highest pitch step' : 'Pitch rises with the combo', () => sfx.correct(c))),
      btn('Almost', 'Nearly right: small typo or accent missing', () => sfx.almost()),
      btn('Wrong answer', 'A wrong answer', () => sfx.wrong()),
      btn('Bonus XP', 'Surprise bonus in review', () => sfx.bonus())),

    group('Milestones', null,
      btn('Step done', 'Finished words, a review session, a story, a drill or a role-play', () => sfx.goal()),
      btn('Streak', 'Daily streak popup', () => sfx.streak()),
      btn('Lesson done', 'Finished a whole lesson', () => sfx.lessonDone()),
      btn('Level up', 'Reached a new level', () => sfx.levelUp()),
      btn('Day done', 'Everything in today\'s plan is done', () => sfx.dayDone())),

    group('Tapping things', 'Pressing any button or link. The built-in designs were the choices of the old Settings picker.',
      btn('Tap (app plays now)', has('tap') ? 'Recorded tap-1.mp3' : 'Built-in Thock', () => sfx.press()),
      has('tap') ? btn('Recorded', 'audio/sfx/tap-1.mp3', () => playSfxFile('audio/sfx/tap-1.mp3'), 'Default') : null,
      btn('Thock', 'Built-in: soft keyboard key', () => TAP.thock(), has('tap') ? 'Fallback' : 'Default'),
      btn('Drop', 'Built-in: water droplet', () => TAP.drop()),
      btn('Marimba', 'Built-in: one soft note of a scale', () => TAP.marimba()),
      btn('Click', 'Built-in: phone keyboard click', () => TAP.click()),
      btn('Word tile', 'Placing a word tile in an answer', () => sfx.tap())),

    group('Changing page', 'Turning the bottom menu. Left uses page-right too while there is no page-left file.',
      btn('Page turn right (app plays now)', 'Next page', () => sfx.spin(1)),
      btn('Page turn left (app plays now)', 'Previous page', () => sfx.spin(-1)),
      has('page-right') ? btn('Recorded', 'audio/sfx/page-right-1.mp3', () => playSfxFile('audio/sfx/page-right-1.mp3'), 'Default') : null,
      ...[['notes', 'Two notes', 'Built-in: two marimba notes'], ['swipe', 'Swipe', 'Built-in: airy swipe'], ['dial', 'Dial', 'Built-in: dial notch']].flatMap(([id, name, when]) => [
        btn(`${name}, right`, when, () => NAV[id](1), id === 'notes' ? (has('page-right') ? 'Fallback' : 'Default') : null),
        btn(`${name}, left`, when, () => NAV[id](-1)),
      ])),

    group('Recorded files', 'Each file in audio/sfx on its own (data/sfx.js).', ...files),

    group('Voices', 'To compare voice level with the effects (master volume only).',
      ...voiceExamples().map(([label, when, url]) => btn(label, when, async () => ((await loadBuffer(url)) ? (playFile(url), true) : false)))),
  ));

  return stopAll;
}

function injectStyles() {
  if (document.getElementById('sound-test-style')) return;
  document.head.append(h('style#sound-test-style', `
.sound-test .st-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px; }
.sound-test .st-btn { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; padding: 10px 12px;
  border: 1px solid var(--border); border-radius: 12px; background: var(--surface); color: var(--text); font: inherit; cursor: pointer; }
.sound-test .st-btn:active { transform: scale(.98); }
.sound-test .st-btn.st-hit { border-color: var(--accent); }
.sound-test .st-play { flex: none; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: var(--accent-soft); color: var(--accent); }
.sound-test .st-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.sound-test .st-text .small { overflow-wrap: anywhere; }
.sound-test .st-badge { flex: none; font-size: .72rem; padding: 2px 8px; }
.sound-test .st-levels { gap: 8px; align-items: center; }
.sound-test .st-warn { color: var(--warn); }
.sound-test .st-status { margin: 0; }
`));
}
