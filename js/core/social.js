// The race between friends. Builds a comparable snapshot of each player.
// Every account of this small app sees every other: your race card is published to
// the account backend (cloud.js) and friends' cards come back through friendSnapshots().
// Signed out, or before a friend has joined, the race shows you and a waiting spot.

import { getState, settings, dayKey } from './store.js';
import { levelInfo, streak, activity, getGame } from './gamify.js';
import { knowledgeMap } from './deck.js';
import { UNITS, lesson } from './course.js';
import { cachedFriends } from './cloud.js';

const DAY = 86400_000;

/** Your own stats in the shape every player shares. */
export function mySnapshot(now = Date.now()) {
  const week = activity(7, now).map((d) => d.xp);
  const known = [...knowledgeMap().values()].filter((v) => v === 'known').length;
  const doneUnits = UNITS.filter((u) => lesson(u.id).done);
  const lv = levelInfo();
  return {
    id: 'me',
    name: settings().name || 'You',
    you: true,
    xpTotal: lv.xp,
    level: lv.level,
    levelTitle: lv.title,
    streak: streak(now),
    week,
    xpWeek: week.reduce((a, b) => a + b, 0),
    wordsKnown: known,
    unitsDone: doneUnits.length,
    lastUnit: doneUnits[doneUnits.length - 1]?.title ?? null,
    bestCombo: getGame().bestCombo || 0,
    lastActive: Math.max(0, ...getState().log.slice(-1).map((l) => l[1])),
  };
}

/** Your race card as friends see it. XP is sent per day, so their screens line the week up with their own today. */
export function publicSnapshot(now = Date.now()) {
  const me = mySnapshot(now);
  const xpDays = {};
  const days = getGame().xpDays || {};
  const today = dayKey(now), t = getState().stats.days[today];
  // The last day the streak counts through: today once you've studied, else yesterday.
  const studiedToday = (days[today] || 0) > 0 || (t?.reviews || 0) > 0 || (t?.lessons || 0) > 0;
  for (let i = 0; i < 14; i++) { const k = dayKey(now - i * DAY); if (days[k]) xpDays[k] = days[k]; }
  return {
    name: (me.name === 'You' ? '' : me.name).slice(0, 30),
    xpTotal: me.xpTotal, level: me.level, levelTitle: me.levelTitle,
    streak: me.streak, streakDay: studiedToday ? today : dayKey(now - DAY), xpDays,
    wordsKnown: me.wordsKnown, unitsDone: me.unitsDone, lastUnit: me.lastUnit,
    bestCombo: me.bestCombo, lastActive: me.lastActive,
  };
}

const num = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0);

/** A friend's published card in the same shape as mySnapshot(), as of now. */
export function friendFromCard(card, now = Date.now()) {
  const days = card.xpDays && typeof card.xpDays === 'object' ? card.xpDays : {};
  const week = Array.from({ length: 7 }, (_, i) => num(days[dayKey(now - (6 - i) * DAY)]));
  // A streak is still alive if it reached today or yesterday; older than that it has run out.
  const alive = typeof card.streakDay === 'string' && card.streakDay >= dayKey(now - DAY);
  return {
    id: card.uid,
    name: String(card.name || '').trim().slice(0, 30) || 'Friend',
    you: false,
    xpTotal: num(card.xpTotal),
    level: num(card.level) || 1,
    levelTitle: String(card.levelTitle || ''),
    streak: alive ? num(card.streak) : 0,
    week,
    xpWeek: week.reduce((a, b) => a + b, 0),
    wordsKnown: num(card.wordsKnown),
    unitsDone: num(card.unitsDone),
    lastUnit: card.lastUnit ? String(card.lastUnit) : null,
    bestCombo: num(card.bestCombo),
    lastActive: num(card.lastActive),
  };
}

/** Friends' snapshots (same shape as mySnapshot), from the accounts backend (last seen copy when offline). */
export function friendSnapshots(now = Date.now()) {
  return cachedFriends().map((c) => friendFromCard(c, now));
}

/** Everyone in the race (you first), and whether we are still waiting for a friend to join. */
export function raceSnapshot(now = Date.now()) {
  const me = mySnapshot(now);
  const friends = friendSnapshots(now);
  return { players: [me, ...friends], waiting: friends.length === 0 };
}

/** Recent things worth bragging about, newest first (for the feed). */
export function raceFeed(players, now = Date.now()) {
  const items = [];
  for (const p of players) {
    const who = p.you ? 'You' : p.name;
    if (p.streak >= 3) items.push({ p, icon: '🔥', text: `${who} reached a ${p.streak}-day streak`, at: now - 3 * 3600_000 });
    if (p.lastUnit) items.push({ p, icon: '🎓', text: `${who} finished “${p.lastUnit}”`, at: p.lastActive || now - 6 * 3600_000 });
    if (p.bestCombo >= 10) items.push({ p, icon: '⚡', text: `${who} hit a ×${p.bestCombo} combo`, at: now - 26 * 3600_000 });
  }
  return items.sort((a, b) => b.at - a.at).slice(0, 6);
}
