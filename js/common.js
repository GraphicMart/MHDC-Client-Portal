// Shared helpers for every page of the portal.
import { auth, db } from './firebase-init.js';
import { onAuthStateChanged, signOut, doc, getDoc } from './vendor/firebase.js';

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

// Build an element safely. Text is always set as text, never as HTML.
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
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
}
