import { auth } from '../firebase-init.js';
import { sendSignInLinkToEmail, isSignInWithEmailLink, signInWithEmailLink, GoogleAuthProvider, signInWithPopup, signInWithEmailAndPassword, sendPasswordResetEmail } from '../vendor/firebase.js';
import { secureAfterEmailLink, OFFER_KEY, USED_PASSWORD_KEY } from '../account.js';
import { currentUser, isAdmin, pageUrl, showMessage } from '../common.js';

const message = document.getElementById('message');
const emailForm = document.getElementById('email-form');
const confirmForm = document.getElementById('confirm-form');
const googleArea = document.getElementById('google-area');
const passwordArea = document.getElementById('password-area');
if (localStorage.getItem(USED_PASSWORD_KEY) === '1') passwordArea.open = true;
const EMAIL_KEY = 'mhdcSignInEmail';

async function goToPortal(user) {
  window.location.replace(pageUrl((await isAdmin(user)) ? 'admin.html' : 'client.html'));
}

function friendlyError(err) {
  const code = err && err.code ? err.code : '';
  if (code.includes('invalid-email')) return 'That email address doesn\u2019t look right. Please check it and try again.';
  if (code.includes('invalid-action-code') || code.includes('expired')) return 'That sign-in link has expired or was already used. Please request a new one.';
  if (code.includes('unauthorized-domain') || code.includes('unauthorized-continue-uri')) return 'This website address isn\u2019t approved in Firebase yet. Add it under Authentication \u2192 Settings \u2192 Authorized domains.';
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found') || code.includes('invalid-login'))
    return 'That email and password don\u2019t match. Check them, or use \u201cEmail me a sign-in link\u201d instead.';
  if (code.includes('too-many-requests')) return 'Too many tries. Please wait a few minutes, or use \u201cEmail me a sign-in link\u201d.';
  if (code.includes('missing-password')) return 'Please enter your password.';
  if (code.includes('popup-closed')) return 'The Google window was closed before signing in finished.';
  if (code.includes('quota')) return 'Too many sign-in emails were sent today. If you\u2019ve set a password, use \u201cSign in with a password\u201d. Otherwise please try again tomorrow, or use Google sign-in.';
  if (code.includes('operation-not-allowed')) return 'This sign-in method isn\u2019t switched on yet. In Firebase, go to Authentication \u2192 Sign-in method and enable it.';
  return `Something went wrong signing in. Please try again.${code ? ` (${code})` : ''}`;
}

async function finishEmailLink(email) {
  try {
    showMessage(message, 'Signing you in\u2026');
    const result = await signInWithEmailLink(auth, email, window.location.href);
    window.localStorage.removeItem(EMAIL_KEY);
    await secureAfterEmailLink(result.user);
    sessionStorage.setItem(OFFER_KEY, '1');
    await goToPortal(result.user);
  } catch (err) {
    showMessage(message, friendlyError(err), 'error');
    confirmForm.hidden = true;
    emailForm.hidden = false;
    passwordArea.hidden = false;
    googleArea.hidden = false;
  }
}

// Coming back from the emailed link?
if (isSignInWithEmailLink(auth, window.location.href)) {
  emailForm.hidden = true;
  googleArea.hidden = true;
  passwordArea.hidden = true;
  const saved = window.localStorage.getItem(EMAIL_KEY);
  if (saved) {
    finishEmailLink(saved);
  } else {
    showMessage(message, 'For your security, please confirm the email address you used.');
    confirmForm.hidden = false;
  }
} else {
  // Already signed in? Skip straight to the portal.
  const user = await currentUser();
  if (user) goToPortal(user);
}

emailForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = document.getElementById('email').value.trim().toLowerCase();
  if (!email) { showMessage(message, 'Please enter your email address.', 'error'); return; }
  const button = document.getElementById('send-btn');
  button.disabled = true;
  try {
    await sendSignInLinkToEmail(auth, email, { url: pageUrl('index.html'), handleCodeInApp: true });
    window.localStorage.setItem(EMAIL_KEY, email);
    showMessage(message, `Check your inbox. We sent a sign-in link to ${email}. It may take a minute, and it could land in spam.`, 'success');
  } catch (err) {
    showMessage(message, friendlyError(err), 'error');
  } finally {
    button.disabled = false;
  }
});

function typedEmail() {
  const email = document.getElementById('email').value.trim().toLowerCase();
  if (!email) { showMessage(message, 'Enter your email address first.', 'error'); document.getElementById('email').focus(); }
  return email;
}

document.getElementById('password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = typedEmail();
  if (!email) return;
  const password = document.getElementById('password').value;
  const button = document.getElementById('pw-btn');
  button.disabled = true;
  try {
    const result = await signInWithEmailAndPassword(auth, email, password);
    localStorage.setItem(USED_PASSWORD_KEY, '1');
    await goToPortal(result.user);
  } catch (err) {
    showMessage(message, friendlyError(err), 'error');
  } finally {
    button.disabled = false;
  }
});

document.getElementById('forgot-btn').addEventListener('click', async () => {
  const email = typedEmail();
  if (!email) return;
  try {
    await sendPasswordResetEmail(auth, email, { url: pageUrl('index.html') });
  } catch (err) {
    if (!String(err && err.code).includes('user-not-found')) { showMessage(message, friendlyError(err), 'error'); return; }
  }
  // Same message either way, so this can't be used to find out who has an account.
  showMessage(message, `If ${email} has a password, we\u2019ve emailed a link to reset it. You can also use \u201cEmail me a sign-in link\u201d.`, 'success');
});

confirmForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const email = document.getElementById('confirm-email').value.trim().toLowerCase();
  if (email) finishEmailLink(email);
});

document.getElementById('google-btn').addEventListener('click', async () => {
  try {
    const result = await signInWithPopup(auth, new GoogleAuthProvider());
    await goToPortal(result.user);
  } catch (err) {
    showMessage(message, friendlyError(err), 'error');
  }
});
