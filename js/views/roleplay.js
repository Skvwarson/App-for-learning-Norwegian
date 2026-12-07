// Scripted role-plays: the app plays one part, you produce the other
// (output practice + retrieval of whole conversational chunks).

import { h, clear, sfx, haptic, confetti, add } from '../ui/dom.js';
import { nextStepBlock, flushCelebrations } from '../ui/celebrate.js';
import { tappable, speakBtn, answerInput } from '../ui/components.js';
import { normalize, foldDiacritics, similarity, levenshtein } from '../core/text.js';
import { speak, stopSpeaking, preload } from '../core/speech.js';
import { addXp, unlock, createCombo } from '../core/gamify.js';
import { settings, update, getState } from '../core/store.js';
import { unitById, UNITS } from '../core/course.js';

const WILD = 'qqwildqq';
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fold = (s) => foldDiacritics(normalize(String(s).replace(/\*/g, ` ${WILD} `))).replace(/\s+/g, ' ').trim();

function orderedFuzzy(fixed, tokens) {
  let j = 0;
  for (const f of fixed) {
    while (j < tokens.length && !(tokens[j] === f || (f.length > 3 && levenshtein(tokens[j], f) <= 1))) j++;
    if (j >= tokens.length) return false;
    j++;
  }
  return true;
}

export function judgeLine(given, line, name) {
  const g = fold(given);
  if (!g) return 'wrong';
  for (const raw of line.accept) {
    const p = fold(raw.replace('{name}', name));
    if (p.includes(WILD)) {
      const re = new RegExp('^' + p.split(WILD).map((x) => escapeRe(x.trim())).join('\\s*.+?\\s*') + '$');
      if (re.test(g)) return 'correct';
      const fixed = p.split(' ').filter((t) => t && t !== WILD);
      if (orderedFuzzy(fixed, g.split(' '))) return 'almost';
    } else {
      if (g === p) return 'correct';
      if (similarity(g, p) >= 0.8) return 'almost';
    }
  }
  if (similarity(g, fold(line.model.replace('{name}', name))) >= 0.8) return 'almost';
  return 'wrong';
}

/** Say a model answer with real recordings only. Your name has no recording, so a line with
 * {name} plays the recorded parts around it and skips the name. */
async function sayModel(line) {
  const parts = line.model.split('{name}').map((x) => x.trim()).filter((x) => /\p{L}/u.test(x));
  for (const part of parts) {
    if (await speak(part, { recorded: true })) continue;
    // No recording of the whole part: try its sentences one by one ("Hei!" + "Jeg heter").
    for (const bit of part.match(/[^.!?]+[.!?]?/g) ?? []) if (/\p{L}/u.test(bit)) await speak(bit.trim(), { recorded: true });
  }
}

const RETRY_MS = 15 * 60_000;   // missed lines come back after 15 minutes
const MAX_TRIES = 3;             // after three wrong tries the answer is shown

/**
 * Hint for a model answer. Level 1: only the first letter of each word ("J__ h____ A___.").
 * Each further level spells out one more word from the start, but never more than half of them,
 * so the full answer only ever appears after three wrong tries.
 */
const mask = (w) => w.replace(/(\p{L})(\p{L}*)/u, (_, a, b) => a + '_'.repeat(b.length));
export function hintText(model, level) {
  const ws = model.split(/\s+/).filter(Boolean);
  let reveals = Math.min(Math.max(0, level - 1), maxHintLevel(model) - 1);
  return ws.map((w) => {
    if (mask(w) === w) return w;              // "I", "?" … nothing to hide
    if (reveals > 0) { reveals--; return w; }
    return mask(w);
  }).join(' ');
}
export const maxHintLevel = (model) => 1 + Math.floor(model.split(/\s+/).filter((w) => mask(w) !== w).length / 2);
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** A role-play's pending retry of missed lines: { due, lines: [line indexes] } or null. */
export const pendingRetry = (unitId) => getState().roleplays[unitId]?.retry ?? null;

export function mountRoleplay(host, unit, { onDone, embedded = false } = {}) {
  const rp = unit.roleplay;
  const name = settings().name || 'Alex';
  const chat = h('div.chat');
  const controls = h('div.rp-controls');
  add(host, h('div.stack',
    h('div.rp-head', h('div.kicker', `🎭 ${rp.title}`), h('div.small.muted', `You talk with ${rp.partner}.`)),
    chat, controls));
  const combo = createCombo();
  let alive = true, waitTimer = null;

  const bubble = (who, content, cls = '') => {
    const b = h('div.bubble', { class: `${who} ${cls}` }, content);
    add(chat, b);
    b.scrollIntoView({ block: 'end', behavior: 'smooth' });
    return b;
  };
  const themBubble = (line) => {
    const en = h('div.bubble-en.hidden', h('span', line.en));
    // Replay and EN sit outside the bubble, so they don't make it taller.
    const b = h('div.bubble.them', h('div.bubble-name', rp.partner), h('div.no', tappable(line.no, { sentence: line.no, translation: line.en, mark: false })), en);
    const row = h('div.bubble-row', b,
      h('div.bubble-side', speakBtn(line.no, { recorded: true }), h('button.link', { onclick: () => en.classList.toggle('hidden') }, 'EN')));
    add(chat, row);
    row.scrollIntoView({ block: 'end', behavior: 'smooth' });
  };

  // Which lines to play: the whole role-play, or (retry) each missed line with the line before it.
  const retry = pendingRetry(unit.id);
  let plan;
  if (retry) {
    plan = [];
    for (const k of retry.lines) {
      let c = k - 1;
      while (c >= 0 && rp.lines[c].who !== 'them') c--;
      if (c >= 0 && !plan.includes(c)) plan.push(c);
      plan.push(k);
    }
  } else plan = rp.lines.map((_, k) => k);
  const youCount = plan.filter((k) => rp.lines[k].who === 'you').length;
  let p = 0, firstTry = 0;
  const missed = [];

  // Progress is saved after every line, so leaving the step (or closing the app) and coming
  // back continues where you were. log = the bubbles shown so far, as data.
  const planKey = plan.join(',');
  let log = [];
  const save = () => update((s) => { s.roleplays[unit.id] = { ...(s.roleplays[unit.id] ?? {}), prog: { plan: planKey, p, firstTry, missed: [...missed], log } }; });
  const clearProgress = () => update((s) => { if (s.roleplays[unit.id]) delete s.roleplays[unit.id].prog; });
  const youBubble = (e) => (e.miss
    ? bubble('you', [h('div.small.bubble-miss', 'The answer was:'), h('div.no', e.model)], 'missed')
    : bubble('you', [h('div.no', e.v), e.almost ? h('div.small.bubble-fix', 'Natural: ', e.model) : null,
      e.helped ? h('div.small.bubble-miss', 'With a hint: comes back in 15 minutes') : null], e.helped ? 'hinted' : ''));

  // Your turn on line k: up to three tries, then the answer is shown and we move on.
  const yourTurn = (k) => {
    const line = rp.lines[k];
    let tries = 0, hintLevel = 0;
    const model = line.model.replace('{name}', name);
    const hint = h('div.hint');
    const fb = h('div.feedback');
    const left = h('span.small.muted.tries', `${MAX_TRIES} tries`);
    const inp = answerInput({
      placeholder: 'Type your answer…',
      onSubmit: (v) => {
        if (!v.trim()) return;
        const verdict = judgeLine(v, line, name);
        tries++;
        clear(fb);
        if (verdict !== 'wrong') {
          const helped = hintLevel > 0;
          if (tries === 1 && !helped) { firstTry++; combo.hit(); }
          sfx.correct(combo.value); haptic(10);
          // A line answered with a hint isn't recalled yet: it comes back in the 15-minute retry.
          if (helped) missed.push(k);
          const e = { v, almost: verdict === 'almost', model, helped };
          youBubble(e);
          addXp((helped ? 2 : verdict === 'correct' ? 8 : 5) * combo.multiplier(), 'roleplay');
          p++;
          log.push(e); save();
          setTimeout(step, 500);
          return;
        }
        combo.miss(); sfx.wrong(); haptic([30, 30, 30]);
        if (tries < MAX_TRIES) {
          left.textContent = `${MAX_TRIES - tries} ${MAX_TRIES - tries === 1 ? 'try' : 'tries'} left`;
          add(fb, h('div.bad', 'Not quite. Try again.'));
          return;
        }
        // Third miss: show the answer, say it, remember the line for later.
        inp.setDisabled(true);
        missed.push(k);
        const e = { miss: true, model };
        youBubble(e);
        log.push(e); p++; save(); p--;
        clear(controls);
        add(controls, h('div.small.muted.center', 'This line comes back in 15 minutes.'));
        sayModel(line).then(() => { if (alive) setTimeout(() => { p++; step(); }, 700); });
      },
    });
    const maxHint = maxHintLevel(model);
    const hintBtn = h('button.btn.ghost.small.hint-btn', {
      type: 'button',
      onclick: () => {
        hintLevel = Math.min(maxHint, hintLevel + 1);
        hint.textContent = hintText(model, hintLevel);
        hint.classList.add('no');
        hintBtn.textContent = hintLevel >= maxHint ? 'No more hints' : 'One more word';
        hintBtn.disabled = hintLevel >= maxHint;
        hintNote.hidden = false;
        inp.input.focus({ preventScroll: true });
      },
    }, '💡 Hint');
    const hintNote = h('span.small.muted', { hidden: true }, 'This line comes back in 15 minutes.');
    add(controls,
      h('div.cue', h('span.cue-label', 'You'), line.cue),
      inp.el,
      h('div.row.between', hintBtn, left),
      hint, hintNote, fb);
  };

  const step = async () => {
    if (!alive) return;
    clear(controls);
    if (p >= plan.length) return finish();
    const k = plan[p];
    const line = rp.lines[k];
    if (line.who === 'them') {
      themBubble(line);
      p++;
      log.push({ them: k }); save();
      const after = plan.slice(p).map((x) => rp.lines[x]).find((l) => l.who === 'them');
      if (after) preload(after.no);
      await speak(line.no, { recorded: true });
      if (alive) setTimeout(step, 250);
      return;
    }
    yourTurn(k);
  };

  const finish = () => {
    clearProgress();
    const pct = youCount ? firstTry / youCount : 1;
    const xp = addXp(missed.length ? 15 : 40 + firstTry * 5, 'roleplay done');
    sfx.goal();
    if (missed.length) {
      // Not done yet: the missed lines come back in 15 minutes.
      const due = Date.now() + RETRY_MS;
      update((s) => { s.roleplays[unit.id] = { ...(s.roleplays[unit.id] ?? {}), last: Date.now(), retry: { due, lines: [...missed] } }; });
      add(controls, h('div.card.center-col.stack.rp-result',
        h('div.big-emoji', '⏳'),
        h('h3', `${missed.length} ${missed.length === 1 ? 'line' : 'lines'} to practise again`),
        h('div.pill.xp', `+${xp} XP`),
        h('p', `Come back at ${clock(due)} and type ${missed.length === 1 ? 'it' : 'them'} again from memory.`),
        h('p.small.muted', 'This role-play counts as done once you get them right.'),
        h('a.btn.primary', { href: '#/' }, 'Back to Today')));
      return;
    }
    // All correct (or a retry passed): this role-play is done.
    unlock('speaker');
    update((s) => {
      const prev = s.roleplays[unit.id] ?? {};
      s.roleplays[unit.id] = { best: Math.max(prev.best ?? 0, retry ? (prev.best ?? 0) : pct), last: Date.now() };
    });
    if (pct >= 0.8) confetti(80);
    add(controls, h('div.card.center-col.stack.rp-result',
      h('div.big-emoji', retry ? '✅' : pct >= 0.8 ? '🏆' : '🙌'),
      h('h3', retry ? 'All the missed lines are right now!' : `${firstTry} of ${youCount} answers on the first try`),
      h('div.pill.xp', `+${xp} XP`),
      embedded ? null : nextStepBlock('speak'),
      h('div.row.wrap.center',
        onDone ? h('button.btn.primary', { onclick: onDone }, embedded ? 'Finish lesson ▸' : 'Done') : h('a.btn', { href: '#/speak' }, 'More role-plays'))));
    if (!embedded) flushCelebrations();
  };

  // A retry that isn't due yet: show when to come back.
  if (retry && retry.due > Date.now()) {
    const left = h('b');
    const tick = () => {
      const ms = retry.due - Date.now();
      if (ms <= 0) { clear(host); mountRoleplay(host, unit, { onDone, embedded }); return; }
      left.textContent = `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}`;
      waitTimer = setTimeout(tick, 1000);
    };
    clear(host);
    add(host, h('div.card.center-col.stack.rp-wait',
      h('div.big-emoji', '⏳'),
      h('h3', `${retry.lines.length} ${retry.lines.length === 1 ? 'line' : 'lines'} waiting for you`),
      h('p', 'Ready at ', h('b', clock(retry.due)), ' · in ', left),
      h('a.btn', { href: '#/' }, 'Back to Today')));
    tick();
    return () => { alive = false; clearTimeout(waitTimer); };
  }

  if (retry) add(chat, h('div.small.muted.center.rp-note', 'Only the lines you missed earlier, each with the line before it.'));
  // Continue a role-play you left halfway.
  const saved = getState().roleplays[unit.id]?.prog;
  if (saved && saved.plan === planKey && saved.p < plan.length) {
    ({ p, firstTry } = saved);
    missed.push(...saved.missed);
    log = saved.log;
    for (const e of log) if (e.them != null) themBubble(rp.lines[e.them]); else youBubble(e);
  }
  step();
  return () => { alive = false; clearTimeout(waitTimer); stopSpeaking(); };
}

export function roleplayView(root, { unitId }) {
  const unit = unitById(unitId);
  if (!unit) return;
  root.classList.add('focus-view');
  add(root, h('div.lesson-head', h('a.icon-btn', { href: '#/speak', 'aria-label': 'Back' }, '✕'),
    h('div.lesson-title', h('div.small.muted', `Unit ${UNITS.indexOf(unit) + 1}`), h('div.strong', unit.roleplay.title))));
  const host = h('div.lesson-body');
  add(root, host);
  return mountRoleplay(host, unit, {});
}

export function roleplayBest(unitId) { return getState().roleplays[unitId]?.best ?? null; }
