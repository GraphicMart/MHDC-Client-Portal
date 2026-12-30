// Scheduled work time: shared by the dashboard (each job's "Scheduled time") and the calendar.
import { db } from './firebase-init.js';
import { collection, addDoc, updateDoc, deleteDoc, doc, serverTimestamp } from './vendor/firebase.js';
import { el } from './common.js';
import { workOptions, itemKey, fromKey, itemName } from './plan.js';

export const DURATIONS = [15, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480];

export function pad(n) { return String(n).padStart(2, '0'); }
export function isoDate(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
export function parseDate(s) { return new Date(`${s}T00:00:00`); }
export function toMinutes(hhmm) { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; }

export function timeLabel(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h < 12 ? 'a.m.' : 'p.m.';
  const hour = h % 12 || 12;
  return m ? `${hour}:${pad(m)} ${suffix}` : `${hour} ${suffix}`;
}
export function endTime(s) {
  const end = toMinutes(s.start) + s.minutes;
  return `${pad(Math.floor(end / 60) % 24)}:${pad(end % 60)}`;
}
export function durationLabel(min) {
  const h = Math.floor(min / 60); const m = min % 60;
  return [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
}
export function hoursLabel(min) {
  const h = Math.round((min / 60) * 10) / 10;
  return `${h} h`;
}
export function dayLabel(dateStr, opts = { weekday: 'short', month: 'short', day: 'numeric' }) {
  return parseDate(dateStr).toLocaleDateString('en-CA', opts);
}

// A steady, muted colour per client so their work is easy to spot on the calendar.
const COLOURS = ['#E06D2E', '#5B7B8C', '#8A6A9E', '#5E8B5A', '#B0893A', '#A25A6A', '#4F7F7A', '#836555'];
export function clientColour(clientId) {
  let h = 0;
  for (const ch of String(clientId || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLOURS[h % COLOURS.length];
}

// ---------- Saving ----------
function clean(data) {
  return {
    projectId: data.projectId,
    assetId: data.assetId || '',
    taskId: data.taskId || '',
    date: data.date,
    start: data.start,
    minutes: Number(data.minutes),
    note: (data.note || '').slice(0, 500),
    done: !!data.done,
    ...(data.auto ? { auto: true } : {})
  };
}
export async function saveSession(session, data) {
  const body = clean({ ...session, ...data });
  if (session && session.id) {
    await updateDoc(doc(db, 'schedule', session.id), { ...body, updatedAt: serverTimestamp() });
    return { ...session, ...body };
  }
  const ref = await addDoc(collection(db, 'schedule'), { ...body, createdAt: serverTimestamp() });
  return { id: ref.id, ...body };
}
export async function removeSession(session) {
  await deleteDoc(doc(db, 'schedule', session.id));
}

// ---------- The form ----------
// projects: [{ id, title, clientName, clientId, assets: [...] }]
// fixedProject: hide the job picker (used inside a job card).
// plan(projectId, itemKey, exceptSessionId): optional, returns { quoted (hours), scheduled (minutes), word } for
// a task ("t:id") or asset ("a:id"), to show how much time is left and suggest a length for new blocks.
export function sessionForm({ projects, session = {}, fixedProject = null, onSaved, onDeleted, onCancel, compact = false, plan = null }) {
  const err = el('p', { class: 'message', role: 'status', hidden: true });
  const today = isoDate(new Date());
  const jobPick = el('select', { 'aria-label': 'Project', required: true },
    [...projects].sort((a, b) => (a.clientName || '').localeCompare(b.clientName || '') || a.title.localeCompare(b.title))
      .map((p) => el('option', { value: p.id, selected: (session.projectId || '') === p.id, text: `${p.clientName ? `${p.clientName} \u00b7 ` : ''}${p.title}` })));
  const assetPick = el('select', { 'aria-label': 'Task (optional)' });
  const fillAssets = () => {
    const p = projects.find((x) => x.id === (fixedProject ? fixedProject.id : jobPick.value));
    assetPick.replaceChildren(...workOptions(el, p, itemKey(session)));
    assetPick.disabled = assetPick.options.length < 2;
  };
  jobPick.addEventListener('change', fillAssets);
  const date = el('input', { type: 'date', value: session.date || today, required: true, 'aria-label': 'Date' });
  const start = el('input', { type: 'time', value: session.start || '09:00', step: '900', required: true, 'aria-label': 'Start time' });
  const length = el('select', { 'aria-label': 'How long' },
    DURATIONS.map((m) => el('option', { value: String(m), selected: (session.minutes || 120) === m, text: durationLabel(m) })));
  if (session.minutes && !DURATIONS.includes(session.minutes)) length.prepend(el('option', { value: String(session.minutes), selected: true, text: durationLabel(session.minutes) }));
  const hint = el('p', { class: 'muted small plan-hint', hidden: true });
  let lengthTouched = !!session.id;
  length.addEventListener('change', () => { lengthTouched = true; });
  const setLength = (min) => {
    if (![...length.options].some((o) => Number(o.value) === min)) {
      const next = [...length.options].find((o) => Number(o.value) > min);
      length.insertBefore(el('option', { value: String(min), text: durationLabel(min) }), next || null);
    }
    length.value = String(min);
  };
  const updateHint = () => {
    if (!plan) return;
    const projectId = fixedProject ? fixedProject.id : jobPick.value;
    const info = projectId && assetPick.value ? plan(projectId, assetPick.value, session.id || '') : null;
    if (!info || !info.quoted) { hint.hidden = true; return; }
    const left = info.quoted * 60 - info.scheduled;
    const h = (m) => { const r = Math.round((m / 60) * 100) / 100; return `${r} h`; };
    hint.textContent = [`${h(info.quoted * 60)} ${info.word || 'quoted'}`, info.scheduled ? `${h(info.scheduled)} already scheduled` : 'nothing scheduled yet',
      left > 0 ? `${h(left)} left` : left < 0 ? `${h(-left)} more than ${info.word || 'quoted'}` : 'fully scheduled'].join(' \u00b7 ');
    hint.hidden = false;
    const suggest = Math.min(Math.round(left / 15) * 15, 480);
    if (!lengthTouched && suggest >= 15) setLength(suggest);
  };
  assetPick.addEventListener('change', updateHint);
  jobPick.addEventListener('change', updateHint);
  const note = el('input', { value: session.note || '', maxlength: '500', placeholder: 'What you\u2019ll work on (optional)', 'aria-label': 'Note' });
  const save = el('button', { class: 'btn btn-dark btn-small', type: 'submit', text: session.id ? 'Save changes' : 'Schedule' });
  fillAssets();
  updateHint();

  const field = (label, input) => el('div', {}, el('label', { class: 'small', text: label }), input);
  const form = el('form', { class: 'session-form' + (compact ? ' is-compact' : ''), novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const projectId = fixedProject ? fixedProject.id : jobPick.value;
    if (!projectId) { show('Choose a project first.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.value)) { show('Choose a date.'); return; }
    if (!/^\d{2}:\d{2}$/.test(start.value)) { show('Choose a start time.'); return; }
    if (toMinutes(start.value) + Number(length.value) > 24 * 60) { show('That runs past midnight. Choose an earlier start or a shorter block.'); return; }
    save.disabled = true;
    try {
      const saved = await saveSession(session.id ? session : null, { projectId, ...fromKey(assetPick.value), date: date.value, start: start.value, minutes: Number(length.value), note: note.value.trim(), done: !!session.done });
      if (onSaved) onSaved(saved);
    } catch (error) {
      console.error(error);
      show('That didn\u2019t save. Please try again.');
    } finally { save.disabled = false; }
  } },
    err,
    el('div', { class: 'session-grid' },
      fixedProject ? null : field('Project', jobPick),
      field('For', assetPick),
      field('Date', date),
      field('Start', start),
      field('How long', length),
      el('div', { class: 'session-note' }, field('Note', note))),
    hint,
    el('div', { class: 'actions' },
      save,
      onCancel ? el('button', { class: 'btn btn-outline btn-small', type: 'button', onclick: onCancel, text: 'Cancel' }) : null,
      session.id && onDeleted ? el('button', { class: 'btn-link small', type: 'button', text: 'Delete', onclick: async () => {
        if (!window.confirm('Remove this scheduled time?')) return;
        try { await removeSession(session); onDeleted(session); } catch (error) { console.error(error); show('Couldn\u2019t remove that.'); }
      } }) : null));
  function show(text) { err.textContent = text; err.className = 'message error'; err.hidden = false; }
  return form;
}

// ---------- Calendar file (.ics) ----------
function icsText(v) { return String(v).replace(/[\\;,]/g, (m) => `\\${m}`).replace(/\r?\n/g, '\\n'); }
export function downloadSchedule(sessions, projects, filename = 'mhdc-schedule') {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MH Design Co.//Client portal//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const s of sessions) {
    const p = projects.find((x) => x.id === s.projectId);
    if (!p) continue;
    const what = itemName(p, s);
    const local = (dateStr, hhmm) => `${dateStr.replace(/-/g, '')}T${hhmm.replace(':', '')}00`;
    const endMin = toMinutes(s.start) + s.minutes;
    lines.push('BEGIN:VEVENT', `UID:session-${s.id}@mhdesignco.ca`, `DTSTAMP:${stamp}`,
      `DTSTART:${local(s.date, s.start)}`, `DTEND:${local(s.date, `${pad(Math.floor(endMin / 60))}:${pad(endMin % 60)}`)}`,
      `SUMMARY:${icsText(`${p.clientName ? `${p.clientName}: ` : ''}${what || p.title}`)}`,
      `DESCRIPTION:${icsText([p.title, s.note].filter(Boolean).join(' \u2013 '))}`,
      'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/calendar' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${filename}.ics`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
