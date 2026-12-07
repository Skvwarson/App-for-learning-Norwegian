// Sound test panel (owner only): tap through every sound the app makes, to choose
// which ones to change. Reached from Settings → Sound → "Sound test" (#/sounds).
// Everything lives in this one file (also its styles); the other lines that belong
// to it are marked "SOUND TEST" in js/main.js, js/views/settings.js and sw.js.
//
// Only the owner's account sees it. It's a public static site, so this only hides
// the screen; the file itself is public like every other file.

import { h, add, sfx, builtIn } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { settings } from '../core/store.js';
import { audioContext, effectsOut, loadBuffer } from '../core/audio.js';
import { playFile, stopSpeaking } from '../core/speech.js';
import { isOwner } from '../core/gate.js';
import { SFX_FILES } from '../../data/sfx.js';
import { VOICEOVERS } from '../../data/voiceovers.js';
import { recordingEntries } from '../../data/recordings.js';

// Recorded files played from here go through one gain, so Stop can cut them at once.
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
  if (!isOwner()) { location.hash = '#/settings'; return null; }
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
      s.sound ? null : h('p.small.st-warn', 'Sound effects are off in Settings, so the "App plays" buttons stay silent. The recorded files and built-in sounds still play here.'),
      h('button.btn.danger.st-stop', { type: 'button', 'data-quiet': '', onclick: () => { stopAll(); status.textContent = 'Stopped.'; } }, '■ Stop'),
      status),

    group('Answers', 'What the app plays now (built-in unless a recording is added).',
      btn('Right answer', 'A correct answer, no combo', () => sfx.correct(0)),
      ...COMBOS.map((c) => btn(`Right answer, combo ×${c}`, c >= 12 ? 'Highest pitch step' : 'Pitch rises with the combo', () => sfx.correct(c))),
      btn('Almost', 'Nearly right: small typo or accent missing', () => sfx.almost()),
      btn('Wrong answer', 'A wrong answer', () => sfx.wrong()),
      btn('Bonus XP', 'Surprise bonus in review', () => sfx.bonus())),

    group('Milestones', null,
      has('welcome') ? btn('Entrance', 'Opening the app (only where the browser allows sound by itself)', () => playSfxFile('audio/sfx/welcome-1.mp3')) : null,
      btn('Step done', 'Finished words, a review session, a story, a drill or a role-play', () => sfx.goal()),
      btn('Streak', 'Daily streak popup', () => sfx.streak()),
      btn('Lesson done', 'Finished a whole lesson', () => sfx.lessonDone()),
      btn('Level up', 'Reached a new level', () => sfx.levelUp()),
      btn('Day done', 'Everything in today\'s plan is done', () => sfx.dayDone())),

    group('Tapping things', 'Pressing any button or link.',
      btn('Tap (app plays now)', has('tap') ? 'Recorded tap-1.mp3' : 'Built-in thock', () => sfx.press()),
      has('tap') ? btn('Recorded', 'audio/sfx/tap-1.mp3', () => playSfxFile('audio/sfx/tap-1.mp3'), 'Default') : null,
      btn('Built-in thock', 'Plays only if the recording can\'t load', () => builtIn.tap(), has('tap') ? 'Fallback' : 'Default'),
      btn('Word tile', 'Placing a word tile in an answer', () => sfx.tap())),

    group('Changing page', 'Turning the bottom menu. Left uses page-right too while there is no page-left file.',
      btn('Page turn right (app plays now)', 'Next page', () => sfx.spin(1)),
      btn('Page turn left (app plays now)', 'Previous page', () => sfx.spin(-1)),
      has('page-right') ? btn('Recorded', 'audio/sfx/page-right-1.mp3', () => playSfxFile('audio/sfx/page-right-1.mp3'), 'Default') : null,
      btn('Built-in two notes, right', 'Plays only if the recording can\'t load', () => builtIn.page(1), has('page-right') ? 'Fallback' : 'Default'),
      btn('Built-in two notes, left', 'Plays only if the recording can\'t load', () => builtIn.page(-1))),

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
