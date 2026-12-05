// Settings: the few things people actually change, plus backup. Learning
// tweaks sit folded away under "Advanced".

import { h, toast, download, confirmModal, add, clear, sfx, SOUND_CHOICES, playSound, soundChoice } from '../ui/dom.js';
import { settings, update, exportData, importData, resetAll } from '../core/store.js';
import { voicesReady, voiceStatus, deviceTip, speak, applyVolume } from '../core/speech.js';
import { APP_VERSION } from '../core/version.js';
import { openPlanModal } from './onboarding.js';
import { navigate } from '../ui/router.js';
import { startTour } from '../ui/tour.js';
import { account, cloudConfigured, resetCloud, saveGateTime, friendlyError } from '../core/cloud.js';
import { gateEnabled, isOwner, opensAt, gateStatus, nextNoon, setLocalOpensAt } from '../core/gate.js';
import { when } from './lock.js';
import { avatarFace, editPhoto } from '../ui/components.js';

const TEST_SENTENCE = 'Hei! Vi sees i morgen.';

export function settingsView(root) {
  const s = settings();
  const acct = account();
  const set = (k, v) => update((st) => { st.settings[k] = v; });
  const field = (label, control, help) => h('label.field', h('span.field-label', label), control, help ? h('span.small.muted', help) : null);
  const toggle = (k, label) => h('label.toggle-row', h('span', label), h('input.switch', { type: 'checkbox', checked: !!s[k], onchange: (e) => set(k, e.target.checked) }));
  const num = (k, min, max, step = 1) => h('input.input', { type: 'number', min, max, step, value: s[k], onchange: (e) => set(k, Math.max(min, Math.min(max, Number(e.target.value) || s[k]))) });

  const applyTheme = (t) => {
    set('theme', t);
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  };
  const themeSeg = h('div.segmented', ...[['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => h('button', {
    type: 'button', class: (s.theme || 'auto') === v ? 'on' : '',
    onclick: (e) => { applyTheme(v); themeSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); },
  }, l)));

  const voiceLine = h('div.small');
  const renderVoice = () => {
    const st = voiceStatus();
    add(clear(voiceLine), st.ok
      ? h('span', 'Voice: ', h('b', st.label))
      : h('span', h('b', st.label), h('br'), h('span.muted', deviceTip())));
  };
  renderVoice();
  voicesReady().then(renderVoice);

  const fileIn = h('input', {
    type: 'file', accept: 'application/json,.json', hidden: true,
    onchange: async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { importData(await f.text()); toast('Backup restored.', { icon: '✅' }); navigate('#/'); } catch (err) { toast(err.message, { kind: 'warn' }); }
    },
  });
  const retLabel = h('b', `${Math.round(s.retention * 100)}%`);
  const volLabel = h('b', `${Math.round((s.volume ?? 1) * 100)}%`);
  const fxLabel = h('b', `${Math.round((s.sfxVolume ?? 0.7) * 100)}%`);
  // Profile photo: cropped to a square and shrunk to 256 px, kept with your settings.
  const photoPreview = h('div.photo-preview');
  const photoRemove = h('button.btn.ghost.small', { type: 'button', onclick: () => { set('photo', ''); drawPhoto(); } }, 'Remove');
  const photoBtn = h('button.btn.small', { type: 'button', onclick: () => photoIn.click() });
  const drawPhoto = () => {
    add(clear(photoPreview), avatarFace(settings(), 26));
    photoRemove.hidden = !settings().photo;
    photoBtn.textContent = settings().photo ? 'Change photo' : 'Upload photo';
  };
  const photoIn = h('input', {
    type: 'file', accept: 'image/*', hidden: true,
    onchange: async (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      try { const photo = await editPhoto(f); if (photo) { set('photo', photo); drawPhoto(); } } catch (err) { toast(err.message, { kind: 'warn' }); }
    },
  });
  drawPhoto();
  let previewDir = 1; // page-change previews alternate right / left

  add(root, h('div.stack.settings',
    h('a.back-link.sticky-back', { href: '#/me' }, '‹ Me'),
    h('div.page-head', h('h1', 'Settings')),
    gateEnabled() && isOwner() ? gateCard() : null,
    h('div.card.stack',
      field('Your name', h('input.input', { value: s.name, onchange: (e) => { set('name', e.target.value.trim()); drawPhoto(); } })),
      h('div.field', h('span.field-label', 'Photo'),
        h('div.photo-row', photoPreview,
          photoBtn,
          photoRemove, photoIn)),
      field('Appearance', themeSeg),
      h('button.btn.ghost', { type: 'button', onclick: openPlanModal }, 'Daily reminder'),
      h('button.btn.ghost', { type: 'button', onclick: () => { navigate('#/'); setTimeout(() => startTour(), 450); } }, 'Show the tutorial again')),
    h('div.card.stack',
      h('div.kicker', 'Sound'),
      voiceLine,
      field(h('span', 'Volume ', volLabel), h('input.volume', {
        id: 'volume', type: 'range', min: 0, max: 1, step: 0.05, value: s.volume ?? 1,
        oninput: (e) => { volLabel.textContent = `${Math.round(e.target.value * 100)}%`; update((st) => { st.settings.volume = Number(e.target.value); }); applyVolume(); },
        onchange: () => sfx.correct(),
      }), 'For everything in the app: voices and sounds.'),
      field('Speaking speed', h('input', { id: 'voice-rate', type: 'range', min: 0.6, max: 1.1, step: 0.05, value: s.ttsRate, onchange: (e) => set('ttsRate', Number(e.target.value)) })),
      h('button.btn', { type: 'button', onclick: () => speak(TEST_SENTENCE) }, '▶ Test voice'),
      toggle('autoplay', 'Play Norwegian automatically'),
      toggle('sound', 'Sound effects'),
      field(h('span', 'Effects volume ', fxLabel), h('input.volume', {
        id: 'sfx-volume', type: 'range', min: 0, max: 1, step: 0.05, value: s.sfxVolume ?? 0.7,
        oninput: (e) => { fxLabel.textContent = `${Math.round(e.target.value * 100)}%`; update((st) => { st.settings.sfxVolume = Number(e.target.value); }); applyVolume(); },
        onchange: () => playSound('tap', settings().tapSound),
      }), 'Taps, page changes and answer sounds, on top of the volume above.'),
      ...[['tap', 'tapSound', 'Tapping things'], ['nav', 'navSound', 'Changing page']].map(([kind, key, label]) => {
        const seg = h('div.segmented.sound-pick', ...SOUND_CHOICES[kind].map(([id, name]) => h('button', {
          type: 'button', class: soundChoice(kind, s[key]) === id ? 'on' : '', 'data-quiet': '',
          onclick: (e) => { set(key, id); seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === e.currentTarget)); playSound(kind, id, previewDir = -previewDir); },
        }, name)));
        return field(label, seg);
      }),
      toggle('haptics', 'Vibration')),
    h('details.card.advanced',
      h('summary', h('b', 'Advanced')),
      h('div.stack',
        field('New words per day', num('newPerDay', 1, 60), 'Default 15.'),
        field('Max reviews per day', num('maxReviews', 20, 1000, 10)),
        field(h('span', 'Target recall ', retLabel), h('input', { type: 'range', min: 0.8, max: 0.95, step: 0.01, value: s.retention, oninput: (e) => { retLabel.textContent = `${Math.round(e.target.value * 100)}%`; }, onchange: (e) => set('retention', Number(e.target.value)) }), 'Higher = more reviews. Default 90%.'),
        field('Exercise style', h('select.input', { onchange: (e) => set('reviewMode', e.target.value) },
          h('option', { value: 'adaptive', selected: s.reviewMode === 'adaptive' }, 'Adaptive (recommended)'),
          h('option', { value: 'production', selected: s.reviewMode === 'production' }, 'Always type Norwegian (hardest)'),
          h('option', { value: 'recognition', selected: s.reviewMode === 'recognition' }, 'Multiple choice only (easiest)'))),
        toggle('autoAdvance', 'Move on automatically after a correct answer'))),
    h('div.card.stack',
      h('div.kicker', 'Your data'),
      h('p.small.muted', acct
        ? h('span', 'Progress is saved on this device and synced to your account (', h('a', { href: '#/account' }, acct.email), ').')
        : cloudConfigured()
          ? h('span', 'Progress is saved on this device. ', h('a', { href: '#/account' }, 'Sign in'), ' to have it on all your devices, or move it with a backup.')
          : 'Progress is saved on this device. A backup moves it to another one.'),
      h('div.row.wrap',
        h('button.btn', { type: 'button', onclick: () => download(`norsk-backup-${new Date().toISOString().slice(0, 10)}.json`, exportData(), 'application/json') }, 'Download backup'),
        h('button.btn', { type: 'button', onclick: () => fileIn.click() }, 'Restore backup'), fileIn),
      h('button.btn.ghost.danger', { type: 'button', onclick: async () => {
        const where = acct ? 'on this device AND in your account' : 'on this device';
        if (!(await confirmModal(`Delete ALL progress ${where}? This cannot be undone.`, { ok: 'Delete everything', danger: true }))) return;
        resetAll();
        if (acct) { try { await resetCloud(); } catch (e) { toast('Couldn’t reset your account copy. Try again when online.', { kind: 'warn' }); return; } }
        location.hash = '#/'; location.reload();
      } }, 'Reset everything')),
    h('p.small.muted.center', `Norsk Nå · version ${APP_VERSION}`)));
}

// Only the owner sees this: when the app opens for everyone else.
const two = (n) => String(n).padStart(2, '0');
const localInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`; };
function gateCard() {
  const line = h('p.small');
  const msg = h('p.small.acct-msg', { role: 'status' });
  const input = h('input.input#gate-time', { type: 'datetime-local', value: localInput(opensAt()) });
  const draw = () => {
    const st = gateStatus();
    line.textContent = st.known
      ? (Date.now() >= opensAt() ? `Open for everyone signed in since ${when(opensAt())}.` : `Opens for everyone ${when(opensAt())}.`)
      : `No time set yet, so others see next day at 12:00 (${when(opensAt())}).`;
  };
  const save = async (ms, btn) => {
    if (!Number.isFinite(ms)) { msg.textContent = 'Pick a date and time first.'; msg.className = 'small acct-msg bad'; return; }
    btn.disabled = true; msg.textContent = 'Saving…'; msg.className = 'small acct-msg';
    try {
      await saveGateTime(ms);
      setLocalOpensAt(ms);
      input.value = localInput(ms);
      msg.textContent = 'Saved. Everyone’s lock screen now shows this time.'; msg.className = 'small acct-msg good';
      draw();
    } catch (e) {
      msg.textContent = `Couldn’t save: ${friendlyError(e)}`; msg.className = 'small acct-msg bad';
    } finally { btn.disabled = false; }
  };
  draw();
  const saveBtn = h('button.btn.primary', { type: 'button', onclick: () => save(input.value ? new Date(input.value).getTime() : NaN, saveBtn) }, 'Save');
  const noonBtn = h('button.btn', { type: 'button', onclick: () => save(nextNoon(), noonBtn) }, 'Next day at 12:00');
  return h('div.card.stack.gate-card',
    h('div.kicker', 'Opening time'),
    h('p.small.muted', 'Only you can use the app until then. Everyone else sees a countdown. After it, every signed-in account can use the app.'),
    line,
    h('label.field', h('span.field-label', 'Opens at (your local time)'), h('div.gate-time-row', input, saveBtn)),
    noonBtn,
    msg);
}
