// The lock screen: the only thing anyone but the owner sees before the opening time.
// A big countdown (days, hours, minutes, seconds) and a way to sign in.

import { h, add, clear, toast, confirmModal } from '../ui/dom.js';
import { account, signOut, onCloud } from '../core/cloud.js';
import { opensAt, gateStatus, onGate, checkGate } from '../core/gate.js';
import { openAccountModal } from './account.js';

const pad = (n) => String(n).padStart(2, '0');
export const when = (ms) => {
  const d = new Date(ms);
  return `${d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '')} at ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Draws the lock screen into root. Returns a cleanup function. */
export function lockView(root) {
  const units = [['days', 'Days'], ['hours', 'Hours'], ['minutes', 'Minutes'], ['seconds', 'Seconds']];
  const nums = {};
  const clock = h('div.lock-clock', { role: 'timer', 'aria-live': 'off' },
    ...units.map(([k, label]) => h('div.lock-cell', nums[k] = h('b.digits', '00'), h('span', label))));
  const title = h('h1.lock-title');
  const sub = h('p.lock-when');
  const note = h('p.small.muted.lock-note');
  const who = h('div.lock-who');

  const drawWho = () => {
    const acct = account();
    clear(who);
    if (!acct) {
      add(who, h('button.btn.primary.big.lock-signin', { type: 'button', onclick: () => openAccountModal({ onDone: () => checkGate() }) }, 'Sign in'));
      return;
    }
    add(who,
      h('p.small', 'Signed in as ', h('b', acct.email)),
      h('button.btn.ghost', { type: 'button', onclick: async () => {
        if (!(await confirmModal('Sign out?', { ok: 'Sign out' }))) return;
        await signOut();
        toast('Signed out.', { icon: '👋' });
      } }, 'Sign out'),
      h('p.small.muted.lock-uid', `User ID: ${acct.uid}`));
  };

  const tick = () => {
    const left = Math.max(0, opensAt() - Date.now());
    const open = left === 0 && gateStatus().known;
    clock.hidden = open;
    if (open) {
      // The time has come but nobody is signed in on this device.
      title.textContent = 'Norsk Nå is open';
      sub.textContent = 'Sign in to start learning.';
    } else {
      const s = Math.floor(left / 1000);
      nums.days.textContent = pad(Math.floor(s / 86400));
      nums.hours.textContent = pad(Math.floor(s / 3600) % 24);
      nums.minutes.textContent = pad(Math.floor(s / 60) % 60);
      nums.seconds.textContent = pad(s % 60);
      title.textContent = 'Opening soon';
      sub.textContent = `Opens ${when(opensAt())}`;
    }
    const st = gateStatus();
    note.textContent = st.failed
      ? (st.known ? 'Offline. Showing the last opening time this device saw.' : 'Offline. Couldn’t check the opening time.')
      : '';
  };

  add(root, h('section.lock', { 'aria-label': 'Norsk Nå is locked' },
    h('div.lock-brand', h('span.flag', { 'aria-hidden': 'true' }), h('span', 'Norsk ', h('b', 'Nå'))),
    h('div.lock-card',
      h('div.kicker', 'Åpner snart'),
      title, clock, sub, note),
    who));
  drawWho();
  tick();
  const timer = setInterval(tick, 1000);
  const offGate = onGate(() => { tick(); drawWho(); });
  const offCloud = onCloud((evt) => { if (evt === 'account') drawWho(); });
  return () => { clearInterval(timer); offGate(); offCloud(); };
}
