// Passwords: optional, so returning clients can sign in without waiting for an email.
// Passwords themselves are held by Firebase Authentication, never in the portal's database.
import { db } from './firebase-init.js';
import { doc, getDoc, setDoc, serverTimestamp, updatePassword } from './vendor/firebase.js';
import { el, showMessage } from './common.js';

const COMMON = ['password', 'password1', 'password12', 'password123', '12345678', '123456789', '1234567890',
  'qwertyuiop', 'qwerty123', 'iloveyou', 'letmein1', 'welcome1', 'admin123', 'abc12345', '11111111', '00000000',
  'sunshine', 'football', 'baseball', 'princess', 'trustno1', 'passw0rd', 'changeme', 'mhdesign', 'mhdesignco'];

export const OFFER_KEY = 'mhdcOfferPassword';      // session: just signed in by email link
const DISMISS_KEY = 'mhdcPasswordDismissed';       // device: "not now"
export const USED_PASSWORD_KEY = 'mhdcUsesPassword'; // device: open the password form by default

export function passwordProblem(password, email) {
  const p = String(password || '');
  if (p.length < 8) return 'Use at least 8 characters.';
  if (p.length > 128) return 'That\u2019s longer than needed. Use 128 characters or fewer.';
  const lower = p.toLowerCase();
  if (COMMON.includes(lower) || /^(.)\1+$/.test(p)) return 'That password is too easy to guess. Try a short phrase, like three unrelated words.';
  const name = String(email || '').toLowerCase().split('@')[0];
  if (name.length >= 4 && lower.includes(name)) return 'Don\u2019t include your email address in your password.';
  return '';
}

function randomPassword() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Called right after an email-link sign-in. Unless this person set their own password
// through the portal, replace any password on the account with a random one nobody knows.
// That cuts off a password someone may have created on this address before its owner
// first signed in (signing in by link proves the inbox is theirs; a password doesn't).
export async function secureAfterEmailLink(user) {
  try {
    const mark = await getDoc(doc(db, 'passwordMarkers', user.uid));
    if (!mark.exists()) await updatePassword(user, randomPassword());
  } catch (err) {
    console.warn('Password check skipped', err);
  }
}

export async function setOwnPassword(user, password) {
  await updatePassword(user, password);
  await setDoc(doc(db, 'passwordMarkers', user.uid), { setAt: serverTimestamp() });
  localStorage.setItem(USED_PASSWORD_KEY, '1');
  localStorage.setItem(DISMISS_KEY, '1');
  sessionStorage.removeItem(OFFER_KEY);
}

function usesEmailSignIn(user) {
  return (user.providerData || []).some((p) => p.providerId === 'password');
}

export function shouldOfferPassword(user) {
  return usesEmailSignIn(user) && sessionStorage.getItem(OFFER_KEY) === '1' && localStorage.getItem(DISMISS_KEY) !== '1';
}

// The "set a password" form. `prompt` shows the friendly first-time wording and a "Not now" button.
export function passwordCard(user, { prompt = false, onDone } = {}) {
  const note = el('p', { class: 'message', role: 'status', hidden: true });
  const pw = el('input', { type: 'password', id: 'new-pw', autocomplete: 'new-password', minlength: '8', maxlength: '128', required: true });
  const pw2 = el('input', { type: 'password', id: 'new-pw2', autocomplete: 'new-password', maxlength: '128', required: true });
  const save = el('button', { class: 'btn btn-dark btn-small', type: 'submit', text: 'Save password' });
  const card = el('section', { class: 'card stack password-card', style: 'padding:20px 22px;gap:12px', 'aria-labelledby': 'pw-h' },
    el('div', {},
      el('h2', { id: 'pw-h', style: 'font-size:18px', text: prompt ? 'Sign in faster next time' : 'Your password' }),
      el('p', { class: 'muted small', style: 'margin:4px 0 0', text: prompt
        ? 'Set a password and you can sign in straight away, without waiting for an email. Optional: sign-in links keep working too.'
        : 'Set or change the password you use to sign in. Sign-in links keep working too.' })),
    note,
    el('form', { class: 'stack', style: 'gap:10px', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const problem = passwordProblem(pw.value, user.email);
      if (problem) { showMessage(note, problem, 'error'); pw.focus(); return; }
      if (pw.value !== pw2.value) { showMessage(note, 'The two passwords don\u2019t match.', 'error'); pw2.focus(); return; }
      save.disabled = true;
      try {
        await setOwnPassword(user, pw.value);
        pw.value = ''; pw2.value = '';
        showMessage(note, 'Password saved. Next time, choose \u201cSign in with a password\u201d on the sign-in page.', 'success');
        if (onDone) setTimeout(onDone, 2500);
      } catch (err) {
        console.error(err);
        const code = (err && err.code) || '';
        showMessage(note, code.includes('requires-recent-login')
          ? 'For your security, please sign out, sign in again with an email link, then set your password straight away.'
          : code.includes('weak-password') ? 'That password is too weak. Try a longer one.'
          : 'Your password couldn\u2019t be saved. Please try again.', 'error');
      } finally { save.disabled = false; }
    } },
      el('div', { class: 'form-grid' },
        el('div', {}, el('label', { for: 'new-pw', text: 'New password' }), pw),
        el('div', {}, el('label', { for: 'new-pw2', text: 'Type it again' }), pw2)),
      el('div', { class: 'muted small', style: 'margin-top:-2px', text: 'At least 8 characters. A short phrase of three unrelated words is easy to remember and hard to guess.' }),
      el('div', { class: 'actions' },
        save,
        prompt ? el('button', { class: 'btn-link small', type: 'button', text: 'Not now', onclick: () => {
          localStorage.setItem(DISMISS_KEY, '1'); sessionStorage.removeItem(OFFER_KEY); card.remove();
        } }) : null)));
  return card;
}
