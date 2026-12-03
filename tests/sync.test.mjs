// Merging progress between devices (accounts) and friends' race cards.
// Run with: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeStates, sameProgress, forUpload, canonical } from '../js/core/sync.js';
import { friendFromCard } from '../js/core/social.js';
import { dayKey } from '../js/core/store.js';

const card = (id, last, reps, extra = {}) => ({ id, no: id, en: id, created: 1, seen: last ? 1 : 0, srs: { state: reps ? 2 : 0, due: last + 1000, s: reps, d: 5, step: 0, reps, lapses: 0, last }, ...extra });
const base = (over = {}) => ({
  version: 1, createdAt: 100, updatedAt: 0, settingsAt: 0, deleted: {},
  cards: {}, known: {}, lessons: {}, stories: {}, roleplays: {}, stats: { days: {} }, log: [],
  settings: { name: '', volume: 1, voiceURI: '' },
  game: { xp: 0, xpDays: {}, frozen: {}, achievements: {}, missions: {}, bestCombo: 0, onboarded: false },
  ...over,
});

test('per card the most recently reviewed copy wins; new cards from both sides are kept', () => {
  const phone = base({ cards: { a: card('a', 500, 3), b: card('b', 100, 1) } });
  const pc = base({ cards: { a: card('a', 200, 5), c: card('c', 300, 1) } });
  const m = mergeStates(phone, pc);
  assert.deepEqual(Object.keys(m.cards).sort(), ['a', 'b', 'c']);
  assert.equal(m.cards.a.srs.last, 500);
  assert.equal(m.cards.a.srs.reps, 3);
  assert.deepEqual(mergeStates(pc, phone).cards.a, m.cards.a, 'same answer either way round');
});

test('a deleted card stays deleted unless it was studied after', () => {
  const a = base({ cards: {}, deleted: { x: 1000, y: 1000 } });
  const b = base({ cards: { x: card('x', 900, 2), y: card('y', 1500, 2) } });
  const m = mergeStates(a, b);
  assert.equal(m.cards.x, undefined);
  assert.ok(m.cards.y);
});

test('days, words, lessons and achievements are combined; nothing is lost', () => {
  const a = base({
    known: { hei: true },
    lessons: { u01: { step: 'done', done: true, completedAt: 50, wordsDone: 10 }, u02: { step: 'words', done: false } },
    stats: { days: { '2026-12-01': { reviews: 10, correct: 8, lessons: 1 } } },
    log: [['a', 1, 3, '', 0], ['a', 3, 3, '', 0]],
    stories: { s1: { read: 2, last: 10 } },
  });
  const b = base({
    known: { takk: true },
    lessons: { u02: { step: 'practice', done: false }, u03: { step: 'intro', done: false } },
    stats: { days: { '2026-12-01': { reviews: 4, correct: 4 }, '2026-12-02': { reviews: 5 } } },
    log: [['a', 1, 3, '', 0], ['b', 2, 4, '', 0]],
    stories: { s1: { read: 1, last: 20 } },
  });
  const m = mergeStates(a, b);
  assert.deepEqual(Object.keys(m.known).sort(), ['hei', 'takk']);
  assert.equal(m.lessons.u01.done, true);
  assert.equal(m.lessons.u02.step, 'practice');
  assert.ok(m.lessons.u03);
  assert.deepEqual(m.stats.days['2026-12-01'], { reviews: 10, correct: 8, lessons: 1 });
  assert.equal(m.stats.days['2026-12-02'].reviews, 5);
  assert.deepEqual(m.log.map((e) => e[1]), [1, 2, 3], 'logs joined without duplicates, in time order');
  assert.deepEqual(m.stories.s1, { read: 2, last: 20 });
});

test('XP: the bigger total, plus any day the other device earned more', () => {
  const pc = base({ game: { ...base().game, xp: 1000, xpDays: { d1: 600, d2: 400 } } });
  const phone = base({ game: { ...base().game, xp: 50, xpDays: { d3: 50 } } });
  const m = mergeStates(pc, phone);
  assert.equal(m.game.xp, 1050);
  assert.deepEqual(m.game.xpDays, { d1: 600, d2: 400, d3: 50 });
  assert.equal(mergeStates(m, m).game.xp, 1050, 'merging again changes nothing');
  assert.equal(mergeStates(phone, m).game.xp, 1050);
});

test('settings: the newest change wins, but voice and volume stay per device', () => {
  const phone = base({ settingsAt: 10, settings: { name: 'Old', volume: 0.3, voiceURI: 'nora' } });
  const pc = base({ settingsAt: 20, settings: { name: 'Jan', volume: 1, voiceURI: 'Microsoft Finn' } });
  const m = mergeStates(phone, pc);
  assert.equal(m.settings.name, 'Jan');
  assert.equal(m.settings.volume, 0.3);
  assert.equal(m.settings.voiceURI, 'nora');
});

test('a fresh device signing in takes the account’s progress and stays onboarded', () => {
  const fresh = base();
  const acct = base({ updatedAt: 99, settingsAt: 5, settings: { name: 'Jan' }, game: { ...base().game, onboarded: true, toured: true, xp: 300 } });
  const m = mergeStates(fresh, acct);
  assert.equal(m.settings.name, 'Jan');
  assert.equal(m.game.onboarded, true);
  assert.equal(m.game.toured, true);
  assert.equal(m.game.xp, 300);
  assert.ok(sameProgress(mergeStates(m, acct), m), 'stable after one merge');
});

test('sameProgress ignores key order and save time', () => {
  assert.ok(sameProgress({ a: 1, b: { c: 2, d: 3 }, updatedAt: 1 }, { b: { d: 3, c: 2 }, a: 1, updatedAt: 2 }));
  assert.ok(!sameProgress({ a: 1 }, { a: 2 }));
  assert.equal(canonical({ b: 1, a: [2, { y: 1, x: 2 }] }), '{"a":[2,{"x":2,"y":1}],"b":1}');
});

test('the upload fits in one cloud document', () => {
  const log = Array.from({ length: 6000 }, (_, i) => [`card-${i}`, i, 3, 'correct', 1234]);
  const s = base({ log });
  const json = forUpload(s, 100_000);
  assert.ok(json.length <= 100_000);
  const back = JSON.parse(json);
  assert.equal(back.log.at(-1)[1], 5999, 'keeps the newest reviews');
});

test('a friend’s race card lines up with today and ignores a run-out streak', () => {
  const now = Date.parse('2026-12-02T12:00:00');
  const today = dayKey(now), yday = dayKey(now - 86400_000);
  const f = friendFromCard({ uid: 'u2', name: 'Kari', xpDays: { [today]: 40, [yday]: 60, '2026-11-01': 999 }, streak: 4, streakDay: yday, wordsKnown: 120, level: 3 }, now);
  assert.equal(f.name, 'Kari');
  assert.equal(f.week.length, 7);
  assert.equal(f.week[6], 40);
  assert.equal(f.week[5], 60);
  assert.equal(f.xpWeek, 100);
  assert.equal(f.streak, 4);
  const old = friendFromCard({ uid: 'u2', streak: 9, streakDay: dayKey(now - 3 * 86400_000) }, now);
  assert.equal(old.streak, 0);
  assert.equal(old.name, 'Friend');
});
