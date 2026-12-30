import { db } from '../firebase-init.js';
import { collection, getDocs } from '../vendor/firebase.js';
import { el, currentUser, isAdmin, pageUrl, signOutAndLeave, showMessage } from '../common.js';
import { isoDate, parseDate, timeLabel, clientColour } from '../schedule.js';
import { loadDetails } from '../details.js';
import { hrs, planWord, planItems, planOf, workOptions, fromKey, itemName } from '../plan.js';
import { CHANGED, clock, hm, hours, elapsed, loadEntries, startTimer, stopTimer, removeEntry, entryForm, downloadCsv, mountSidebarTimer } from '../timer.js';

const message = document.getElementById('message');
let projects = [];
let details = {};
let entries = [];
let tick = null;

const user = await currentUser();
if (!user) {
  window.location.replace(pageUrl('index.html'));
} else if (!(await isAdmin(user))) {
  window.location.replace(pageUrl('client.html'));
} else {
  document.getElementById('loading').hidden = true;
  document.getElementById('app').hidden = false;
  setUp();
  await loadAll();
}

async function loadAll() {
  try {
    const snap = await getDocs(collection(db, 'projects'));
    projects = snap.docs.map((d) => ({ id: d.id, assets: [], ...d.data() }));
    await Promise.all(projects.filter((p) => p.kind !== 'brand').map(async (p) => {
      const a = await getDocs(collection(db, 'projects', p.id, 'assets'));
      p.assets = a.docs.map((d) => ({ id: d.id, ...d.data() })).sort((x, y) => (x.order || 0) - (y.order || 0));
    }));
    entries = await loadEntries();
    details = await loadDetails().catch((err) => { console.warn(err); return {}; });
    mountSidebarTimer(projects);
    const clientPick = document.getElementById('t-client');
    const names = [...new Map(projects.map((p) => [p.clientId, p.clientName || 'Client'])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    clientPick.replaceChildren(el('option', { value: '', text: 'All clients' }), ...names.map(([id, name]) => el('option', { value: id, text: name })));
    const wanted = new URLSearchParams(window.location.search).get('project');
    if (wanted && projects.some((p) => p.id === wanted)) {
      document.getElementById('range').value = 'all';
      fillJobs(); document.getElementById('t-job').value = wanted;
    } else fillJobs();
    render();
  } catch (err) {
    console.error(err);
    showMessage(message, 'Couldn\u2019t load your time. Check that the latest database rules are published (see the README).', 'error');
  }
}

function project(id) { return projects.find((p) => p.id === id); }
function jobName(p) { return p ? `${p.clientName ? `${p.clientName} \u00b7 ` : ''}${p.title}` : 'Removed project'; }
function fillJobs() {
  const c = document.getElementById('t-client').value;
  const pick = document.getElementById('t-job'); const keep = pick.value;
  const list = projects.filter((p) => !c || p.clientId === c).sort((a, b) => jobName(a).localeCompare(jobName(b)));
  pick.replaceChildren(el('option', { value: '', text: 'All projects' }), ...list.map((p) => el('option', { value: p.id, text: c ? p.title : jobName(p) })));
  if (list.some((p) => p.id === keep)) pick.value = keep;
}

// ---------- The timer ----------
function renderTimer() {
  clearInterval(tick);
  const box = document.getElementById('timer-card');
  const running = entries.find((e) => e.running);
  if (running) {
    const p = project(running.projectId);
    const what = itemName(p, running);
    const time = el('div', { class: 'timer-clock', text: clock(elapsed(running)) });
    box.classList.add('is-running');
    box.replaceChildren(
      el('div', { class: 'timer-now' },
        el('span', { class: 'side-timer-dot', 'aria-hidden': 'true' }),
        el('div', {}, time,
          el('div', { style: 'font-weight:500', text: jobName(p) + (what ? ` \u00b7 ${what}` : '') }),
          el('div', { class: 'muted small', text: `Started ${timeLabel(running.start)}${running.note ? ` \u00b7 ${running.note}` : ''}` }))),
      el('div', { class: 'actions' },
        el('button', { class: 'btn btn-primary', type: 'button', text: 'Stop', onclick: async (e) => {
          e.target.disabled = true;
          try { const done = await stopTimer(running); if (done) showMessage(message, done.discarded ? 'The timer ran under a minute, so nothing was saved.' : `Saved ${hm(done.seconds)} on ${jobName(p)}.`, 'success'); } catch (err) { console.error(err); e.target.disabled = false; }
        } }),
        el('button', { class: 'btn-link small', type: 'button', text: 'Discard', onclick: async () => {
          if (!window.confirm('Throw away this timer without saving the time?')) return;
          await removeEntry(running);
        } })));
    tick = setInterval(() => { time.textContent = clock(elapsed(running)); }, 1000);
    return;
  }
  box.classList.remove('is-running');
  if (!projects.length) { box.replaceChildren(el('p', { class: 'muted', style: 'margin:0', text: 'Create a job or brand project on the dashboard first, then time your work here.' })); return; }
  // Start: the job you timed most recently comes first.
  const recent = [...entries].sort((a, b) => (b.date + b.start).localeCompare(a.date + a.start))[0];
  const jobPick = el('select', { 'aria-label': 'Job to time' },
    [...projects].sort((a, b) => jobName(a).localeCompare(jobName(b)))
      .map((p) => el('option', { value: p.id, selected: recent && recent.projectId === p.id, text: jobName(p) })));
  const assetPick = el('select', { 'aria-label': 'Task (optional)' });
  const fill = () => {
    assetPick.replaceChildren(...workOptions(el, project(jobPick.value)));
    assetPick.disabled = assetPick.options.length < 2;
  };
  jobPick.addEventListener('change', fill); fill();
  const note = el('input', { maxlength: '500', placeholder: 'What are you working on? (optional)', 'aria-label': 'Note' });
  box.replaceChildren(el('form', { class: 'timer-start', onsubmit: async (e) => {
    e.preventDefault();
    const b = e.target.querySelector('button'); b.disabled = true;
    try { await startTimer({ projectId: jobPick.value, ...fromKey(assetPick.value), note: note.value.trim() }); showMessage(message, ''); }
    catch (err) { console.error(err); b.disabled = false; showMessage(message, 'The timer didn\u2019t start. Please try again.', 'error'); }
  } }, jobPick, assetPick, note, el('button', { class: 'btn btn-primary', type: 'submit', text: 'Start timer' })));
}

// ---------- The list ----------
function rangeBounds() {
  const r = document.getElementById('range').value;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const sunday = new Date(t); sunday.setDate(t.getDate() - t.getDay());
  const add = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  if (r === 'week') return [sunday, add(sunday, 6), 'this week'];
  if (r === 'lastweek') return [add(sunday, -7), add(sunday, -1), 'last week'];
  if (r === 'month') return [new Date(t.getFullYear(), t.getMonth(), 1), new Date(t.getFullYear(), t.getMonth() + 1, 0), 'this month'];
  if (r === 'lastmonth') return [new Date(t.getFullYear(), t.getMonth() - 1, 1), new Date(t.getFullYear(), t.getMonth(), 0), 'last month'];
  if (r === 'year') return [new Date(t.getFullYear(), 0, 1), new Date(t.getFullYear(), 11, 31), 'this year'];
  return [null, null, 'in total'];
}
function shown() {
  const [from, to] = rangeBounds();
  const c = document.getElementById('t-client').value; const j = document.getElementById('t-job').value;
  return entries.filter((e) => {
    const p = project(e.projectId);
    if (c && (!p || p.clientId !== c)) return false;
    if (j && e.projectId !== j) return false;
    if (from && (e.date < isoDate(from) || e.date > isoDate(to))) return false;
    return true;
  });
}

// With one job selected: time on each task, against the hours allotted or quoted for it.
function taskBreakdown(label) {
  const id = document.getElementById('t-job').value;
  const p = id && project(id);
  if (!p) return null;
  const items = planItems(details, p);
  if (!items.length) return null;
  const inRange = shown();
  const word = planWord(p);
  const general = (e) => !e.taskId && !e.assetId;
  const rows = items.map((it) => {
    const range = planOf({ details, sessions: [], entries: inRange, elapsed }, p, it.key).spent;
    const all = planOf({ details, sessions: [], entries, elapsed }, p, it.key).spent;
    return { a: { name: it.name, status: it.done ? 'Done' : '' }, range, all, q: it.quoted };
  });
  const gRange = inRange.filter(general).reduce((n, e) => n + elapsed(e), 0);
  const gAll = entries.filter((e) => e.projectId === p.id && general(e)).reduce((n, e) => n + elapsed(e), 0);
  rows.push({ a: { name: 'Whole project (no task chosen)' }, range: gRange, all: gAll, q: 0 });
  const kept = rows.filter((r) => r.all || r.q);
  if (!kept.length) return null;
  rows.length = 0; rows.push(...kept);
  if (!rows.length) return null;
  return el('div', { class: 'time-tasks' },
    el('div', { class: 'time-tasks-head muted small' }, el('span', { text: 'Task' }), el('span', { text: label.replace(/^in total$/, 'Total') }), el('span', { text: `All time, of ${word}` })),
    rows.map(({ a, range, all, q }) => {
      const over = q && all / 3600 > q;
      return el('div', { class: 'time-task' + (a.status === 'Done' ? ' is-done' : '') },
        el('span', { class: 'time-task-name', text: a.name }),
        el('span', { class: 'time-task-num', text: range ? hm(range) : '\u2013' }),
        el('span', { class: 'time-task-num' + (over ? ' is-over' : ''), text: q ? `${hrs(all / 3600)} of ${hrs(q)}${over ? ` (${hrs(all / 3600 - q)} over)` : ''}` : hrs(all / 3600) }));
    }));
}

function render() {
  renderTimer();
  const list = shown();
  const [, , label] = rangeBounds();
  const total = list.reduce((n, e) => n + elapsed(e), 0);

  // Totals by job, hourly-billed jobs flagged (those are the ones you invoice by time).
  const byJob = new Map();
  for (const e of list) byJob.set(e.projectId, (byJob.get(e.projectId) || 0) + elapsed(e));
  const rows = [...byJob.entries()].sort((a, b) => b[1] - a[1]);
  const totals = document.getElementById('totals');
  totals.replaceChildren(el('section', { class: 'card time-totals' },
    el('div', { class: 'time-total' }, el('span', { class: 'time-big', text: hm(total) }), el('span', { class: 'muted', text: `${label} \u00b7 ${hours(total)} h` })),
    rows.length ? el('div', { class: 'time-jobs' }, rows.map(([id, secs]) => {
      const p = project(id);
      return el('div', { class: 'time-job' },
        el('span', { class: 'time-swatch', style: `background:${clientColour(p && p.clientId)}` }),
        el('span', { class: 'time-job-name', text: jobName(p) }),
        p && p.billing === 'hourly' ? el('span', { class: 'chip waiting', text: 'Hourly' }) : null,
        el('span', { class: 'time-job-hours', text: `${hm(secs)}  \u00b7  ${hours(secs)} h` }));
    })) : null,
    taskBreakdown(label)));

  const box = document.getElementById('entries');
  box.replaceChildren();
  if (!list.length) { box.append(el('p', { class: 'muted', style: 'margin:0', text: `No time tracked ${label}${document.getElementById('t-job').value || document.getElementById('t-client').value ? ' for this selection' : ''}.` })); return; }
  const days = [...new Set(list.map((e) => e.date))].sort().reverse();
  for (const d of days) {
    const dayList = list.filter((e) => e.date === d).sort((a, b) => b.start.localeCompare(a.start));
    const dayTotal = dayList.reduce((n, e) => n + elapsed(e), 0);
    box.append(el('section', { class: 'card time-day' },
      el('div', { class: 'row-between' },
        el('h3', { class: 'hub-title', style: 'margin:0', text: parseDate(d).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) }),
        el('span', { class: 'muted', text: hm(dayTotal) })),
      dayList.map((e) => {
        const p = project(e.projectId); const what = itemName(p, e);
        const row = el('div', { class: 'time-entry' + (e.running ? ' is-running' : '') },
          el('span', { class: 'time-swatch', style: `background:${clientColour(p && p.clientId)}` }),
          el('span', { class: 'time-entry-main' },
            el('span', { style: 'font-weight:500', text: jobName(p) + (what ? ` \u00b7 ${what}` : '') }),
            el('span', { class: 'muted small', text: `${timeLabel(e.start)}${e.note ? ` \u00b7 ${e.note}` : ''}` })),
          el('span', { class: 'time-entry-dur', text: e.running ? 'Running' : hm(elapsed(e)) }),
          e.running ? el('span', {}) : el('button', { type: 'button', class: 'btn-link small', text: 'Edit', onclick: () => {
            row.replaceWith(entryForm({ projects, entry: e,
              onSaved: (saved) => { Object.assign(e, saved); showMessage(message, 'Saved.', 'success'); render(); },
              onDeleted: () => { showMessage(message, 'Deleted.', 'success'); },
              onCancel: render }));
          } }));
        return row;
      })));
  }
}

function setUp() {
  document.getElementById('signout').addEventListener('click', signOutAndLeave);
  document.getElementById('range').addEventListener('input', render);
  document.getElementById('t-client').addEventListener('input', () => { fillJobs(); render(); });
  document.getElementById('t-job').addEventListener('input', render);
  document.getElementById('add').addEventListener('click', () => {
    const area = document.getElementById('form-area');
    if (!projects.length) return;
    const j = document.getElementById('t-job').value;
    area.replaceChildren(el('section', { class: 'card stack', style: 'margin-bottom:18px;gap:10px' },
      el('h2', { style: 'font-size:18px', text: 'Add time manually' }),
      el('p', { class: 'muted small', style: 'margin:0', text: 'For work you forgot to time, or did away from the computer.' }),
      entryForm({ projects, entry: j ? { projectId: j } : {},
        onSaved: (saved) => { area.replaceChildren(); showMessage(message, `Added ${hm(saved.seconds)}.`, 'success'); },
        onCancel: () => area.replaceChildren() })));
    area.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  document.getElementById('export').addEventListener('click', () => {
    const list = shown().filter((e) => !e.running);
    if (!list.length) { showMessage(message, 'No finished time entries to download for this selection.', 'error'); return; }
    const [, , label] = rangeBounds();
    downloadCsv(list, projects, `mhdc-time-${label.replace(/\s+/g, '-')}-${isoDate(new Date())}`);
    showMessage(message, `Downloaded ${list.length} entr${list.length === 1 ? 'y' : 'ies'}. The spreadsheet opens in Excel, Numbers or Google Sheets; the Hours column is ready to multiply by your rate.`, 'success');
  });
  // Any timer change (here, in the sidebar, or another page) reloads the entries.
  window.addEventListener(CHANGED, async () => { entries = await loadEntries(); render(); });
}
