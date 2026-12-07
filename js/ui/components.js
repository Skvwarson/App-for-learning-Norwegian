// Reusable learning widgets: tappable Norwegian text with glosses, answer
// input, word tiles, multiple choice, rating buttons.

import { h, clear, modal, toast, sfx, haptic, add } from './dom.js';
import { tokenize, normalize, words, escapeHtml } from '../core/text.js';
import { speak, wordClip, speakClip } from '../core/speech.js';
import { lookup, externalLinks } from '../core/lexicon.js';
import { addCard, wordStatus, knowledgeMap, markKnown, markedKnown, previewRatings, lemmaKey } from '../core/deck.js';
import { formatDelay } from '../core/fsrs.js';
import { getGame, unlock } from '../core/gamify.js';
import { update, settings } from '../core/store.js';
import { icon } from './icons.js';

export const speakBtn = (text, opts = {}) => h('button.icon-btn.speak', {
  type: 'button', title: 'Listen', 'aria-label': 'Listen',
  onclick: (e) => { e.stopPropagation(); speak(text, opts); },
}, icon('wave', 18));

/**
 * Norwegian text where every word can be tapped for a gloss.
 * Words are coloured by what you know (comprehensible input made visible).
 */
// Characters in the course. Names aren't words to learn, so they can't be tapped.
const NAMES = new Set(['lars', 'emma', 'ingrid', 'sofie', 'jonas', 'ahmed', 'alex']);
/** A person's name: a known character, your own name, or a capitalised word mid-sentence that isn't in the glossary. */
function isName(word, sentenceStart) {
  const w = word.toLowerCase();
  if (NAMES.has(w) || w === String(settings().name || '').trim().toLowerCase()) return true;
  return !sentenceStart && /^\p{Lu}/u.test(word) && lookup(w).source === 'none';
}

export function tappable(text, { sentence = text, translation = '', src = 'reader', mark = true, onChange } = {}) {
  const map = knowledgeMap();
  const wrap = h('span.tap-text');
  let start = true;
  let prev = null; // the last word, so punctuation right after a known word turns green with it
  let wi = 0;      // word number in the sentence, to cut that word from its recording
  for (const tok of tokenize(text)) {
    if (!tok.word) {
      const [, punct, rest] = tok.t.match(/^([^\s]*)([\s\S]*)$/);
      if (prev && punct) {
        const p = h('span', { class: prev.classList.contains('w-mine') ? 'w-mine-p' : '' }, punct);
        prev.punct = p;
        add(wrap, p, rest);
      } else add(wrap, tok.t);
      if (/[.!?:«"]/.test(tok.t)) start = true;
      prev = null;
      continue;
    }
    const atStart = start;
    start = false;
    const clip = text === sentence ? wordClip(sentence, wi) : null;
    wi++;
    const name = isName(tok.t, atStart);
    const st = mark && !name ? wordStatus(tok.t, map) : null;
    const open = () => wordSheet(tok.t, {
      sentence, translation, src, name, clip,
      onChange: () => { const on = markedKnown(tok.t); el.classList.toggle('w-mine', on); el.punct?.classList.toggle('w-mine-p', on); onChange?.(); },
    });
    const el = h('span.w', {
      class: `${st ? `w-${st}` : (mark && !name ? 'w-new' : '')}${!name && markedKnown(tok.t) ? ' w-mine' : ''}`, tabindex: '0', role: 'button',
      onclick: (e) => { e.stopPropagation(); open(); },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); open(); } },
    }, tok.t);
    add(wrap, el);
    prev = el;
  }
  return wrap;
}

/** Bottom sheet with the meaning of a word + "add to deck" (sentence mining). */
export function wordSheet(word, { sentence = '', translation = '', src = 'reader', onChange, name = false, clip = null } = {}) {
  // The word in the voice of the person who said the sentence (cut from their recording);
  // otherwise the Teacher's recording. Never the device's synthetic voice.
  const sayWord = () => speakClip(clip).then((ok) => ok || speak(word, { teacher: true }))
    .then((ok) => ok || (!name && speak(lookup(word).lemma, { teacher: true })));
  sayWord();
  const sayBtn = h('button.icon-btn.speak', { type: 'button', title: 'Listen', 'aria-label': 'Listen', onclick: sayWord }, icon('wave', 18));
  const context = sentence && sentence !== word ? h('div.sheet-context', h('span.muted.small', 'Context: '), h('span.no', sentence)) : null;
  if (name) {
    // A person's name: same sheet as a word, but nothing to learn, so no "add to deck".
    modal(h('div.sheet.stack',
      h('div.row.between', h('div', h('div.sheet-word', word)), sayBtn),
      h('div.sheet-gloss', 'A name'),
      context), { cls: 'bottom' });
    return;
  }
  const info = lookup(word);
  const lemmaDisplay = info.no || info.lemma;
  const meaning = h('input.input', { value: info.en, placeholder: 'Write the meaning in your own words', 'aria-label': 'Meaning' });
  const formNo = h('input.input', { value: info.source === 'none' ? word.toLowerCase() : lemmaDisplay, 'aria-label': 'Norwegian form to learn' });
  const mine = markedKnown(word);
  let m;
  const body = h('div.sheet.stack',
    h('div.row.between',
      h('div', h('div.sheet-word', word), info.lemma !== word.toLowerCase() && info.source !== 'none' ? h('div.muted.small', `→ ${lemmaDisplay}`) : null),
      sayBtn),
    info.en ? h('div.sheet-gloss', info.en) : h('div.muted', 'Not in the built-in glossary. Look it up below and write the meaning yourself.'),
    context,
    info.card
      ? h('div.pill.ok', `✓ In your deck · ${info.card.srs.state === 2 ? 'known' : 'learning'}`)
      : h('div.stack.tight',
        h('label.small.muted', 'Learn as'), formNo,
        h('label.small.muted', 'Meaning'), meaning,
        h('button.btn.primary.big', {
          onclick: () => {
            if (!formNo.value.trim()) return;
            if (mine) markKnown(info.lemma, false);
            const { created } = addCard({
              no: formNo.value.trim(), en: meaning.value.trim(), g: info.g,
              ex: sentence && sentence !== word ? { no: sentence, en: translation } : null, src,
            });
            if (created) {
              update((s) => { s.game ??= {}; s.game.mined = (s.game.mined || 0) + 1; });
              if ((getGame().mined || 0) >= 10) unlock('miner');
              toast(`Added “${formNo.value.trim()}”.`, { icon: '➕' });
              sfx.tap(); haptic(8);
            } else toast('Already in your deck.');
            m.close(); onChange?.();
          },
        }, '＋ Add to my deck')),
    h('div.row.wrap',
      h('button.btn.small', {
        class: mine ? 'unknow-btn' : 'know-btn',
        onclick: () => { markKnown(info.lemma, !mine); m.close(); onChange?.(); },
      }, mine ? 'Mark as not known' : '✓ I already know this'),
      h('a.btn.ghost.small', { href: externalLinks(sentence || word).translate, target: '_blank', rel: 'noopener' }, 'Translate ↗')),
  );
  m = modal(body, { cls: 'bottom' });
}

/** Text input for typed answers (with æ ø å keys). onSubmit(value) */
export function answerInput({ placeholder = 'Type in Norwegian…', onSubmit, autofocus = true } = {}) {
  const input = h('input.input.answer', {
    placeholder, autocomplete: 'off', autocapitalize: 'off', spellcheck: false, lang: 'nb',
    onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); } },
  });
  const submit = () => onSubmit?.(input.value, []);
  const letters = h('div.letters', ...['æ', 'ø', 'å'].map((c) => h('button.key', {
    type: 'button', tabindex: '-1',
    onmousedown: (e) => e.preventDefault(),
    onclick: () => { const p = input.selectionStart ?? input.value.length; input.value = input.value.slice(0, p) + c + input.value.slice(input.selectionEnd ?? p); input.focus(); input.setSelectionRange(p + 1, p + 1); },
  }, c)));
  const el = h('div.answer-row', input, h('button.btn.primary', { type: 'button', onclick: submit }, 'Check'));
  if (autofocus) {
    // Focus as soon as the caller has inserted the field, still inside the tap that led here,
    // so phones open the keyboard (iOS ignores focus() from a timer). The timer is a fallback.
    queueMicrotask(() => { if (input.isConnected) input.focus({ preventScroll: true }); });
    setTimeout(() => { if (input.isConnected && !input.disabled && document.activeElement !== input) input.focus({ preventScroll: true }); }, 60);
  }
  return { el: h('div.stack.tight', el, letters), input, setDisabled: (d) => { input.disabled = d; el.querySelectorAll('button').forEach((b) => (b.disabled = d)); } };
}

/** Word-order tiles. onCheck(string) */
export function tilesWidget(tilesIn, { onCheck, shuffleFn } = {}) {
  const tiles = shuffleFn ? shuffleFn(tilesIn) : tilesIn;
  const answer = h('div.tile-answer', { 'aria-label': 'Your sentence' });
  const pool = h('div.tile-pool');
  const chosen = [];
  const render = () => {
    clear(answer); clear(pool);
    chosen.forEach((i, pos) => add(answer, h('button.tile.in', { type: 'button', onclick: () => { chosen.splice(pos, 1); sfx.tap(); render(); } }, tiles[i])));
    tiles.forEach((t, i) => { if (!chosen.includes(i)) add(pool, h('button.tile', { type: 'button', onclick: () => { chosen.push(i); sfx.tap(); render(); } }, t)); });
    if (!chosen.length) add(answer, h('span.muted.small', 'Tap the words in the right order'));
  };
  render();
  const check = h('button.btn.primary', { type: 'button', onclick: () => onCheck?.(chosen.map((i) => tiles[i]).join(' ')) }, 'Check');
  return { el: h('div.stack', answer, pool, h('div.row.end', check)), disable: () => { check.disabled = true; answer.querySelectorAll('button').forEach((b) => (b.disabled = true)); pool.querySelectorAll('button').forEach((b) => (b.disabled = true)); } };
}

/** Multiple choice. onPick(option, index) */
export function choicesWidget(options, { onPick, render = (o) => o } = {}) {
  const el = h('div.choices');
  const buttons = options.map((o, i) => h('button.choice', {
    type: 'button',
    onclick: () => { buttons.forEach((b) => (b.disabled = true)); onPick?.(o, i, buttons[i]); },
  }, h('span.choice-key', String(i + 1)), h('span', render(o))));
  add(el, ...buttons);
  const key = (e) => { const n = Number(e.key); if (n >= 1 && n <= options.length && !buttons[n - 1].disabled) { buttons[n - 1].click(); } };
  document.addEventListener('keydown', key);
  return { el, buttons, destroy: () => document.removeEventListener('keydown', key) };
}

/** Again / Hard / Good / Easy buttons showing the next interval. onRate(rating) */
export function ratingBar(card, { suggested = 0, onRate, now = Date.now() } = {}) {
  const p = previewRatings(card, now);
  const labels = { 1: 'Again', 2: 'Hard', 3: 'Good', 4: 'Easy' };
  const el = h('div.rate-bar');
  for (const g of [1, 2, 3, 4]) {
    add(el, h('button.rate', {
      type: 'button', class: `r${g}${g === suggested ? ' suggested' : ''}`,
      onclick: () => onRate(g),
    }, h('span.rate-label', labels[g]), h('span.rate-ivl', formatDelay(p[g].delayMs)), h('span.rate-key', String(g))));
  }
  return el;
}

/** Word-level diff: highlights words that differ from the expected answer. */
export function diffView(given, expected) {
  const a = normalize(given).split(' ').filter(Boolean);
  const bRaw = String(expected).split('|')[0].replace(/[()]/g, '').split(/\s+/).filter(Boolean);
  const b = bRaw.map((w) => normalize(w));
  const dp = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const keep = new Set();
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) { keep.add(j); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
  }
  return h('span.diff', ...bRaw.map((w, j) => [h('span', { class: keep.has(j) ? 'same' : 'changed' }, w), ' ']));
}

export function genderTag(g) {
  return g ? h('span.gender', { class: `g-${g}` }, g) : null;
}

export function posHint(card) {
  const bits = [];
  if (card.pos && !['phrase', 'word'].includes(card.pos)) bits.push(card.pos);
  if (card.g) bits.push(`${card.g}-word`);
  return bits.join(' · ');
}

export function htmlSafe(s) { return escapeHtml(s); }
export { words, lemmaKey };

/** What goes inside a round avatar: your photo, else your initial, else a person icon. */
export function avatarFace({ name = '', photo = '' } = {}, iconSize = 18) {
  if (photo) return h('img', { src: photo, alt: '' });
  return name ? h('span', name.charAt(0).toUpperCase()) : icon('user', iconSize);
}

/**
 * Picked image → a round preview you can drag (move) and pinch or slide (zoom), exactly as the
 * avatar will look. Save → a small square JPEG data URL (`size` px); Cancel → null.
 */
export function editPhoto(file, size = 256) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file could not be read as a photo.')); };
    img.onload = () => {
      const S = 260;                                              // stage size in CSS px
      const cover = S / Math.min(img.naturalWidth, img.naturalHeight);
      let zoom = 1, x = 0, y = 0;                                 // x, y: image centre offset from stage centre
      const pic = h('img.crop-img', { src: url, alt: '', draggable: false });
      const stage = h('div.crop-stage', { style: { width: `${S}px`, height: `${S}px` } }, pic, h('div.crop-ring'));
      const clamp = () => {
        const w = img.naturalWidth * cover * zoom, hh = img.naturalHeight * cover * zoom;
        x = Math.max(-(w - S) / 2, Math.min((w - S) / 2, x));
        y = Math.max(-(hh - S) / 2, Math.min((hh - S) / 2, y));
      };
      const draw = () => {
        clamp();
        pic.style.width = `${img.naturalWidth * cover}px`;
        pic.style.height = `${img.naturalHeight * cover}px`;
        pic.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px) scale(${zoom})`;
      };
      const slider = h('input.crop-zoom', {
        type: 'range', min: 1, max: 4, step: 0.01, value: 1, 'aria-label': 'Zoom',
        oninput: (e) => { zoom = Number(e.target.value); draw(); },
      });
      // One finger drags, two fingers pinch.
      const pts = new Map();
      let pinch = null;
      stage.addEventListener('pointerdown', (e) => { stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); pinch = null; });
      stage.addEventListener('pointermove', (e) => {
        if (!pts.has(e.pointerId)) return;
        const [px, py] = pts.get(e.pointerId);
        pts.set(e.pointerId, [e.clientX, e.clientY]);
        if (pts.size === 1) { x += e.clientX - px; y += e.clientY - py; }
        else if (pts.size === 2) {
          const [a, b] = [...pts.values()];
          const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
          if (pinch) { zoom = Math.max(1, Math.min(4, zoom * d / pinch)); slider.value = zoom; }
          pinch = d;
        }
        draw();
      });
      const up = (e) => { pts.delete(e.pointerId); pinch = null; };
      stage.addEventListener('pointerup', up);
      stage.addEventListener('pointercancel', up);
      stage.addEventListener('wheel', (e) => { e.preventDefault(); zoom = Math.max(1, Math.min(4, zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08))); slider.value = zoom; draw(); }, { passive: false });

      let answered = false;
      const finish = (v) => { if (answered) return; answered = true; URL.revokeObjectURL(url); resolve(v); m.close(); };
      const save = () => {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const ctx = c.getContext('2d');
        const k = size / S;
        ctx.imageSmoothingQuality = 'high';
        ctx.translate(size / 2 + x * k, size / 2 + y * k);
        ctx.scale(cover * zoom * k, cover * zoom * k);
        ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
        finish(c.toDataURL('image/jpeg', 0.85));
      };
      const m = modal(h('div.stack.crop',
        h('h3', 'Position your photo'),
        h('p.small.muted', 'Drag to move. Pinch or use the slider to zoom.'),
        stage,
        h('div.crop-zoom-row', h('span.small.muted', '−'), slider, h('span.small.muted', '+')),
        h('div.row.end',
          h('button.btn.ghost', { type: 'button', onclick: () => finish(null) }, 'Cancel'),
          h('button.btn.primary', { type: 'button', onclick: save }, 'Use photo'))),
      { onClose: () => { if (!answered) { answered = true; URL.revokeObjectURL(url); resolve(null); } } });
      draw();
    };
    img.src = url;
  });
}
