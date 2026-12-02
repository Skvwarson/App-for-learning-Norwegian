// The race between friends. Builds a comparable snapshot of each player.
// Until accounts are connected there are no friends yet: the race shows you and an
// empty "waiting for your friend" spot. Friends' real snapshots will come from the
// account backend through friendSnapshots(); the screens stay the same.

import { getState, settings } from './store.js';
import { levelInfo, streak, activity, getGame } from './gamify.js';
import { knowledgeMap } from './deck.js';
import { UNITS, lesson } from './course.js';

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

/** Friends' snapshots (same shape as mySnapshot). Empty until accounts are connected. */
export function friendSnapshots() {
  return [];
}

/** Everyone in the race (you first), and whether we are still waiting for a friend to join. */
export function raceSnapshot(now = Date.now()) {
  const me = mySnapshot(now);
  const friends = friendSnapshots();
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
