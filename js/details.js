// Studio-only notes: one for each job or brand project, and one for each asset.
// Stored in /jobDetails/{projectId} as { info: { notes }, specs: { assetId: { notes } } }.
import { db } from './firebase-init.js';
import { collection, getDocs, setDoc, doc, serverTimestamp } from './vendor/firebase.js';
import { el } from './common.js';

export async function loadDetails() {
  const snap = await getDocs(collection(db, 'jobDetails'));
  const map = {};
  snap.docs.forEach((d) => { map[d.id] = d.data(); });
  return map;
}

export async function saveDetails(projectId, data) {
  const body = { info: data.info || {}, specs: data.specs || {} };
  if (data.groups && Object.keys(data.groups).length) body.groups = data.groups; // task hours
  await setDoc(doc(db, 'jobDetails', projectId), { ...body, updatedAt: serverTimestamp() });
  return body;
}

// Notes as plain text. Anything saved by the earlier version with separate fields
// (dates, venue, size, format...) is folded into the text so nothing is lost.
const LABELS = { startDate: 'Start', endDate: 'End', time: 'Hours', venue: 'Venue', address: 'Address', contact: 'Contact', link: 'Link',
  size: 'Size', resolution: 'Resolution', format: 'Format', colour: 'Colour', bleed: 'Bleed', duration: 'Length', quantity: 'Quantity', material: 'Material', vendor: 'Printer' };
export function notesText(obj) {
  if (!obj) return '';
  const lines = Object.keys(LABELS).filter((k) => obj[k]).map((k) => `${LABELS[k]}: ${obj[k]}`);
  return [lines.join('\n'), obj.notes || ''].filter(Boolean).join('\n\n');
}

export function notesForm(value, { label, placeholder, onSave, onCancel }) {
  const text = el('textarea', { rows: '5', maxlength: '10000', placeholder, 'aria-label': label });
  text.value = value || '';
  const save = el('button', { class: 'btn btn-dark btn-small', type: 'submit', text: 'Save notes' });
  setTimeout(() => text.focus({ preventScroll: true }), 0);
  return el('form', { class: 'notes-form', onsubmit: async (e) => {
    e.preventDefault(); save.disabled = true;
    try { await onSave(text.value.trim()); } catch (err) { console.error(err); save.disabled = false; }
  } }, text,
    el('div', { class: 'actions' }, save, el('button', { class: 'btn btn-outline btn-small', type: 'button', text: 'Cancel', onclick: onCancel })));
}
