// Time tracking: the running timer, saved entries, and the timer shown in the studio sidebar.
import { db } from './firebase-init.js';
import { collection, getDocs, getDoc, addDoc, updateDoc, deleteDoc, doc, query, where, serverTimestamp } from './vendor/firebase.js';
import { el, pageUrl } from './common.js';
import { isoDate, pad } from './schedule.js';
import { workOptions, itemKey, fromKey, itemName } from './plan.js';

export const CHANGED = 'mhdc-timer-changed';
const MAX_SECONDS = 86400;

export function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}
export function hm(seconds) {
  const m = Math.round(seconds / 60);
  return `${Math.floor(m / 60)}:${pad(m % 60)}`;
}
export function hours(seconds) { return Math.round((seconds / 3600) * 100) / 100; }
export function elapsed(entry) {
  return entry.running ? Math.min(MAX_SECONDS, Math.floor((Date.now() - (entry.startedAt || Date.now())) / 1000)) : entry.seconds || 0;
}
function nowParts(ms = Date.now()) {
  const d = new Date(ms);
  return { date: isoDate(d), start: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

export async function loadEntries() {
  const snap = await getDocs(collection(db, 'timeEntries'));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}
export async function runningEntries() {
  const snap = await getDocs(query(collection(db, 'timeEntries'), where('running', '==', true)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}
function announce() { window.dispatchEvent(new CustomEvent(CHANGED)); }

// Stop a running timer. If it ran a very long time (left on overnight), ask what to keep.
export async function stopTimer(entry, { quiet = false } = {}) {
  let seconds = elapsed(entry);
  if (!quiet && seconds > 10 * 3600) {
    const answer = window.prompt(`This timer has been running for ${hm(seconds)} (hours:minutes). Was it left on by mistake?\n\nType the time to keep, like 2:30, or leave it as is.`, hm(seconds));
    if (answer === null) return null;
    const m = /^(\d{1,2})(?::(\d{1,2}))?$/.exec(answer.trim());
    if (m) seconds = Math.min(MAX_SECONDS, Number(m[1]) * 3600 + Number(m[2] || 0) * 60);
  }
  // Under a minute is almost always a mis-click: don't clutter the log with it.
  if (seconds < 60) {
    await deleteDoc(doc(db, 'timeEntries', entry.id));
    announce();
    return { ...entry, seconds, running: false, discarded: true };
  }
  await updateDoc(doc(db, 'timeEntries', entry.id), { seconds, running: false, updatedAt: serverTimestamp() });
  announce();
  return { ...entry, seconds, running: false };
}

// Start timing a job. Any other running timer is stopped first: one timer at a time.
export async function startTimer({ projectId, assetId = '', taskId = '', note = '' }) {
  for (const r of await runningEntries()) await stopTimer(r, { quiet: true });
  const startedAt = Date.now();
  const body = { projectId, assetId, taskId, note: note.slice(0, 500), ...nowParts(startedAt), seconds: 0, running: true, startedAt };
  const ref = await addDoc(collection(db, 'timeEntries'), { ...body, createdAt: serverTimestamp() });
  announce();
  return { id: ref.id, ...body };
}

export async function saveEntry(entry, data) {
  const body = {
    projectId: data.projectId, assetId: data.assetId || '', taskId: data.taskId || '', date: data.date, start: data.start,
    seconds: Math.max(0, Math.min(MAX_SECONDS, Math.round(data.seconds))), note: (data.note || '').slice(0, 500),
    running: false, startedAt: (entry && entry.startedAt) || 0
  };
  if (entry && entry.id) await updateDoc(doc(db, 'timeEntries', entry.id), { ...body, updatedAt: serverTimestamp() });
  else {
    const ref = await addDoc(collection(db, 'timeEntries'), { ...body, createdAt: serverTimestamp() });
    entry = { id: ref.id };
  }
  announce();
  return { ...entry, ...body };
}
export async function removeEntry(entry) {
  await deleteDoc(doc(db, 'timeEntries', entry.id));
  announce();
}

// ---------- Sidebar timer (every studio page) ----------
// Shows what's being timed, with a Stop button, so a running timer is never forgotten.
export function mountSidebarTimer(projects = null) {
  const bottom = document.querySelector('.sidebar .nav.bottom');
  if (!bottom || document.getElementById('side-timer')) return;
  const box = el('div', { id: 'side-timer', class: 'side-timer', 'aria-live': 'polite' });
  bottom.prepend(box);
  let running = null; let titles = projects; let tick = null;

  const title = async (entry) => {
    if (!titles) {
      try { titles = (await getDocs(collection(db, 'projects'))).docs.map((d) => ({ id: d.id, ...d.data() })); } catch (err) { titles = []; }
    }
    const p = titles.find((x) => x.id === entry.projectId);
    let task = itemName(p, entry);
    if (p && entry.assetId && !task) {
      try { const snap = await getDoc(doc(db, 'projects', p.id, 'assets', entry.assetId)); task = snap.exists() ? snap.data().name : ''; } catch (err) { task = ''; }
    }
    return p ? [task, p.clientName, p.title].filter(Boolean).join(' \u00b7 ') : 'Timer';
  };
  const draw = async () => {
    clearInterval(tick);
    if (!running) {
      box.replaceChildren(el('a', { class: 'side-timer-start', href: pageUrl('time.html'), text: 'Start a timer' }));
      return;
    }
    const time = el('span', { class: 'side-timer-clock', text: clock(elapsed(running)) });
    box.replaceChildren(
      el('a', { class: 'side-timer-info', href: pageUrl('time.html'), title: 'Open the time tracker' },
        el('span', { class: 'side-timer-dot', 'aria-hidden': 'true' }), time,
        el('span', { class: 'side-timer-job', text: await title(running) })),
      el('button', { type: 'button', class: 'side-timer-stop', text: 'Stop', onclick: async (e) => {
        e.target.disabled = true;
        try { await stopTimer(running); } catch (err) { console.error(err); e.target.disabled = false; }
      } }));
    tick = setInterval(() => { time.textContent = clock(elapsed(running)); }, 1000);
  };
  const refresh = async () => {
    try { running = (await runningEntries())[0] || null; } catch (err) { running = null; }
    draw();
  };
  window.addEventListener(CHANGED, refresh);
  refresh();
}

// ---------- Timer form (time page and job cards) ----------
export function entryForm({ projects, entry = {}, fixedProject = null, onSaved, onDeleted, onCancel }) {
  const err = el('p', { class: 'message', hidden: true, 'data-kind': 'error' });
  const jobPick = el('select', { 'aria-label': 'Project' },
    [...projects].sort((a, b) => (a.clientName || '').localeCompare(b.clientName || '') || a.title.localeCompare(b.title))
      .map((p) => el('option', { value: p.id, selected: entry.projectId === p.id, text: `${p.clientName ? `${p.clientName} \u00b7 ` : ''}${p.title}` })));
  const assetPick = el('select', { 'aria-label': 'Task (optional)' });
  const fill = () => {
    const p = projects.find((x) => x.id === (fixedProject ? fixedProject.id : jobPick.value));
    assetPick.replaceChildren(...workOptions(el, p, itemKey(entry)));
    assetPick.disabled = assetPick.options.length < 2;
  };
  jobPick.addEventListener('change', fill); fill();
  const now = nowParts();
  const date = el('input', { type: 'date', value: entry.date || now.date, 'aria-label': 'Date' });
  const start = el('input', { type: 'time', value: entry.start || now.start, 'aria-label': 'Start time' });
  const secs = entry.seconds || 0;
  const h = el('input', { type: 'number', min: '0', max: '24', value: String(Math.floor(secs / 3600)), 'aria-label': 'Hours', inputmode: 'numeric' });
  const m = el('input', { type: 'number', min: '0', max: '59', step: '5', value: String(Math.round((secs % 3600) / 60)), 'aria-label': 'Minutes', inputmode: 'numeric' });
  const note = el('input', { value: entry.note || '', maxlength: '500', placeholder: 'What you worked on (optional)', 'aria-label': 'Note' });
  const save = el('button', { class: 'btn btn-dark btn-small', type: 'submit', text: entry.id ? 'Save changes' : 'Add time' });
  const field = (label, input) => el('div', {}, el('label', { class: 'small', text: label }), input);
  const show = (t) => { err.textContent = t; err.hidden = false; };
  return el('form', { class: 'session-form', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const seconds = (Number(h.value) || 0) * 3600 + (Number(m.value) || 0) * 60;
    if (!seconds) { show('Enter how long you worked.'); return; }
    if (seconds > MAX_SECONDS) { show('One entry can be at most 24 hours.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.value) || !/^\d{2}:\d{2}$/.test(start.value)) { show('Choose a date and start time.'); return; }
    save.disabled = true;
    try {
      onSaved(await saveEntry(entry.id ? entry : null, { projectId: fixedProject ? fixedProject.id : jobPick.value, ...fromKey(assetPick.value), date: date.value, start: start.value, seconds, note: note.value.trim() }));
    } catch (error) { console.error(error); show('That didn\u2019t save. Please try again.'); save.disabled = false; }
  } },
    err,
    el('div', { class: 'session-grid' },
      fixedProject ? null : field('Project', jobPick),
      field('For', assetPick), field('Date', date), field('Start', start),
      el('div', {}, el('label', { class: 'small', text: 'Time worked' }), el('div', { class: 'hm-inputs' }, h, el('span', { text: 'h' }), m, el('span', { text: 'min' }))),
      el('div', { class: 'session-note' }, field('Note', note))),
    el('div', { class: 'actions' }, save,
      onCancel ? el('button', { class: 'btn btn-outline btn-small', type: 'button', onclick: onCancel, text: 'Cancel' }) : null,
      entry.id && onDeleted ? el('button', { class: 'btn-link small', type: 'button', text: 'Delete', onclick: async () => {
        if (!window.confirm('Delete this time entry?')) return;
        try { await removeEntry(entry); onDeleted(entry); } catch (error) { console.error(error); show('Couldn\u2019t delete that.'); }
      } }) : null));
}

// ---------- Spreadsheet export (for invoicing) ----------
export function downloadCsv(entries, projects, filename) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Date', 'Start', 'Client', 'Project', 'Job or task', 'Billing', 'Hours', 'Time (h:mm)', 'Note']];
  for (const e of [...entries].sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))) {
    const p = projects.find((x) => x.id === e.projectId) || {};
    rows.push([e.date, e.start, p.clientName || '', p.title || 'Removed project', itemName(p, e), p.billing === 'hourly' ? 'Hourly' : 'Flat rate', hours(elapsed(e)).toFixed(2), hm(elapsed(e)), e.note || '']);
  }
  const blob = new Blob(['\uFEFF' + rows.map((r) => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `${filename}.csv`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
