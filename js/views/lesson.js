// A unit lesson: context → words (chunks of 5) → one grammar point →
// interleaved retrieval practice → role-play → done.

import { h, clear, toast, sfx, haptic, confetti, progressBar, add } from '../ui/dom.js';
import { tappable, speakBtn, answerInput, tilesWidget, choicesWidget, diffView, genderTag } from '../ui/components.js';
import { unitById, UNITS, STEPS, STEP_LABELS, lesson, setLesson, completeLesson, cardForWord, exampleFor } from '../core/course.js';
import { rateCard, allCards } from '../core/deck.js';
import { checkAnswer, makeCloze, shuffle, words as wordsOf } from '../core/text.js';
import { speak, stopSpeaking, canSpeakNorwegian, playFile, preload, preloadAll, hasTeacher } from '../core/speech.js';
import { addXp, createCombo } from '../core/gamify.js';
import { Rating, State } from '../core/fsrs.js';
import { settings } from '../core/store.js';
import { mountRoleplay } from './roleplay.js';
import { navigate } from '../ui/router.js';
import { icon } from '../ui/icons.js';
import { nextStepBlock, flushCelebrations } from '../ui/celebrate.js';

const CHUNK = 5; // working-memory friendly chunk size

/** A slow, eased scroll that brings el to the middle of the screen. */
function glideTo(el, ms = 700) {
  const r = el.getBoundingClientRect();
  const from = scrollY, to = Math.max(0, from + r.top + r.height / 2 - innerHeight / 2);
  if (Math.abs(to - from) < 4 || matchMedia('(prefers-reduced-motion: reduce)').matches) { scrollTo(0, to); return; }
  const t0 = performance.now();
  const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
  const tick = (t) => { const k = Math.min(1, (t - t0) / ms); scrollTo(0, from + (to - from) * ease(k)); if (k < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}

export function lessonView(root, { unitId, step }) {
  const unit = unitById(unitId);
  if (!unit) { add(root, h('p', 'Unit not found.')); return; }
  const st = lesson(unitId);
  // Steps go in order: a step you haven't reached yet opens the one you're on instead.
  const reached = st.done ? STEPS.length - 1 : Math.max(0, STEPS.indexOf(st.step || 'intro'));
  const asked = step && STEPS.includes(step) ? step : st.step || 'intro';
  const cur = STEPS.indexOf(asked) > reached ? STEPS[reached] : asked;

  const idx = UNITS.indexOf(unit) + 1;
  const go = (s) => navigate(`#/lesson/${unitId}/${s}`);
  const next = () => {
    const n = STEPS[STEPS.indexOf(cur) + 1];
    if (!lesson(unitId).done && STEPS.indexOf(n) > STEPS.indexOf(lesson(unitId).step)) setLesson(unitId, { step: n });
    go(n);
  };

  root.classList.add('focus-view');
  add(root, 
    h('div.lesson-head',
      h('a.icon-btn', { href: '#/learn', 'aria-label': 'Back to course' }, '✕'),
      h('div.lesson-title', h('div.small.muted', `Unit ${idx}`, h('span.lt-step', ` · ${STEP_LABELS[cur]}`)), h('div.strong', unit.title)),
      h('div.steps', ...STEPS.filter((s) => s !== 'done').map((s) => {
        const open = STEPS.indexOf(s) <= reached;
        return h(open ? 'a.step-dot' : 'span.step-dot.locked', {
          href: open ? `#/lesson/${unitId}/${s}` : null,
          'aria-disabled': open ? null : 'true',
          class: `${s === cur ? 'active' : ''} ${STEPS.indexOf(s) < STEPS.indexOf(lesson(unitId).step) || lesson(unitId).done ? 'done' : ''}`,
          title: STEP_LABELS[s],
        }, h('span', STEP_LABELS[s]));
      }))),
  );
  const body = h('div.lesson-body');
  add(root, body);

  const views = { intro: introStep, listen: listenStep, words: wordsStep, grammar: grammarStep, practice: practiceStep, speak: speakStep, done: doneStep };
  return views[cur](body, unit, next, go);
}

// The unit's spoken title plays once per visit: not again when you come back to the start page
// from another step, only after you've left the unit and opened it again.
let announced = null;
globalThis.addEventListener?.('hashchange', () => { if (announced && !location.hash.startsWith(`#/lesson/${announced}/`)) announced = null; });

function introStep(el, unit, next) {
  // Emma announces the unit ("Unit 3"), the same voice as the dialogues.
  const no = String(UNITS.indexOf(unit) + 1).padStart(2, '0');
  const announce = () => playFile(`audio/units/u${no}.mp3`);
  if (settings().autoplay && announced !== unit.id) setTimeout(announce, 250);
  announced = unit.id;
  add(el, h('div.stack.center-col',
    h('button.unit-announce', { type: 'button', onclick: announce, 'aria-label': 'Play the unit title' },
      h('span.small.muted', `Unit ${UNITS.indexOf(unit) + 1}`), ' ', icon('wave', 16)),
    h('div.unit-badge', unit.title),
    h('h2', unit.subtitle),
    h('div.card.stack',
      h('div.kicker', 'New words'),
      h('p.lead.no', [...unit.words.slice(0, 4).map((w) => w.no), unit.words.length > 4 ? `+${unit.words.length - 4}` : null].filter(Boolean).join(' · '))),
    h('div.card.stack',
      h('div.kicker', 'Scene'),
      h('p', unit.scene)),
    h('p.small.muted', `${unit.words.length} words · 5 steps · about 12 min`),
    h('button.btn.primary.big', { onclick: next }, 'Start ▸')));
}

function listenStep(el, unit, next) {
  const speakers = [...new Set(unit.dialogue.map((d) => d[0]))];
  const pitch = (sp) => [1, 1.15, 0.9, 1.25][speakers.indexOf(sp) % 4];
  let playing = false;
  const lines = unit.dialogue.map(([sp, no, en], i) => {
    const enEl = h('div.line-en.hidden', h('span', en));
    const row = h('div.line', {
      class: `sp-${speakers.indexOf(sp) % 4}`,
      // In audio-only mode a tap reveals the line; otherwise it shows the English.
      onclick: () => (dialogue.classList.contains('audio-only') ? row.classList.toggle('peek') : enEl.classList.toggle('hidden')),
    },
      h('div.line-sp', sp),
      h('div.line-main',
        h('div.line-body', h('div', h('div.line-no.no', tappable(no, { sentence: no, translation: en, src: `course:${unit.id}`, mark: false })), enEl)),
        h('div.line-dots', h('div', '· · ·'))),
      h('div.line-actions', speakBtn(no, { pitch: pitch(sp) })));
    row.dataset.i = i;
    return row;
  });
  const playAll = h('button.btn', {
    onclick: async () => {
      if (playing) { playing = false; stopSpeaking(); playAll.textContent = '▶ Play conversation'; return; }
      playing = true; playAll.textContent = '■ Stop';
      for (let i = 0; i < unit.dialogue.length && playing; i++) {
        lines.forEach((l) => l.classList.toggle('playing', l === lines[i]));
        lines[i].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        await speak(unit.dialogue[i][1], { pitch: pitch(unit.dialogue[i][0]) });
        // A short, natural turn-taking gap: longer only when the same person keeps talking.
        if (unit.dialogue[i + 1]) await new Promise((r) => setTimeout(r, unit.dialogue[i + 1][0] === unit.dialogue[i][0] ? 350 : 220));
      }
      lines.forEach((l) => l.classList.remove('playing'));
      playing = false; playAll.textContent = '▶ Play conversation';
    },
  }, '▶ Play conversation');
  // Only playable once every line is loaded, so it starts at once and never stops halfway.
  playAll.disabled = true;
  playAll.classList.add('loading');
  preloadAll(unit.dialogue.map((d) => d[1]), (done, total) => {
    if (!playing && done < total) playAll.textContent = `Loading audio… ${done}/${total}`;
  }).then(() => {
    playAll.disabled = false;
    playAll.classList.remove('loading');
    if (!playing) playAll.textContent = '▶ Play conversation';
  });
  const showAll = h('button.btn.ghost', {
    'aria-pressed': 'false',
    onclick: () => {
      const on = showAll.getAttribute('aria-pressed') !== 'true';
      el.querySelectorAll('.line-en').forEach((e) => e.classList.toggle('hidden', !on));
      showAll.classList.toggle('on', on);
      showAll.setAttribute('aria-pressed', String(on));
    },
  }, 'English');
  const dialogue = h('div.dialogue', ...lines);
  // Listening without reading trains the ear for real conversations.
  const audioOnly = h('button.btn.ghost', {
    'aria-pressed': 'false',
    onclick: () => {
      const on = dialogue.classList.toggle('audio-only');
      audioOnly.classList.toggle('on', on);
      audioOnly.setAttribute('aria-pressed', String(on));
      lines.forEach((r) => r.classList.remove('peek'));
    },
  }, 'Audio only');
  // Play/Stop keeps a fixed width on the left; the two toggles sit on the right, so nothing jumps.
  playAll.classList.add('play-all');
  audioOnly.classList.add('small'); showAll.classList.add('small');
  add(el, h('div.stack',
    h('div.listen-bar', playAll, h('div.listen-toggles', audioOnly, showAll)),
    dialogue,
    h('div.row.end', h('button.btn.primary.big', { onclick: () => { addXp(20, 'listen'); next(); } }, 'I’ve listened ▸'))));
  return () => { playing = false; stopSpeaking(); };
}

function wordsStep(el, unit, next) {
  const chunks = [];
  for (let i = 0; i < unit.words.length; i += CHUNK) chunks.push(unit.words.slice(i, i + CHUNK));
  let ci = Math.min(lesson(unit.id).wordsDone ?? 0, chunks.length);
  const combo = createCombo();

  const render = () => {
    clear(el);
    if (ci >= chunks.length) {
      add(el, h('div.stack.center-col',
        h('div.big-emoji', '🧠'),
        h('h2', `${unit.words.length} new words & phrases`),
        h('p', 'They are now in your reviews.'),
        h('button.btn.primary.big', { onclick: next }, 'Next: grammar ▸')));
      return;
    }
    const chunk = chunks[ci];
    study(chunk);
  };

  const header = () => h('div.chunk-head',
    h('div.small.muted', `Group ${ci + 1} of ${chunks.length}`),
    progressBar((ci) / chunks.length));

  // 1) Study a small group of words with audio + example (encoding)
  const study = (chunk) => {
    chunk.forEach((w) => { cardForWord(unit, w); preload(w.no); });
    const items = chunk.map((w) => {
      const ex = exampleFor(unit, w);
      return h('div.word-card',
        h('div.row.between',
          h('div', h('span.no.word-no', w.no), ' ', genderTag(w.g)),
          speakBtn(w.no)),
        h('div.word-en', w.en),
        w.forms ? h('div.small.muted', w.forms) : null,
        ex ? h('div.word-ex', h('span.no', tappable(ex.no, { sentence: ex.no, translation: ex.en, mark: false })), h('div.small.muted', ex.en)) : null);
    });
    add(el, header(),
      h('div.words-note', h('div.nb', icon('mic', 20)), h('div', h('b', 'Say each word out loud'), h('span', 'Test comes next. Saying them now helps you speak later.'))),
      h('div.word-list', ...items),
      h('div.row.end', h('button.btn.primary.big', { onclick: () => quiz(chunk) }, 'I’m ready, test me ▸')));
    if (settings().autoplay) speak(chunk[0].no, { wait: true });
  };

  // 2) Immediate retrieval: EN → pick the Norwegian (first FSRS rating)
  const quiz = (chunk) => {
    const queue = shuffle(chunk.map((w) => ({ w, first: true })));
    const pool = unit.words;
    const ask = () => {
      clear(el);
      if (!queue.length) {
        ci++; setLesson(unit.id, { wordsDone: ci });
        sfx.goal(); haptic([10, 40, 10]);
        render();
        return;
      }
      const item = queue.shift();
      const { w } = item;
      const opts = shuffle([w, ...shuffle(pool.filter((x) => x !== w)).slice(0, 3)]);
      const fb = h('div.feedback');
      const ch = choicesWidget(opts, {
        render: (o) => o.no,
        onPick: (o, i, btn) => {
          ch.destroy();
          const ok = o === w;
          const card = cardForWord(unit, w);
          if (item.first && card.srs.state === State.New) rateCard(card.id, ok ? Rating.Good : Rating.Again, { verdict: ok ? 'correct' : 'wrong' });
          btn.classList.add(ok ? 'right' : 'wrong');
          if (!ok) {
            ch.buttons[opts.indexOf(w)].classList.add('right');
            combo.miss(); sfx.wrong(); haptic([30, 30, 30]);
            queue.push({ w, first: false }); // try again at the end of this group
            add(fb, h('div.bad', 'Not quite: ', h('b.no', w.no), ' = ', w.en));
          } else {
            combo.hit(); sfx.correct(combo.value); haptic(10);
            addXp(8 * combo.multiplier(), 'new word');
            add(fb, h('div.good', '✓ ', w.no));
          }
          speak(w.no);
          setTimeout(ask, ok ? 900 : 1900);
        },
      });
      add(el, header(),
        h('div.prompt', h('div.small.muted', 'How do you say…'), h('div.prompt-big', w.en)),
        ch.el, fb);
    };
    ask();
  };

  render();
}

function grammarStep(el, unit, next) {
  const g = unit.grammar;
  const drills = g.drills.map((d) => ({ ...d }));
  let i = 0, correct = 0;
  const area = h('div.stack');
  const runDrill = () => {
    clear(area);
    if (i >= drills.length) {
      add(area, h('div.card.center-col.stack', h('div.big-emoji', correct === drills.length ? '🌟' : '👍'),
        h('p', `${correct} of ${drills.length} right on the first try.`),
        h('button.btn.primary.big', { onclick: () => { addXp(15 + correct * 3, 'grammar'); next(); } }, 'Next: practice ▸')));
      return;
    }
    const d = drills[i];
    const fb = h('div.feedback');
    const done = (ok, shown) => {
      add(fb, ok ? h('div.good', '✓ ', h('span.no', d.a)) : h('div.bad', 'Answer: ', h('b.no', d.a)), h('div.small.muted', d.en));
      if (ok) { correct += d.firstTry === false ? 0 : 1; sfx.correct(); haptic(10); } else { sfx.wrong(); d.firstTry = false; drills.push({ ...d, firstTry: false }); }
      speak(d.a);
      const cont = h('button.btn.primary', { onclick: () => { i++; runDrill(); } }, 'Continue ▸');
      add(area, h('div.row.end', cont));
      // The keyboard closes first, then the page scrolls down so Continue is in view.
      document.activeElement?.blur?.();
      setTimeout(() => { cont.focus({ preventScroll: true }); glideTo(cont); }, 300);
    };
    const count = h('div.small.muted', `Exercise ${Math.min(i + 1, g.drills.length)} of ${g.drills.length}`);
    if (d.type === 'order') {
      const t = tilesWidget(d.tiles.map((x) => x.replace(/[.!?]+$/, '')), { shuffleFn: shuffle, onCheck: (v) => { t.disable(); done(checkAnswer(v, d.a).verdict !== 'wrong'); } });
      add(area, count,
        h('div.drill-task', 'Put the words in order to say:'),
        h('div.prompt', h('div.prompt-big', d.en)),
        h('div.small.muted', 'Tap the words one by one. Tap a placed word to send it back.'),
        t.el, fb);
    } else {
      // "Jeg ___ norsk. (å snakke)" → sentence with a highlighted gap + the hint in brackets.
      const m = d.q.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
      const sentence = m ? m[1] : d.q;
      const hintTxt = m ? m[2] : '';
      const [before, after = ''] = sentence.split('___');
      const gap = h('span.gap.drill-gap', '?');
      const many = /\s/.test(d.a.trim());
      // No autofocus: the keyboard would cover the task before you've read it.
      const inp = answerInput({
        autofocus: false,
        placeholder: many ? 'Type the missing words…' : 'Type the missing word…',
        onSubmit: (v) => { inp.setDisabled(true); done(checkAnswer(v, d.a).verdict !== 'wrong'); },
      });
      // What you type appears in the gap, so you see the whole sentence you're making.
      inp.input.addEventListener('input', () => { gap.textContent = inp.input.value.trim() || '?'; gap.classList.toggle('filled', !!inp.input.value.trim()); });
      const hintEl = !hintTxt ? null
        : /^\w+\/\w+$/.test(hintTxt) ? h('div.drill-hint', 'Choose: ', ...hintTxt.split('/').flatMap((x, k) => [k ? ' or ' : '', h('b.no', x)]))
          : h('div.drill-hint', 'Use: ', h('b.no', hintTxt));
      add(area, count,
        h('div.drill-task', many ? 'Type the missing words' : 'Type the missing word', h('span.muted', ' (only the gap, not the whole sentence)')),
        h('div.prompt',
          h('div.prompt-big.no', before, gap, after),
          hintEl,
          sentence.includes('=') ? null : h('div.small.muted', d.en)),
        inp.el, fb);
    }
  };
  add(el, h('div.stack',
    h('div.card.grammar', h('h3', g.title), h('div', { html: g.body }),
      h('div.examples', ...g.examples.map(([no, en]) => h('div.example', speakBtn(no), h('div', h('div.no', no), h('div.small.muted', en)))))),
    h('h3', 'Try it'),
    area));
  runDrill();
}

/** Interleaved retrieval practice: this unit + a few older cards. */
function practiceStep(el, unit, next) {
  const tasks = [];
  const unitWords = shuffle(unit.words);
  // Cloze from dialogue lines (context!)
  for (const w of unitWords.slice(0, 4)) {
    const ex = exampleFor(unit, w);
    const cz = ex && makeCloze(ex.no, w.no);
    if (cz) tasks.push({ type: 'cloze', cz, ex, w });
  }
  // Translate a key phrase
  for (const w of unitWords.filter((x) => wordsOf(x.no).length >= 2).slice(0, 3)) tasks.push({ type: 'produce', w });
  // Order a sentence. Grammar examples are read by the Teacher, so practice keeps one voice;
  // dialogue lines (other voices) only fill in when there are too few.
  const okLen = (no) => wordsOf(no).length >= 3 && wordsOf(no).length <= 8;
  const teacherLines = shuffle(unit.grammar.examples.filter(([no]) => okLen(no) && hasTeacher(no)));
  const lines = [...teacherLines, ...shuffle(unit.dialogue.filter(([, no]) => okLen(no)).map(([, no, en]) => [no, en]))].slice(0, 2);
  for (const [no, en] of lines) tasks.push({ type: 'tiles', no, en });
  // Listening (only words the Teacher has recorded)
  for (const w of unitWords.filter((x) => hasTeacher(x.no)).slice(4, 6)) tasks.push({ type: 'listen', w });
  // Interleaving: older cards from earlier units
  const older = shuffle(allCards().filter((c) => c.unit && c.unit < unit.id && c.srs.state === State.Review)).slice(0, 3);
  for (const c of older) tasks.push({ type: 'produce', w: { no: c.no, en: c.en, alt: c.alt }, old: true });

  // A task you get wrong comes back at the end, so practice only ends when every task is right.
  const list = shuffle(tasks);
  const total = list.length;
  let i = 0, right = 0;
  const combo = createCombo();
  const run = () => {
    clear(el);
    if (i >= list.length) {
      const pct = total ? right / total : 1;
      add(el, h('div.stack.center-col', h('div.big-emoji', pct > 0.85 ? '🔥' : '💪'),
        h('h2', `${right} / ${total} right the first time`),
        h('button.btn.primary.big', { onclick: () => { addXp(20, 'practice'); next(); } }, 'Next: conversation ▸')));
      return;
    }
    const t = list[i];
    const fb = h('div.feedback');
    const after = (ok, expected, given) => {
      if (ok) { if (!t.again) right++; combo.hit(); sfx.correct(combo.value); haptic(10); addXp(5 * combo.multiplier(), 'practice'); add(fb, h('div.good', '✓ ', h('span.no', expected))); }
      else { combo.miss(); sfx.wrong(); haptic([30, 30, 30]); add(fb, h('div.bad', 'Answer: ', diffView(given ?? '', expected)), h('div.small.muted', 'This one comes back at the end.')); list.push({ ...t, again: true }); }
      // One voice: the Teacher. Inflected forms without a recording fall back to the word itself.
      if (hasTeacher(expected)) speak(expected, { teacher: true }); else if (t.w) speak(t.w.no, { teacher: true });
      const cont = h('button.btn.primary', { onclick: () => { i++; run(); } }, 'Continue ▸');
      add(el, h('div.row.end', cont));
      setTimeout(() => cont.focus(), 30);
    };
    add(el, h('div.chunk-head', h('div.small.muted', `${Math.min(i + 1, total)} / ${total}${t.again ? ' · again' : t.old ? ' · from an earlier unit' : ''}`), progressBar(Math.min(i, total) / total),
      combo.value >= 3 ? h('div.combo', `🔥 ×${combo.value}`) : null));
    if (t.type === 'cloze') {
      const inp = answerInput({ expected: t.cz.answer, onSubmit: (v) => { inp.setDisabled(true); const r = checkAnswer(v, t.cz.answer); after(r.verdict !== 'wrong', t.cz.answer, v); } });
      add(el, h('div.prompt', h('div.small.muted', 'Fill the gap'),
        h('div.cloze.no', t.cz.before, h('span.gap', '_____'), t.cz.after),
        h('div.small.muted', `${t.ex.en} · (${t.w.en})`)), inp.el, fb);
    } else if (t.type === 'produce') {
      const inp = answerInput({ expected: t.w.no, onSubmit: (v, alts) => { inp.setDisabled(true); const best = [v, ...(alts || [])].find((x) => checkAnswer(x, t.w.no, t.w.alt).verdict !== 'wrong'); after(!!best, t.w.no, best ?? v); } });
      add(el, h('div.prompt', h('div.small.muted', 'Say it in Norwegian'), h('div.prompt-big', t.w.en)), inp.el, fb);
    } else if (t.type === 'tiles') {
      const tw = tilesWidget(t.no.replace(/[.!?]$/, '').split(/\s+/), { shuffleFn: shuffle, onCheck: (v) => { tw.disable(); after(checkAnswer(v, t.no).verdict !== 'wrong', t.no, v); } });
      add(el, h('div.prompt', h('div.small.muted', 'Build the sentence'), h('div.prompt-big', t.en)), tw.el, fb);
    } else if (t.type === 'listen') {
      const inp = answerInput({ placeholder: 'Type what you hear…', expected: t.w.no, onSubmit: (v) => { inp.setDisabled(true); after(checkAnswer(v, t.w.no, t.w.alt).verdict !== 'wrong', t.w.no, v); } });
      add(el, h('div.prompt', h('div.small.muted', 'Listen and type'), h('button.btn.big.listen-btn', { onclick: () => speak(t.w.no, { teacher: true }) }, icon('wave', 20), ' Play again')), inp.el, fb);
      setTimeout(() => speak(t.w.no, { wait: true, teacher: true }), 200);
    }
  };
  run();
}

function speakStep(el, unit, next) {
  const host = h('div');
  add(el, host);
  return mountRoleplay(host, unit, { onDone: () => next(), embedded: true });
}

function doneStep(el, unit, next, go) {
  const gained = completeLesson(unit.id);
  const i = UNITS.indexOf(unit);
  const nextUnit = UNITS[i + 1];
  if (gained) { confetti(); sfx.lessonDone(); }
  add(el, h('div.stack.center-col',
    h('div.big-emoji', '🎉'),
    h('h2', `Unit ${i + 1} complete!`),
    gained ? h('div.pill.xp', `+${gained} XP`) : null,
    h('p.lead', `You can now: ${unit.goal.charAt(0).toLowerCase() + unit.goal.slice(1)}`),
    h('p.small.muted', 'The new words come back in your reviews.'),
    nextStepBlock('lesson'),
    h('div.row.wrap.center',
      nextUnit ? h('a.btn', { href: `#/lesson/${nextUnit.id}/intro` }, `Next unit: ${nextUnit.title}`) : h('a.btn', { href: '#/speak' }, 'Role-plays'),
      h('a.btn', { href: '#/' }, 'Home'))));
  flushCelebrations();
}
