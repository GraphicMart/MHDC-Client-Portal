// Shared helpers for every page of the portal.
import { auth, db } from './firebase-init.js';
import { onAuthStateChanged, signOut, doc, getDoc } from './vendor/firebase.js';

// Refuse to run inside another website's frame (stops "clickjacking" tricks).
if (window.top !== window.self) {
  document.documentElement.style.display = 'none';
  window.top.location.replace(window.self.location.href);
}

// Links and images may only point to normal web addresses or pages of this site.
function safeUrl(value, allowImageData = false) {
  if (allowImageData && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(String(value))) return String(value);
  try {
    const url = new URL(String(value), window.location.href);
    return ['https:', 'http:', 'mailto:', 'tel:', 'sms:'].includes(url.protocol) ? url.href : '#';
  } catch (err) {
    return '#';
  }
}

// The nine stages of a brand project, in order.
export const STAGES = [
  'Quote', 'Contract', 'Discovery', 'Moodboard', 'Concepts',
  'Revisions', 'Final art', 'Guidelines', 'Handoff'
];

export const STAGE_LONG = [
  'Enquiry and quote', 'Contract and deposit', 'Discovery', 'Research and moodboard',
  'Concept presentation', 'Revisions', 'Final artwork', 'Brand guidelines', 'File handoff'
];

export const JOB_STATUSES = ['To do', 'In progress', 'Waiting on client', 'Done'];

// Feedback log: where feedback came from, and which revision round it belongs to.
export const FEEDBACK_SOURCES = { portal: 'Portal', email: 'Email', phone: 'Phone call', meeting: 'Video call or meeting', text: 'Text message' };
export const ROUNDS = ['No round', 'Round 1', 'Round 2', 'Round 3', 'Extra round (billable)'];

// Kinds of design work. Keep these short: they're for filtering, not describing.
export const ASSET_TYPES = ['Video', 'Web', 'Social', 'Ad', 'Print', 'Signage', 'Logo', 'Packaging', 'Email', 'Presentation', 'Other'];

export function statusClass(status) {
  return status === 'In progress' ? 'chip progress' : status === 'Waiting on client' ? 'chip waiting' : status === 'Done' ? 'chip done' : 'chip';
}

// Build an element safely. Text is always set as text, never as HTML.
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) { if (typeof value === 'function') node.addEventListener(key.slice(2), value); }
    else if (key === 'href') node.setAttribute(key, safeUrl(value));
    else if (key === 'src') node.setAttribute(key, safeUrl(value, true));
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

// Wait for Firebase to say who is signed in (or that nobody is).
export function currentUser() {
  return new Promise((resolve) => {
    const stop = onAuthStateChanged(auth, (user) => { stop(); resolve(user); });
  });
}

export async function isAdmin(user) {
  if (!user) return false;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch (err) {
    return false;
  }
}

// The address of a page in this site, wherever the site is hosted.
export function pageUrl(name) {
  return new URL(name, window.location.href).href;
}

export async function signOutAndLeave() {
  await signOut(auth);
  window.location.href = pageUrl('index.html');
}

export function formatDate(value) {
  if (!value) return '';
  const date = new Date(value + 'T00:00:00');
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function showMessage(target, text, kind = 'info') {
  target.textContent = text;
  target.dataset.kind = kind;
  target.hidden = !text;
  if (!target.classList.contains('toast')) return;
  // Page messages float at the bottom so they're seen wherever you are. Errors stay until clicked.
  clearTimeout(target._hide);
  target.style.animation = 'none'; void target.offsetWidth; target.style.animation = '';
  if (!target._wired) { target._wired = true; target.addEventListener('click', () => { target.hidden = true; }); }
  if (text && kind !== 'error') target._hide = setTimeout(() => { target.hidden = true; }, 6000);
}
