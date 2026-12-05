// Account: sign up / sign in with email and password, reset the password, sign out.
// With an account, progress is the same on every device and friends see you in the race.

import { h, add, clear, modal, toast, confirmModal } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { cloudConfigured, account, signIn, signUp, resetPassword, signOut, syncNow, syncStatus, onCloud, friendlyError } from '../core/cloud.js';

const ago = (t) => {
  const s = Math.round((Date.now() - t) / 1000);
  return s < 45 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};

export function statusLine() {
  const st = syncStatus();
  switch (st.phase) {
    case 'loading': return 'Connecting…';
    case 'syncing': return 'Syncing…';
    case 'synced': return `Synced ${ago(st.lastSync)}`;
    case 'offline': return 'Offline. Your progress syncs when you’re back online.';
    case 'error': return `Couldn’t sync: ${st.error}`;
    default: return '';
  }
}

/** The sign-in / create-account form. Calls onDone(user) once signed in and synced. */
export function accountForm({ mode = 'signin', onDone } = {}) {
  let busy = false;
  const email = h('input.input#acct-email', { type: 'email', name: 'email', autocomplete: 'username', inputmode: 'email', autocapitalize: 'off', spellcheck: 'false', placeholder: 'you@example.com', required: true });
  const pass = h('input.input#acct-pass', { type: 'password', name: 'password', minlength: 6, required: true });
  const msg = h('p.small.acct-msg', { role: 'status' });
  const submit = h('button.btn.primary.big', { type: 'submit' });
  const forgot = h('button.link', { type: 'button', onclick: () => sendReset() }, 'Forgot password?');
  const help = h('p.small.muted');
  const seg = h('div.segmented', ...[['signin', 'Sign in'], ['signup', 'Create account']].map(([v, l]) => h('button', {
    type: 'button', 'data-mode': v, onclick: () => setMode(v),
  }, l)));

  const say = (text, kind = '') => { msg.textContent = text; msg.className = `small acct-msg ${kind}`; };
  function setMode(m) {
    mode = m;
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
    submit.textContent = m === 'signup' ? 'Create account' : 'Sign in';
    pass.autocomplete = m === 'signup' ? 'new-password' : 'current-password';
    pass.placeholder = m === 'signup' ? 'At least 6 characters' : 'Password';
    forgot.hidden = m === 'signup';
    help.textContent = m === 'signup'
      ? 'Your progress on this device moves into your new account.'
      : 'Your progress on this device is combined with your account’s. Nothing is lost.';
    say('');
  }

  async function sendReset() {
    if (!email.value.trim()) { say('Type your email above first, then tap “Forgot password?” again.', 'bad'); email.focus(); return; }
    say('Sending…');
    try {
      await resetPassword(email.value);
      say(`If there’s an account for ${email.value.trim()}, a link to choose a new password is on its way. Check your inbox (and spam).`, 'good');
    } catch (e) { say(friendlyError(e), 'bad'); }
  }

  const form = h('form.stack.acct-form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      if (busy) return;
      if (!email.value.trim()) { say('Type your email address.', 'bad'); return; }
      if (pass.value.length < 6) { say(mode === 'signup' ? 'Choose a password with at least 6 characters.' : 'Type your password.', 'bad'); return; }
      busy = true; submit.disabled = true;
      const label = submit.textContent;
      submit.textContent = mode === 'signup' ? 'Creating your account…' : 'Signing in…';
      say('');
      try {
        const user = await (mode === 'signup' ? signUp : signIn)(email.value, pass.value);
        pass.value = '';
        onDone?.(user);
      } catch (err) {
        say(friendlyError(err), 'bad');
      } finally {
        busy = false; submit.disabled = false; submit.textContent = label;
      }
    },
  },
  seg,
  h('label.field', h('span.field-label', 'Email'), email),
  h('label.field', h('span.field-label', 'Password'), pass),
  msg, submit,
  h('div.row.between.wrap', help, forgot));
  setMode(mode);
  return form;
}

/** Sign in from anywhere (onboarding, the race). */
export function openAccountModal({ mode = 'signin', onDone } = {}) {
  let m;
  m = modal(h('div.stack',
    h('h2', mode === 'signup' ? 'Create your account' : 'Sign in'),
    h('p.small.muted', 'Same progress on all your devices, and race your friend.'),
    accountForm({ mode, onDone: (u) => { m.close(); toast(`Signed in as ${u.email}`, { icon: '✅' }); onDone?.(u); } })));
  return m;
}

export function accountView(root) {
  const body = h('div.stack');
  const render = () => {
    clear(body);
    const acct = account();
    if (!cloudConfigured()) {
      add(body, h('div.card.stack', h('div.kicker', 'Account'),
        h('p', 'Accounts aren’t switched on in this copy of the app yet.'),
        h('p.small.muted', 'Your progress is saved on this device. A backup (Settings) moves it to another one.')));
      return;
    }
    if (!acct) {
      add(body,
        h('div.card.stack',
          h('div.acct-why',
            h('div.row', icon('cloud', 22), h('span', 'The same progress on your phone and computer')),
            h('div.row', icon('race', 22), h('span', 'Race your friend with your real progress'))),
          accountForm({ onDone: () => render() })),
        h('p.small.muted.center', 'You can always keep using the app without an account.'));
      return;
    }
    const line = h('div.small.muted.acct-status', statusLine());
    const syncBtn = h('button.btn', { type: 'button', onclick: async () => {
      syncBtn.disabled = true;
      try { await syncNow(); } catch (e) { toast(friendlyError(e), { kind: 'warn' }); }
      syncBtn.disabled = false;
    } }, 'Sync now');
    add(body,
      h('div.card.stack',
        h('div.kicker', 'Signed in'),
        h('div.strong.acct-email', acct.email),
        line,
        h('div.row.wrap.small.muted.acct-uid', h('span', 'User ID: ', h('code', acct.uid)),
          h('button.btn.ghost.small', { type: 'button', onclick: async () => {
            try { await navigator.clipboard.writeText(acct.uid); toast('User ID copied.', { icon: '📋' }); } catch { toast('Couldn’t copy. Select the ID and copy it.', { kind: 'warn' }); }
          } }, 'Copy')),
        h('div.row.wrap', syncBtn,
          h('button.btn.ghost', { type: 'button', onclick: async () => {
            if (!(await confirmModal('Sign out? Your progress stays on this device and in your account.', { ok: 'Sign out' }))) return;
            await signOut();
            toast('Signed out.', { icon: '👋' });
            render();
          } }, 'Sign out'))),
      h('div.card.stack',
        h('div.kicker', 'How it works'),
        h('p.small', 'Your progress is saved on this device and synced to your account a few seconds after you practise. Sign in with the same email on your other devices to continue where you left off.'),
        h('p.small.muted', 'Everyone with a Norsk Nå account takes part in the race, with their first name and their progress.')));
  };
  render();
  const off = onCloud((evt) => {
    const line = body.querySelector('.acct-status');
    if (evt === 'status' && line) line.textContent = statusLine();
    else if (evt === 'account') render();
  });
  const tick = setInterval(() => { const line = body.querySelector('.acct-status'); if (line) line.textContent = statusLine(); }, 30_000);
  add(root, h('div.stack',
    h('a.back-link.sticky-back', { href: '#/me' }, '‹ Me'),
    h('div.page-head', h('h1', 'Account')),
    body));
  return () => { off(); clearInterval(tick); };
}
