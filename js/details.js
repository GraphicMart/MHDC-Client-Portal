// Studio-only reference details: when and where a job (or each group, e.g. each show)
// happens, notes, and production specs for each asset. Stored in /jobDetails/{projectId}.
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
  const body = { info: data.info || {}, groups: data.groups || {}, specs: data.specs || {} };
  await setDoc(doc(db, 'jobDetails', projectId), { ...body, updatedAt: serverTimestamp() });
  return body;
}

const has = (o) => o && Object.values(o).some((v) => String(v || '').trim());
export const hasInfo = has;
export const hasSpecs = has;

// ---------- When and where ----------
function day(s, opts) { return new Date(`${s}T00:00:00`).toLocaleDateString('en-CA', opts); }
export function datesLabel(info, { short = false } = {}) {
  if (!info || !info.startDate) return '';
  const a = info.startDate; const b = info.endDate && info.endDate > a ? info.endDate : '';
  const wd = short ? {} : { weekday: 'short' };
  if (!b) return day(a, { ...wd, month: 'short', day: 'numeric', year: 'numeric' });
  const sameMonth = a.slice(0, 7) === b.slice(0, 7);
  if (short && sameMonth) return `${day(a, { month: 'short', day: 'numeric' })}\u2013${day(b, { day: 'numeric' })}, ${b.slice(0, 4)}`;
  return `${day(a, { ...wd, month: 'short', day: 'numeric' })} \u2013 ${day(b, { ...wd, month: 'short', day: 'numeric', year: 'numeric' })}`;
}
export function whenWhere(info) {
  return [datesLabel(info, { short: true }), info && info.venue].filter(Boolean).join(' \u00b7 ');
}
export function eventDays(info) {
  if (!info || !info.startDate) return [];
  const out = []; const d = new Date(`${info.startDate}T00:00:00`);
  const end = info.endDate && info.endDate > info.startDate ? info.endDate : info.startDate;
  for (let i = 0; i < 31; i++) {
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (key > end) break;
    out.push(key); d.setDate(d.getDate() + 1);
  }
  return out;
}
function mapLink(info) {
  const q = [info.venue, info.address].filter(Boolean).join(', ');
  return q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : '';
}

// Read-only view of job or group details.
export function infoView(info, { compact = false } = {}) {
  const rows = [];
  const row = (label, ...value) => rows.push(el('div', { class: 'jd-row' }, el('span', { class: 'jd-label', text: label }), el('span', { class: 'jd-value' }, ...value)));
  if (info.startDate) row('When', datesLabel(info));
  if (info.time) row('Hours', info.time);
  if (info.venue || info.address) {
    const link = mapLink(info);
    row('Where', [info.venue, info.address].filter(Boolean).join(', '), link ? el('a', { class: 'small', style: 'margin-left:8px', href: link, target: '_blank', rel: 'noopener', text: 'Map' }) : '');
  }
  if (info.contact) row('Contact', info.contact);
  if (info.link) row('Link', el('a', { href: info.link, target: '_blank', rel: 'noopener', text: info.link.replace(/^https:\/\/(www\.)?/, '').slice(0, 60) }));
  if (info.notes) row('Notes', el('span', { class: 'jd-notes', text: info.notes }));
  return el('div', { class: 'jd-view' + (compact ? ' is-compact' : '') }, rows);
}

// Edit form for job or group details.
export function infoForm(info = {}, { title, onSave, onCancel, showLink = true }) {
  const f = (name, attrs = {}) => el('input', { value: info[name] || '', maxlength: '300', ...attrs, 'aria-label': attrs['aria-label'] || name });
  const start = f('startDate', { type: 'date', 'aria-label': 'Start date' });
  const end = f('endDate', { type: 'date', 'aria-label': 'End date (optional)' });
  const time = f('time', { placeholder: 'e.g. Fri 4\u20139 pm, Sat\u2013Sun 10 am\u20135 pm', 'aria-label': 'Hours' });
  const venue = f('venue', { placeholder: 'e.g. Merritt Civic Centre', 'aria-label': 'Venue' });
  const address = f('address', { placeholder: 'Street, city', 'aria-label': 'Address' });
  const contact = f('contact', { placeholder: 'Name and phone, e.g. Dana 250-555-0100', 'aria-label': 'On-site or event contact' });
  const link = f('link', { type: 'url', placeholder: 'https://\u2026 (event page, Drive folder)', maxlength: '1000', 'aria-label': 'Link' });
  const notes = el('textarea', { rows: '4', maxlength: '5000', placeholder: 'Anything to remember: set-up and tear-down times, booth number, loading dock, who to ask for\u2026', 'aria-label': 'Notes' });
  notes.value = info.notes || '';
  const err = el('p', { class: 'message', 'data-kind': 'error', hidden: true });
  const field = (label, input, wide) => el('div', { class: wide ? 'session-note' : '' }, el('label', { class: 'small', text: label }), input);
  const save = el('button', { class: 'btn btn-dark btn-small', type: 'submit', text: 'Save details' });
  return el('form', { class: 'session-form', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (end.value && !start.value) { err.textContent = 'Add a start date, or clear the end date.'; err.hidden = false; return; }
    if (end.value && end.value < start.value) { err.textContent = 'The end date is before the start date.'; err.hidden = false; return; }
    if (link.value.trim() && !/^https:\/\/\S+$/.test(link.value.trim())) { err.textContent = 'Links must start with https://'; err.hidden = false; return; }
    save.disabled = true;
    const out = { startDate: start.value, endDate: end.value, time: time.value.trim(), venue: venue.value.trim(), address: address.value.trim(),
      contact: contact.value.trim(), link: link.value.trim(), notes: notes.value.trim() };
    Object.keys(out).forEach((k) => { if (!out[k]) delete out[k]; });
    try { await onSave(out); } catch (error) { console.error(error); err.textContent = 'That didn\u2019t save. Please try again.'; err.hidden = false; save.disabled = false; }
  } },
    title ? el('strong', { text: title }) : null, err,
    el('div', { class: 'session-grid' },
      field('Start date', start), field('End date (if more than one day)', end), field('Hours', time),
      field('Venue', venue), field('Address', address), field('Contact', contact),
      showLink ? field('Link', link, true) : null,
      field('Notes', notes, true)),
    el('div', { class: 'actions' }, save, el('button', { class: 'btn btn-outline btn-small', type: 'button', text: 'Cancel', onclick: onCancel })));
}

// ---------- Asset specs ----------
export const SPEC_FIELDS = [
  ['size', 'Size', 'e.g. 8 ft \u00d7 3 ft, 1920 \u00d7 1080 px, 11 \u00d7 17 in'],
  ['resolution', 'Resolution', 'e.g. 150 dpi at full size'],
  ['format', 'File format', 'e.g. PDF/X-1a, PNG, MP4'],
  ['colour', 'Colour', ''],
  ['bleed', 'Bleed and safe area', 'e.g. 0.125 in bleed, 1 in safe zone'],
  ['duration', 'Length', 'e.g. 30 sec'],
  ['quantity', 'Quantity', 'e.g. 2'],
  ['material', 'Material / finish', 'e.g. 13 oz vinyl, grommets every 2 ft'],
  ['vendor', 'Printer or where it goes', 'e.g. Sign shop, Shaw TV, Facebook'],
  ['notes', 'Notes', 'Deadlines from the printer, file naming, anything else']
];
const COLOURS = ['', 'CMYK', 'RGB', 'Pantone / spot', 'Black only'];
const FORMATS = ['PDF', 'PDF/X-1a', 'PNG', 'JPG', 'SVG', 'AI', 'EPS', 'MP4', 'MOV', 'GIF', 'HTML'];
const MOTION = ['Video', 'Ad', 'Social', 'Presentation', 'Web', 'Email'];

export function specSummary(spec) {
  if (!spec) return '';
  return SPEC_FIELDS.filter(([k]) => k !== 'notes' && k !== 'vendor').map(([k]) => spec[k]).filter(Boolean).join(' \u00b7 ');
}

export function specsView(spec) {
  return el('div', { class: 'jd-view is-compact' },
    SPEC_FIELDS.filter(([k]) => spec[k]).map(([k, label]) => el('div', { class: 'jd-row' },
      el('span', { class: 'jd-label', text: label }), el('span', { class: k === 'notes' ? 'jd-value jd-notes' : 'jd-value', text: spec[k] }))));
}

export function specsForm(asset, spec = {}, { onSave, onCancel }) {
  const inputs = {};
  const listId = `formats-${asset.id}`;
  const fields = SPEC_FIELDS.filter(([k]) => k !== 'duration' || MOTION.includes(asset.type) || spec.duration).map(([k, label, hint]) => {
    let input;
    if (k === 'colour') input = el('select', { 'aria-label': label }, COLOURS.map((c) => el('option', { value: c, selected: (spec.colour || '') === c, text: c || '\u2014' })));
    else if (k === 'notes') { input = el('textarea', { rows: '3', maxlength: '3000', placeholder: hint, 'aria-label': label }); input.value = spec.notes || ''; }
    else input = el('input', { value: spec[k] || '', maxlength: '200', placeholder: hint, 'aria-label': label, list: k === 'format' ? listId : null });
    inputs[k] = input;
    return el('div', { class: k === 'notes' ? 'session-note' : '' }, el('label', { class: 'small', text: label }), input);
  });
  const save = el('button', { class: 'btn btn-dark btn-small', type: 'submit', text: 'Save specs' });
  return el('form', { class: 'session-form spec-form', onsubmit: async (e) => {
    e.preventDefault(); save.disabled = true;
    const out = {};
    for (const [k, input] of Object.entries(inputs)) { const v = input.value.trim(); if (v) out[k] = v; }
    try { await onSave(out); } catch (error) { console.error(error); save.disabled = false; }
  } },
    el('strong', { text: `Specs: ${asset.name}` }),
    el('datalist', { id: listId }, FORMATS.map((x) => el('option', { value: x }))),
    el('div', { class: 'session-grid' }, fields),
    el('div', { class: 'actions' }, save, el('button', { class: 'btn btn-outline btn-small', type: 'button', text: 'Cancel', onclick: onCancel })));
}
