import { db } from '../firebase-init.js';
import { collection, getDocs, addDoc, updateDoc, deleteDoc, doc, serverTimestamp, writeBatch, query, where } from '../vendor/firebase.js';
import { sessionForm, saveSession, timeLabel, endTime, durationLabel, hoursLabel, dayLabel, isoDate } from '../schedule.js';
import { CHANGED, clock, hm, hours, elapsed, loadEntries, startTimer, stopTimer, entryForm, mountSidebarTimer } from '../timer.js';
import { loadDetails, saveDetails, notesText, notesForm } from '../details.js';
import { autoBook, releaseFuture, blockLabel, loadWork } from '../autoplan.js';
import { sendProposalEmail, sendDecisionEmail } from '../alert.js';
import { modal, field as dialogField } from '../dialog.js';
import { proofsBlock, loadProofs, deleteProofsOf, addMissingThumbs, proofForAsset, proofThumb } from '../proofs-admin.js';
import { STATUS_STUDIO, latestOfEach } from '../proofs.js';
import { quoteOf, withSpec, hrs, planWord, tasksOf, planItems, planOf, itemName, DEFAULT_STEPS, statusFromSteps } from '../plan.js';
import { STAGES, STAGE_LONG, JOB_STATUSES, ASSET_TYPES, statusClass, el, currentUser, isAdmin, pageUrl, signOutAndLeave, formatDate, showMessage } from '../common.js';

const message = document.getElementById('message');
let clients = [];
let projects = [];          // brand projects and jobs
let checklists = [];       // onboarding checklist templates
let library = [];          // document library (for step links)
let sessions = [];         // scheduled work time
let requests = [];         // work requests from clients
let timeEntries = [];      // tracked work time
let details = {};          // studio-only job details and asset specs, by project id
const editingNotes = new Set(); // job ids and asset ids whose notes are open for editing
const openTime = new Set();
let editing = null;        // project being edited in the form
const openSchedules = new Set();
const editingAssets = new Set();
const editingTasks = new Set();
const openTasks = new Set();   // tasks unfolded to show their notes and assets
let scheduleFor = null;    // { projectId, key }: open the schedule form for this task or asset
let view = 'list';
const openOnboarding = new Set();
const openNotesPanel = new Set(); // jobs whose Notes tab is open
let headerTick = null;
const openJobs = new Set(); // which job cards are expanded

const isJob = (p) => p.kind !== 'brand'; // 'job' (and older 'small' entries)
const newId = () => Math.random().toString(36).slice(2, 10);

// ---------- Start up ----------
const user = await currentUser();
if (!user) {
  window.location.replace(pageUrl('index.html'));
} else if (!(await isAdmin(user))) {
  window.location.replace(pageUrl('client.html'));
} else {
  document.getElementById('loading').hidden = true;
  document.getElementById('app').hidden = false;
  window.addEventListener(CHANGED, async () => { timeEntries = await loadEntries(); render(); });
  document.getElementById('today').textContent = new Date().toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' });
  setUpFilters();
  await loadAll();
  mountSidebarTimer(projects);
}

async function loadAll() {
  try {
    const [clientSnap, projectSnap, listSnap, librarySnap, scheduleSnap] = await Promise.all([
      getDocs(collection(db, 'clients')),
      getDocs(collection(db, 'projects')),
      getDocs(collection(db, 'checklists')),
      getDocs(collection(db, 'library')),
      getDocs(collection(db, 'schedule'))
    ]);
    sessions = scheduleSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    requests = await getDocs(collection(db, 'requests')).then((snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() })))
      .catch((err) => { console.warn('Requests need the latest database rules:', err); return []; });
    timeEntries = await loadEntries();
    details = await loadDetails();
    await loadWork();
    checklists = listSnap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.name.localeCompare(b.name));
    library = librarySnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    clients = clientSnap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.name.localeCompare(b.name));
    projects = projectSnap.docs.map((d) => ({ id: d.id, groups: [], assets: [], ...d.data() }));
    await Promise.all(projects.map(async (p) => {
      const snap = await getDocs(collection(db, 'projects', p.id, 'feedback'));
      p.openFeedback = snap.docs.filter((d) => d.data().status === 'open').length;
      p.feedbackCount = snap.size;
    }));
    await Promise.all(projects.filter(isJob).map(async (p) => {
      const snap = await getDocs(collection(db, 'projects', p.id, 'assets'));
      p.assets = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order || 0) - (b.order || 0));
    }));
    // Move older jobs to the section/task/step layout (once per job).
    for (const p of projects.filter((x) => isJob(x) && tasksOf(x).some((g) => !g.section))) {
      await upgradeLayout(p).catch((err) => console.error('Layout upgrade failed for', p.id, err));
    }
    await loadProofs(projects);
    render();
    addMissingThumbs(projects, render);
    await setUpAgreed();
  } catch (err) {
    console.error(err);
    showMessage(message, 'Couldn\u2019t load your data. Check that the latest database rules are published (see the README).', 'error');
  }
}

// ---------- Dates ----------
function dayStart(offset = 0) {
  const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + offset); return d;
}
function dueState(due) {
  if (!due) return 'none';
  const d = new Date(due + 'T00:00:00');
  if (d < dayStart()) return 'overdue';
  if (d <= dayStart(7)) return 'week';
  return 'later';
}

// ---------- Rendering ----------
function render() {
  const brand = projects.filter((p) => !isJob(p));
  const jobs = projects.filter(isJob);
  const openAssets = jobs.flatMap((j) => j.assets.filter((a) => a.status !== 'Done'));
  document.getElementById('stat-brand').textContent = brand.filter((p) => (p.stage || 1) < 9).length;
  document.getElementById('stat-jobs').textContent = jobs.filter((j) => !j.assets.length || j.assets.some((a) => a.status !== 'Done')).length;
  document.getElementById('stat-due').textContent = openAssets.filter((a) => ['overdue', 'week'].includes(dueState(a.due))).length;
  document.getElementById('stat-waiting').textContent = openAssets.filter((a) => a.status === 'Waiting on client').length;
  document.getElementById('stat-feedback').textContent = projects.reduce((n, p) => n + (p.openFeedback || 0), 0);
  fillClientSelects();
  renderRequests();
  renderBrand(brand);
  renderJobs();
  renderClientRows();
}

function visibleToggle(p) {
  return el('label', { class: 'check small' },
    el('input', { type: 'checkbox', checked: !!p.visibleToClient, onchange: (e) => saveProject(p, { visibleToClient: e.target.checked }) }),
    'Client can see this',
    p.clientEmail ? null : el('span', { class: 'muted no-email', title: 'Add their email on the Clients page and this project updates automatically', text: ' \u00b7 no client email yet, so they can\u2019t sign in' }));
}

function renderBrand(list) {
  const box = document.getElementById('brand-list');
  box.replaceChildren();
  if (!list.length) {
    box.append(el('div', { class: 'card empty', text: 'No brand projects yet. Start one with \u201cNew brand project\u201d.' }));
    return;
  }
  list.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  for (const p of list) {
    const stage = p.stage || 1;
    box.append(el('article', { class: 'card' },
      el('div', { class: 'row-between' },
        el('div', {}, el('div', { class: 'eyebrow', text: p.clientName || 'Client' }), el('h3', { class: 'job-title', text: p.title }), noteLine(p)),
        el('div', { class: 'job-meta' }, headerTimer(p), el('span', { class: 'muted', text: p.due ? `Due ${formatDate(p.due)}` : 'No due date' }))),
      el('div', { class: 'segments', role: 'img', 'aria-label': `Stage ${stage} of 9: ${STAGE_LONG[stage - 1]}` },
        STAGES.map((_, i) => el('span', { class: i < stage - 1 ? 'done' : i === stage - 1 ? 'now' : '' }))),
      el('div', { class: 'row-between' },
        el('select', { class: 'compact', 'aria-label': `Stage for ${p.title}`, onchange: (e) => saveProject(p, { stage: Number(e.target.value) }) },
          STAGE_LONG.map((name, i) => el('option', { value: String(i + 1), selected: stage === i + 1, text: `Stage ${i + 1} of 9: ${name}` }))),
        el('div', { class: 'actions' }, feedbackLink(p), visibleToggle(p),
          el('button', { type: 'button', class: 'btn btn-outline btn-small', onclick: () => openProjectForm('brand', p), text: 'Edit details' }),
          el('button', { type: 'button', class: 'btn-link danger-link', onclick: () => deleteProject(p), text: 'Delete' }))),
      ...jobTabs(p)
    ));
  }
}

// Filters
function filters() {
  return {
    search: document.getElementById('f-search').value.trim().toLowerCase(),
    client: document.getElementById('f-client').value,
    type: document.getElementById('f-type').value,
    status: document.getElementById('f-status').value,
    due: document.getElementById('f-due').value
  };
}
function filtersActive(f) { return !!(f.search || f.client || f.type || f.status || f.due); }
function assetMatches(a, job, f) {
  if (f.client && job.clientId !== f.client) return false;
  if (f.type && a.type !== f.type) return false;
  if (f.status && a.status !== f.status) return false;
  if (f.due && dueState(a.due) !== f.due) return false;
  if (f.search && !(a.name.toLowerCase().includes(f.search) || job.title.toLowerCase().includes(f.search))) return false;
  return true;
}

function renderJobs() {
  const area = document.getElementById('jobs-area');
  area.replaceChildren();
  const f = filters();
  const jobs = projects.filter(isJob).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  if (!jobs.length) {
    area.append(el('div', { class: 'card empty', text: 'No projects yet. Add one with \u201cNew project\u201d.' }));
    return;
  }
  // Each job with only the assets that match the filters.
  const shown = jobs.map((job) => ({ job, assets: job.assets.filter((a) => assetMatches(a, job, f)) }))
    .filter(({ job, assets }) => !filtersActive(f) || assets.length
      || (!f.type && !f.status && !f.due && (!f.client || job.clientId === f.client) && (!f.search || job.title.toLowerCase().includes(f.search))));
  if (!shown.length) {
    area.append(el('div', { class: 'card empty', text: 'Nothing matches these filters.' }));
    return;
  }
  if (view === 'board') area.append(renderBoard(shown));
  else if (view === 'client') {
    for (const c of clients) {
      const mine = shown.filter((s) => s.job.clientId === c.id);
      if (!mine.length) continue;
      area.append(el('h3', { class: 'client-heading', text: c.name }), el('div', { class: 'stack' }, mine.map((s) => jobCard(s.job, s.assets, f))));
    }
  } else {
    area.append(el('div', { class: 'stack' }, shown.map((s) => jobCard(s.job, s.assets, f))));
  }
}

// Progress counts tasks done.
function progress(job) {
  const total = job.assets.length;
  const done = job.assets.filter((a) => a.status === 'Done').length;
  return { pct: total ? Math.round((done / total) * 100) : 0, label: total ? `${done} of ${total} tasks done` : 'No tasks yet' };
}

function jobCard(job, assets, f) {
  const { pct, label: progressLabel } = progress(job);
  const open = openJobs.has(job.id) || filtersActive(f);
  const details = el('details', { class: 'job card', open, ontoggle: (e) => { if (e.target.open) openJobs.add(job.id); else openJobs.delete(job.id); } });
  details.append(el('summary', {},
    el('div', { class: 'job-summary' },
      el('div', {}, el('div', { class: 'eyebrow', text: job.clientName || 'Client' }),
        el('div', { class: 'job-title-row' }, el('h3', { class: 'job-title', text: job.title }), titleActions(job)), noteLine(job)),
      el('div', { class: 'job-meta' },
        job.openFeedback ? el('span', { class: 'chip waiting', text: `${job.openFeedback} feedback open` }) : null,
        nextSessionChip(job),
        headerTimer(job),
        el('span', { class: 'muted', text: progressLabel }),
        el('span', { class: 'muted', text: job.due ? `Due ${formatDate(job.due)}` : '' }))),
    el('div', { class: 'bar', role: 'img', 'aria-label': `${pct}% done` }, el('span', { style: `width:${pct}%` }))));

  const body = el('div', { class: 'job-body' });
  body.append(...jobTabs(job));
  // Tasks outside a section first, then each section with its tasks.
  const sections = tasksOf(job);
  const loose = assets.filter((a) => !sections.some((s) => s.id === a.groupId));
  if (loose.length) body.append(el('div', { class: 'task-list' }, loose.map((a) => taskRow(job, a))));
  for (const sec of sections) {
    const list = assets.filter((a) => a.groupId === sec.id);
    if (!list.length && filtersActive(f)) continue;
    body.append(el('div', { class: 'job-section' }, sectionHead(job, sec),
      list.length ? el('div', { class: 'task-list' }, list.map((a) => taskRow(job, a)))
        : el('p', { class: 'muted small job-section-empty', text: 'No tasks in this job yet.' })));
  }
  if (!job.assets.length && !sections.length) body.append(el('div', { class: 'muted small-pad', text: 'Use \u201cAdd job\u201d beside the project name for each piece of work, like \u201cSocial media campaign\u201d, then \u201cAdd task\u201d on the job for each thing to make, like \u201cNewspaper ad\u201d. Each task gets your standard steps. Small projects can skip jobs and add tasks directly.' }));

  body.append(jobActions(job));
  details.append(body);
  return details;
}

// One task: name, step progress, type, status, due date and actions. Click the name to show its steps and notes.
function stepPeek(a) {
  const steps = a.steps || [];
  if (!steps.length) return '';
  const n = steps.filter((x) => x.done).length;
  if (n === steps.length) return `All ${n} steps done`;
  const next = steps.find((x) => !x.done);
  return `${next.name} \u00b7 ${n} of ${steps.length} steps`;
}
function taskRow(job, a) {
  if (editingAssets.has(a.id)) return taskEditRow(job, a);
  const unfolded = openTasks.has(a.id) || editingNotes.has(a.id);
  const note = notesText((det(job).specs || {})[a.id]);
  const running = timeEntries.find((e) => e.running);
  const timingThis = running && running.projectId === job.id && (running.assetId === a.id || (!running.assetId && running.taskId === a.id));
  const toggle = () => { if (openTasks.has(a.id)) openTasks.delete(a.id); else openTasks.add(a.id); openJobs.add(job.id); render(); };
  const peek = stepPeek(a);
  const row = el('div', { class: 'asset task-row' + (a.status === 'Done' ? ' is-done' : '') + (timingThis ? ' is-timing' : '') },
    el('div', { class: 'asset-name' },
      el('button', { type: 'button', class: 'task-toggle', 'aria-expanded': String(unfolded), title: unfolded ? 'Hide steps and notes' : 'Show steps and notes', onclick: toggle },
        el('span', { class: 'task-name', text: a.name }),
        !unfolded && (peek || note) ? el('span', { class: 'task-peek muted small', text: [peek, note && !peek ? 'notes' : ''].filter(Boolean).join('') }) : null),
      a.hidden ? el('span', { class: 'chip hidden-chip', text: 'Hidden from client' }) : null,
      planLine(job, `a:${a.id}`),
      assetProof(job, a)),
    el('span', { class: 'chip type', text: a.type }),
    el('select', { class: 'compact', 'aria-label': `Status for ${a.name}`, onchange: (e) => saveAsset(job, a, { status: e.target.value }) },
      JOB_STATUSES.map((s) => el('option', { selected: a.status === s, text: s }))),
    el('input', { type: 'date', class: 'compact', value: a.due || '', 'aria-label': `Due date for ${a.name}`, onchange: (e) => saveAsset(job, a, { due: e.target.value }) }),
    el('div', { class: 'asset-actions' },
      a.status === 'Done' && !timingThis ? null : timerButton(job, { assetId: a.id }, a.name, timingThis, running),
      a.status === 'Done' ? null : el('button', { type: 'button', class: 'btn-link small', text: 'Schedule', onclick: () => {
        scheduleFor = { projectId: job.id, key: `a:${a.id}` }; openSchedules.add(job.id); openJobs.add(job.id); render();
        const form = document.querySelector('.schedule-block[open] .session-form');
        if (form) form.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } }),
      el('button', { type: 'button', class: 'btn-link small', onclick: () => { editingAssets.add(a.id); openJobs.add(job.id); render(); }, text: 'Edit' }),
      el('button', { type: 'button', class: 'btn-link small', onclick: () => saveAsset(job, a, { hidden: !a.hidden }), text: a.hidden ? 'Show to client' : 'Hide from client' }),
      el('button', { type: 'button', class: 'btn-link small', onclick: () => deleteAsset(job, a), text: 'Delete' })));
  if (!unfolded) return row;
  return el('div', { class: 'task-item is-open' }, row, taskPanel(job, a, note));
}

// Inside an open task: its steps (the client sees these) and your private notes.
function taskPanel(job, a, note) {
  const steps = a.steps || [];
  const saveSteps = (next) => saveAsset(job, a, { steps: next, status: statusFromSteps(next, a.status) });
  const stepInput = el('input', { maxlength: '80', placeholder: 'Add a step', 'aria-label': `New step for ${a.name}`, autocomplete: 'off' });
  const addStep = el('form', { class: 'step-add', onsubmit: (e) => {
    e.preventDefault();
    const n = stepInput.value.trim().slice(0, 80);
    if (!n) return;
    if (steps.length >= 12) { showMessage(message, 'A task can have up to 12 steps.', 'error'); return; }
    openTasks.add(a.id);
    saveSteps([...steps, { name: n, done: false }]);
  } }, stepInput, el('button', { class: 'btn-link small', type: 'submit', text: 'Add' }));
  const notesArea = editingNotes.has(a.id)
    ? notesForm(note, { label: `Notes for ${a.name}`, placeholder: 'Sizes, supplier, publisher deadline, anything to remember\u2026 Only you see these.',
      onSave: async (value) => { editingNotes.delete(a.id); openJobs.add(job.id); await saveDet(job, { specs: withSpec(det(job).specs, a.id, { notes: value }) }); },
      onCancel: () => { editingNotes.delete(a.id); render(); } })
    : note ? el('button', { type: 'button', class: 'task-note', title: 'Edit notes (only you see these)', onclick: () => { editingNotes.add(a.id); render(); }, text: note })
      : el('button', { type: 'button', class: 'btn-link small', text: 'Add notes', onclick: () => { editingNotes.add(a.id); render(); } });
  return el('div', { class: 'task-panel' },
    el('div', { class: 'task-steps' },
      el('div', { class: 'panel-label small', text: 'Steps' }),
      steps.length ? el('ol', { class: 'steps' }, steps.map((st, i) => el('li', { class: st.done ? 'is-done' : '' },
        el('label', {}, el('input', { type: 'checkbox', checked: !!st.done, onchange: (e) => saveSteps(steps.map((x, k) => (k === i ? { ...x, done: e.target.checked } : x))) }),
          el('span', { text: st.name })),
        el('button', { type: 'button', class: 'step-remove', title: `Remove \u201c${st.name}\u201d`, 'aria-label': `Remove step ${st.name}`, text: '\u00d7',
          onclick: () => saveSteps(steps.filter((_, k) => k !== i)) }))))
        : el('p', { class: 'muted small', style: 'margin:0' }, 'No steps yet. ',
          el('button', { type: 'button', class: 'btn-link small', text: 'Add the standard steps', onclick: () => saveSteps(DEFAULT_STEPS.map((n) => ({ name: n, done: false }))) })),
      addStep),
    el('div', { class: 'task-notes' }, el('div', { class: 'panel-label small', text: 'Notes \u00b7 only you see these' }), notesArea));
}

// Allotted/quoted hours against scheduled and spent time, for a task ("t:id") or an asset ("a:id").
function planLine(job, key) {
  const { quoted, scheduled: sched, spent: trackedSec, timing } = planOf({ details, sessions, entries: timeEntries, elapsed }, job, key);
  if (!quoted && !sched && !trackedSec && !timing) return null;
  const word = planWord(job);
  const tracked = trackedSec / 3600;
  const over = quoted && tracked > quoted;
  const left = quoted && tracked > 0 && !over ? quoted - tracked : 0;
  return el('div', { class: 'plan-line muted small' },
    timing ? el('span', { class: 'is-timing-text', text: 'Timing now' }) : null,
    quoted ? el('span', { text: `${hrs(quoted)} ${word}` }) : null,
    sched ? el('span', { text: `${hrs(sched / 60)} scheduled` }) : null,
    trackedSec ? el('span', { class: over ? 'is-over' : '', text: `${hrs(tracked)} spent${over ? ` (${hrs(tracked - quoted)} over)` : ''}` }) : null,
    left >= 0.05 ? el('span', { text: `${hrs(left)} left` }) : null);
}

// Start or stop the timer for a task or an asset.
function timerButton(job, target, name, on, running) {
  return el('button', { type: 'button', class: 'btn-link small timer-link' + (on ? ' is-on' : ''),
    title: on ? `Stop the timer and save the time to ${name}` : running ? 'Stops the timer that is running now and times this instead' : `Time ${name}`,
    text: on ? 'Stop timer' : 'Start timer', onclick: async (e) => {
      e.target.disabled = true; openJobs.add(job.id);
      try {
        if (on) { const r = await stopTimer(running); if (r) done(r.discarded ? 'The timer ran under a minute, so nothing was saved.' : `Saved ${hm(r.seconds)} to ${name}.`); }
        else { await startTimer({ projectId: job.id, ...target }); done(`Timing ${name}. Stop it here or in the sidebar.`); }
      } catch (err) { e.target.disabled = false; failed(err, 'The timer didn\u2019t respond. Please try again.'); }
    } });
}

// A section heading groups tasks, e.g. one show of a trade-show season.
function sectionHead(job, sec) {
  if (editingTasks.has(sec.id)) {
    const name = el('input', { value: sec.name, maxlength: '120', required: true, 'aria-label': 'Job name' });
    const due = el('input', { type: 'date', value: sec.due || '', 'aria-label': 'Job due date', title: 'Due date (tasks without their own date use it)' });
    const start = el('input', { type: 'date', value: sec.start || '', 'aria-label': 'Job start date', title: 'Start date (nothing is booked before it)' });
    setTimeout(() => name.focus(), 0);
    return el('form', { class: 'inline-form job-section-edit', onsubmit: async (e) => {
      e.preventDefault();
      const value = name.value.trim().slice(0, 120);
      if (!value) { showMessage(message, 'The job needs a name.', 'error'); return; }
      if (due.value && start.value && start.value > due.value) { showMessage(message, 'The start date is after the due date.', 'error'); return; }
      editingTasks.delete(sec.id); openJobs.add(job.id);
      const changed = value !== sec.name || (due.value || '') !== (sec.due || '') || (start.value || '') !== (sec.start || '');
      const clean = (x) => { const o = { ...x, name: value, due: due.value || '', start: start.value || '' }; if (!o.due) delete o.due; if (!o.start) delete o.start; return o; };
      if (changed) await saveProject(job, { groups: tasksOf(job).map((x) => (x.id === sec.id ? clean(x) : x)) });
      else render();
    } }, name,
      el('label', { class: 'small inline-date' }, el('span', { text: 'Due' }), due),
      el('label', { class: 'small inline-date' }, el('span', { text: 'Start' }), start),
      el('button', { class: 'btn btn-dark btn-small', type: 'submit', text: 'Save' }),
      el('button', { class: 'btn btn-outline btn-small', type: 'button', onclick: () => { editingTasks.delete(sec.id); render(); }, text: 'Cancel' }));
  }
  const list = job.assets.filter((a) => a.groupId === sec.id);
  const doneN = list.filter((a) => a.status === 'Done').length;
  return el('div', { class: 'job-section-head' },
    el('h4', { text: sec.name }),
    el('span', { class: 'muted small', text: [list.length ? `${doneN} of ${list.length} done` : '', sec.due ? `due ${formatDate(sec.due)}` : '', sec.start ? `starts ${formatDate(sec.start)}` : ''].filter(Boolean).join(' \u00b7 ') }),
    el('span', { class: 'asset-actions' },
      el('button', { type: 'button', class: 'btn-link small', text: 'Add task', onclick: () => openTaskDialog(job, sec.id) }),
      el('button', { type: 'button', class: 'btn-link small', text: 'Edit', onclick: () => { editingTasks.add(sec.id); openJobs.add(job.id); render(); } }),
      list.length ? null : el('button', { type: 'button', class: 'btn-link small', text: 'Remove', onclick: () => removeSection(job, sec) })));
}

// The latest proof matched to this asset: a small preview and its status.
function assetProof(job, a) {
  const proof = proofForAsset(job, a.id);
  if (!proof) return null;
  return el('div', { class: 'asset-proof' }, proofThumb(job, proof, 'is-mini'),
    el('a', { class: 'small', href: `proof.html?project=${job.id}&proof=${proof.id}`, text: `Proof v${proof.version} \u00b7 ${STATUS_STUDIO[proof.status] || proof.status}` }));
}

function taskEditRow(job, a) {
  const name = el('input', { value: a.name, maxlength: '200', required: true, 'aria-label': 'Task name' });
  const type = el('select', { 'aria-label': 'Type' }, ASSET_TYPES.map((t) => el('option', { selected: a.type === t, text: t })));
  const group = el('select', { 'aria-label': 'Job' }, el('option', { value: '', text: 'No job' }),
    tasksOf(job).map((g) => el('option', { value: g.id, selected: a.groupId === g.id, text: g.name })));
  const quote = hoursInput(quoteOf(details, job.id, a.id), job);
  const stop = () => { editingAssets.delete(a.id); render(); };
  const form = el('form', { class: 'inline-form asset-edit', onsubmit: async (e) => {
    e.preventDefault();
    const value = name.value.trim();
    if (!value) { showMessage(message, 'The task needs a name.', 'error'); return; }
    const h = readHours(quote); if (h === null) return;
    editingAssets.delete(a.id);
    await saveAsset(job, a, { name: value, type: type.value, groupId: group.value });
    if (h !== quoteOf(details, job.id, a.id)) {
      await saveDet(job, { specs: withSpec(det(job).specs, a.id, { hours: h }) }).catch(() => {});
      if (a.status !== 'Done') { const booked = await bookTask(job, a); if (booked) { render(); done(`Saved.${booked}`); } }
    }
  } }, name, type, tasksOf(job).length ? group : null, quote,
    el('button', { class: 'btn btn-dark btn-small', type: 'submit', text: 'Save' }),
    el('button', { class: 'btn btn-outline btn-small', type: 'button', onclick: stop, text: 'Cancel' }));
  setTimeout(() => name.focus(), 0);
  return form;
}

// Quoted hours: optional, in quarter hours.
function hoursInput(value, job) {
  const word = planWord(job);
  return el('input', { type: 'number', class: 'hours-input', min: '0', max: '999', step: '0.25', inputmode: 'decimal', value: value || '',
    placeholder: 'Hours', 'aria-label': `Hours ${word} (optional)`, title: `Hours ${word} (optional). Helps when scheduling, and shows time spent against it.` });
}
function readHours(input) {
  const raw = input.value.trim();
  if (!raw) return 0;
  const h = Number(raw);
  if (!(h >= 0 && h <= 999)) { showMessage(message, 'Hours should be a number between 0 and 999.', 'error'); input.focus(); return null; }
  return Math.round(h * 4) / 4;
}

// ---------- Add task / add asset (pop-up forms) ----------
// A small modal form. onSubmit(fail) returns true when saved; "Save and add another" keeps it open.
function formDialog({ title, fields, submitText, onSubmit, reset }) {
  const err = el('p', { class: 'message error', role: 'alert', hidden: true });
  const fail = (text) => { err.textContent = text; err.hidden = false; return false; };
  const dlg = el('dialog', { class: 'form-dialog', 'aria-label': title });
  const close = () => { if (dlg.open) dlg.close(); };
  const buttons = el('div', { class: 'actions' },
    el('button', { class: 'btn btn-dark btn-small', type: 'submit', value: 'one', text: submitText }),
    el('button', { class: 'btn btn-outline btn-small', type: 'submit', value: 'more', text: 'Save and add another' }),
    el('button', { class: 'btn-link small', type: 'button', text: 'Cancel', onclick: close }));
  const form = el('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const more = e.submitter && e.submitter.value === 'more';
    err.hidden = true;
    buttons.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      const ok = await onSubmit(fail);
      if (ok && more) { reset(); const first = form.querySelector('input, select'); if (first) first.focus(); }
      else if (ok) close();
    } finally { buttons.querySelectorAll('button').forEach((b) => { b.disabled = false; }); }
  } },
    el('h3', { class: 'dialog-title', text: title }), err,
    fields.filter(Boolean).map(([label, input, hint]) => el('label', { class: 'dialog-field' + (input.hidden ? ' is-hidden' : '') },
      el('span', { class: 'small', text: label }), input, hint ? el('span', { class: 'muted small', text: hint }) : null)),
    buttons);
  dlg.append(form);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); }); // click outside to close
  document.body.append(dlg);
  dlg.showModal();
  const first = form.querySelector('input, select'); if (first) first.focus();
}

function parseHours(input) {
  const raw = input.value.trim();
  if (!raw) return 0;
  const h = Number(raw);
  return h >= 0 && h <= 999 ? Math.round(h * 4) / 4 : null;
}

let lastType = 'Other'; // the type picked last, so adding several social posts doesn't mean re-picking it
function openTaskDialog(job, sectionId, { prefill = {}, onAdded } = {}) {
  const sections = tasksOf(job);
  const name = el('input', { maxlength: '200', placeholder: 'e.g. Newspaper ad', autocomplete: 'off' });
  const type = el('select', { onchange: () => { lastType = type.value; } }, ASSET_TYPES.map((t) => el('option', { text: t, selected: t === lastType })));
  const group = el('select', {}, el('option', { value: '', text: 'No job' }), sections.map((g) => el('option', { value: g.id, text: g.name })));
  group.value = sectionId !== undefined ? sectionId : (sections.length ? sections[sections.length - 1].id : '');
  const due = el('input', { type: 'date' });
  const hoursBox = el('input', { type: 'number', class: 'hours-input', min: '0', max: '999', step: '0.25', inputmode: 'decimal', placeholder: 'Optional' });
  const notes = el('textarea', { rows: '3', maxlength: '10000', placeholder: 'Sizes, supplier, publisher deadline\u2026 Only you see these. Optional.' });
  const std = el('input', { type: 'checkbox', checked: true });
  const sec = sectionId ? sections.find((g) => g.id === sectionId) : null;
  if (prefill.name) name.value = prefill.name.slice(0, 200);
  if (prefill.due) due.value = prefill.due;
  if (prefill.notes) notes.value = prefill.notes;
  formDialog({ title: sec ? `New task in ${sec.name}` : `New task for ${job.title}`, submitText: 'Add task',
    fields: [['Task', name], ['Type', type], sections.length && !sec ? ['Job', group] : null, ['Due date', due],
      [`Hours ${planWord(job)}`, hoursBox], ['Notes', notes],
      ['Steps', el('span', { class: 'check-line' }, std, el('span', { text: `Add the standard steps: ${DEFAULT_STEPS.join(' \u2192 ')}` }))]],
    reset: () => { name.value = ''; due.value = ''; hoursBox.value = ''; notes.value = ''; },
    onSubmit: async (fail) => {
      const n = name.value.trim();
      if (!n) return fail('Give the task a name.');
      const h = parseHours(hoursBox); if (h === null) return fail('Hours should be a number between 0 and 999.');
      const ok = await addAsset(job, { name: n, type: type.value, groupId: group.value, due: due.value, hours: h, notes: notes.value.trim(),
        steps: std.checked ? DEFAULT_STEPS.map((x) => ({ name: x, done: false })) : [] });
      if (ok && onAdded) { const cb = onAdded; onAdded = null; await cb(); }
      return ok;
    } });
}

function openSectionDialog(job) {
  const name = el('input', { maxlength: '120', placeholder: 'e.g. Social media campaign', autocomplete: 'off' });
  formDialog({ title: `New job for ${job.title}`, submitText: 'Add job',
    fields: [['Job', name, 'A piece of work inside this project, like a campaign or one show. You add its tasks next. Clients see it.']],
    reset: () => { name.value = ''; },
    onSubmit: async (fail) => {
      const n = name.value.trim();
      if (!n) return fail('Give the job a name.');
      if (tasksOf(job).length >= 40) return fail('A project can have up to 40 jobs.');
      return addSection(job, n);
    } });
}

function feedbackLink(p) {
  const label = p.openFeedback ? `Feedback \u00b7 ${p.openFeedback} open` : p.feedbackCount ? `Feedback \u00b7 ${p.feedbackCount}` : 'Feedback';
  return el('a', { class: p.openFeedback ? 'chip waiting fb-link' : 'small', href: `feedback.html?project=${encodeURIComponent(p.id)}`, text: label });
}

// ---------- Onboarding checklist on each job / project ----------
function stepLink(p, s) {
  const d = library.find((x) => x.id === s.docId);
  if (!d) return null;
  return d.kind === 'link'
    ? el('a', { class: 'small', href: d.url, target: '_blank', rel: 'noopener', text: `Open ${d.name}` })
    : el('a', { class: 'small', href: `docs.html?use=${encodeURIComponent(d.id)}&project=${encodeURIComponent(p.id)}`, text: `Open ${d.name}` });
}

// ---------- Job details (studio-only reference) ----------
function det(p) { return details[p.id] || { info: {}, specs: {} }; }
async function saveDet(p, changes) {
  try {
    details[p.id] = await saveDetails(p.id, { ...det(p), ...changes });
    render(); done('Saved.');
  } catch (err) { failed(err, 'That didn\u2019t save. Please try again.'); throw err; }
}
// First line of the job's notes, shown under the title on the collapsed card.
// The job's sections as one row of tabs; each opens its panel underneath, one at a time.
// Onboarding is a brand-project step, so jobs only show it if a checklist was already added.
function jobTabs(job) {
  const steps = job.onboarding || [];
  const panels = [
    ['Notes', notesPanel(job), notesText(det(job).info) ? '' : 'none yet'],
    steps.length || !isJob(job) ? ['Onboarding', onboardingBlock(job), steps.length ? `${steps.filter((x) => x.done).length} of ${steps.length}` : 'none yet'] : null,
    ['Schedule', scheduleBlock(job), scheduleMeta(job)],
    ['Time', timeBlock(job), timeMeta(job)],
    ['Proofs', proofsBlock(job, { rerender: render, done, failed }), proofsMeta(job)]
  ].filter(Boolean);
  let shuffling = false;
  const buttons = panels.map(([label, d, meta]) => {
    d.classList.add('job-panel');
    return el('button', { type: 'button', class: 'job-tab', onclick: () => {
      const was = d.open;
      shuffling = true; panels.forEach(([, x]) => { if (x !== d && x.open) x.open = false; }); shuffling = false;
      d.open = !was;
      sync();
    } }, el('span', { class: 'job-tab-label', text: label }), meta ? el('span', { class: 'job-tab-meta', text: meta }) : null);
  });
  const sync = () => buttons.forEach((b, i) => { const on = panels[i][1].open; b.classList.toggle('is-on', on); b.setAttribute('aria-expanded', String(on)); });
  panels.forEach(([, d]) => d.addEventListener('toggle', () => { if (!shuffling) sync(); }));
  sync();
  return [el('div', { class: 'job-tabs' }, buttons), ...panels.map(([, d]) => d)];
}

// Short tab labels: the one number worth seeing at a glance.
function scheduleMeta(job) {
  const today = isoDate(new Date());
  const next = sessionsFor(job).find((x) => x.date >= today && !x.done);
  const items = planItems(details, job);
  const left = items.filter((it) => !it.done && it.quoted).reduce((n, it) => n + Math.max(0, it.quoted * 60 - planOf({ details, sessions }, job, it.key).scheduled), 0);
  return [next ? `next ${dayLabel(next.date)}` : 'nothing booked', left >= 15 ? `${hrs(left / 60)} to book` : ''].filter(Boolean).join(' \u00b7 ');
}
function timeMeta(job) {
  const spent = timeEntries.filter((e) => e.projectId === job.id).reduce((n, e) => n + elapsed(e), 0) / 3600;
  const quoted = planItems(details, job).reduce((n, it) => n + it.quoted, 0);
  if (!spent) return quoted ? `0 of ${hrs(quoted)}` : 'none yet';
  return quoted ? `${hrs(spent).replace(' h', '')} of ${hrs(quoted)}${spent > quoted ? ' \u00b7 over' : ''}` : hrs(spent);
}
function proofsMeta(job) {
  const latest = latestOfEach(job.proofs || []);
  if (!latest.length) return 'none yet';
  const changes = latest.filter((x) => x.status === 'changes').length;
  const waiting = latest.filter((x) => x.status === 'review').length;
  if (changes) return `${changes} with changes`;
  if (waiting) return `${waiting} waiting on client`;
  return latest.every((x) => x.status === 'approved') ? 'all approved' : `${latest.length} proof${latest.length === 1 ? '' : 's'}`;
}

function notesPanel(job) {
  const note = notesText(det(job).info);
  const lines = note.split('\n').filter((l) => l.trim()).length;
  return el('details', { class: 'onboarding notes-panel', open: openNotesPanel.has(job.id) || editingNotes.has(job.id),
    ontoggle: (e) => { if (e.target.open) openNotesPanel.add(job.id); else openNotesPanel.delete(job.id); } },
    el('summary', {}, 'Notes', el('span', { class: 'muted next', text: note ? (lines > 1 ? `${lines} lines` : '1 line') : 'None yet' })),
    notesBlock(job));
}

// Start or stop the job's timer from its header, without opening or closing the card.
function headerTimer(job) {
  const running = timeEntries.find((e) => e.running);
  const here = running && running.projectId === job.id;
  const stopClick = (fn) => async (e) => { e.preventDefault(); e.stopPropagation(); e.currentTarget.disabled = true; try { await fn(); } catch (err) { e.currentTarget.disabled = false; failed(err, 'The timer didn\u2019t respond. Please try again.'); } };
  if (!here) {
    return el('button', { type: 'button', class: 'btn btn-outline btn-small header-timer', title: running ? 'Stops the timer that is running now and times this project' : 'Time this project',
      text: 'Start timer', onclick: stopClick(async () => { await startTimer({ projectId: job.id }); done(`Timing ${job.title}. Pick a task on the card to time that instead.`); }) });
  }
  const what = itemName(job, running);
  const clockText = el('span', { class: 'header-timer-clock', text: clock(elapsed(running)) });
  clearInterval(headerTick);
  headerTick = setInterval(() => { if (clockText.isConnected) clockText.textContent = clock(elapsed(running)); }, 1000);
  return el('button', { type: 'button', class: 'btn btn-primary btn-small header-timer is-on', title: `Stop the timer${what ? ` on ${what}` : ''} and save the time`,
    onclick: stopClick(async () => { const r = await stopTimer(running); if (r) done(r.discarded ? 'The timer ran under a minute, so nothing was saved.' : `Saved ${hm(r.seconds)}${what ? ` to ${what}` : ''}.`); }) },
    el('span', { text: 'Stop' }), clockText, what ? el('span', { class: 'header-timer-what', text: what }) : null);
}

function noteLine(p) {
  const first = notesText(det(p).info).split('\n').find((l) => l.trim());
  return first ? el('div', { class: 'muted small note-line', text: first }) : null;
}
function notesBlock(p) {
  const note = notesText(det(p).info);
  const edit = () => { editingNotes.add(p.id); if (isJob(p)) openJobs.add(p.id); render(); };
  if (editingNotes.has(p.id)) {
    return el('div', { class: 'job-notes' }, el('h4', { class: 'hub-title', style: 'margin:0', text: 'Notes' }),
      notesForm(note, { label: 'Notes', placeholder: 'When and where, contacts, deadlines, anything to remember. Clients don\u2019t see these.',
        onSave: async (value) => { editingNotes.delete(p.id); if (isJob(p)) openJobs.add(p.id); await saveDet(p, { info: value ? { notes: value } : {} }); },
        onCancel: () => { editingNotes.delete(p.id); render(); } }));
  }
  if (!note) return el('div', { class: 'job-notes is-empty' }, el('button', { type: 'button', class: 'btn-link small', text: 'Add notes', onclick: edit }));
  return el('div', { class: 'job-notes' },
    el('div', { class: 'row-between' }, el('h4', { class: 'hub-title', style: 'margin:0', text: 'Notes' }),
      el('button', { type: 'button', class: 'btn-link small', text: 'Edit', onclick: edit })),
    el('p', { class: 'note-body', text: note }));
}

function onboardingBlock(p) {
  const steps = p.onboarding || [];
  const doneCount = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  const box = el('details', { class: 'onboarding', open: openOnboarding.has(p.id), ontoggle: (e) => { if (e.target.open) openOnboarding.add(p.id); else openOnboarding.delete(p.id); } },
    el('summary', {}, steps.length ? `Onboarding ${doneCount} of ${steps.length}` : 'Onboarding',
      el('span', { class: 'muted next', text: steps.length ? (next ? `Next: ${next.label}` : 'All done') : 'No checklist yet' })));
  if (!steps.length) {
    const pick = el('select', { class: 'compact', 'aria-label': 'Checklist template' }, checklists.map((c) => el('option', { value: c.id, text: c.name })));
    box.append(checklists.length
      ? el('div', { class: 'inline-form', style: 'padding-top:8px' }, pick,
          el('button', { type: 'button', class: 'btn btn-outline btn-small', onclick: () => { openOnboarding.add(p.id); saveProject(p, { onboarding: fromTemplate(pick.value) }); }, text: 'Add checklist' }))
      : el('p', { class: 'muted small', text: 'Create checklists in the Document library first.' }));
    return box;
  }
  const replace = (fn) => { openOnboarding.add(p.id); saveProject(p, { onboarding: fn(steps.map((s) => ({ ...s }))) }); };
  box.append(...steps.map((s) => el('div', { class: 'step' + (s.done ? ' is-done' : '') },
    el('input', { type: 'checkbox', checked: !!s.done, 'aria-label': s.label, onchange: (e) => replace((all) => all.map((x) => (x.id === s.id ? { ...x, done: e.target.checked } : x))) }),
    el('span', { class: 'step-label', text: s.label }),
    el('span', { class: 'step-links' }, stepLink(p, s),
      el('button', { type: 'button', class: 'btn-link small', onclick: () => replace((all) => all.filter((x) => x.id !== s.id)), text: 'Remove' })))));
  const label = el('input', { placeholder: 'Add a step for this project only', 'aria-label': 'New step' });
  box.append(el('form', { class: 'inline-form', style: 'padding-top:6px', onsubmit: (e) => {
    e.preventDefault();
    if (label.value.trim()) replace((all) => [...all, { id: newId(), label: label.value.trim().slice(0, 200), docId: '', done: false }]);
  } }, label, el('button', { type: 'submit', class: 'btn btn-outline btn-small', text: 'Add step' })));
  return box;
}

function fromTemplate(id) {
  const t = checklists.find((c) => c.id === id);
  return t ? (t.steps || []).map((s) => ({ id: newId(), label: s.label, docId: s.docId || '', done: false })) : [];
}

// Edit and duplicate sit beside the title (shown while the card is open); clicks don't toggle the card.
function titleActions(job) {
  const act = (fn) => (e) => { e.preventDefault(); e.stopPropagation(); fn(); };
  return el('span', { class: 'title-actions' },
    el('button', { type: 'button', class: 'btn-link small', onclick: act(() => openSectionDialog(job)), text: 'Add job' }),
    el('button', { type: 'button', class: 'btn-link small', onclick: act(() => openTaskDialog(job)), text: 'Add task' }),
    el('span', { class: 'title-sep', 'aria-hidden': 'true' }),
    el('button', { type: 'button', class: 'btn-link small', onclick: act(() => openProjectForm('job', job)), text: 'Edit details' }),
    el('button', { type: 'button', class: 'btn-link small', onclick: act(() => duplicateJob(job)), text: 'Duplicate' }));
}

function jobActions(job) {
  return el('div', { class: 'job-actions' },
    el('div', { class: 'actions' }, visibleToggle(job), feedbackLink(job)),
    el('span', { class: 'muted small', text: job.billing === 'hourly' ? 'Hourly' : 'Flat rate' }),
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'btn-link danger-link', onclick: () => deleteProject(job), text: 'Delete job' })));
}

// ---------- Scheduled time on each job / project ----------
function sessionsFor(p) {
  return sessions.filter((x) => x.projectId === p.id).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}
function nextSessionChip(p) {
  const today = isoDate(new Date());
  const next = sessionsFor(p).find((x) => x.date >= today && !x.done);
  return next ? el('span', { class: 'chip sched-chip', text: `Next: ${dayLabel(next.date)}, ${timeLabel(next.start)}` }) : null;
}
function scheduleSummary(p, mine, upcoming, total, doneMin) {
  const items = planItems(details, p);
  const quoted = items.reduce((n, it) => n + it.quoted, 0);
  const parts = mine.length ? [`${upcoming.length} upcoming`, `${hoursLabel(total)} planned`, doneMin ? `${hoursLabel(doneMin)} done` : ''] : ['Nothing scheduled'];
  if (quoted) {
    const left = items.filter((it) => !it.done && it.quoted)
      .reduce((n, it) => n + Math.max(0, it.quoted * 60 - planOf({ details, sessions }, p, it.key).scheduled), 0);
    parts.push(`${hrs(quoted)} ${planWord(p)}`, left >= 15 ? `${hrs(left / 60)} left to schedule` : '');
  }
  return parts.filter(Boolean).join(' \u00b7 ');
}
const planFor = (projectId, key, exceptId) => {
  const p = projects.find((x) => x.id === projectId);
  return p ? { ...planOf({ details, sessions }, p, key, exceptId), word: planWord(p) } : null;
};

function scheduleBlock(p) {
  const today = isoDate(new Date());
  const mine = sessionsFor(p);
  const upcoming = mine.filter((x) => x.date >= today);
  const past = mine.filter((x) => x.date < today);
  const total = mine.reduce((n, x) => n + x.minutes, 0);
  const doneMin = mine.filter((x) => x.done).reduce((n, x) => n + x.minutes, 0);
  const box = el('details', { class: 'onboarding schedule-block', open: openSchedules.has(p.id), ontoggle: (e) => { if (e.target.open) openSchedules.add(p.id); else openSchedules.delete(p.id); } },
    el('summary', {}, 'Scheduled time',
      el('span', { class: 'muted next', text: scheduleSummary(p, mine, upcoming, total, doneMin) })));
  const row = (x) => {
    const what = itemName(p, x);
    return el('div', { class: 'step session-row' + (x.done ? ' is-done' : '') },
      el('input', { type: 'checkbox', checked: !!x.done, 'aria-label': 'Mark this time as done', title: 'Done', onchange: async (e) => {
        try { Object.assign(x, await saveSession(x, { done: e.target.checked })); openSchedules.add(p.id); render(); done('Saved.'); }
        catch (err) { failed(err, 'That change didn\u2019t save.'); }
      } }),
      el('span', { class: 'step-label' },
        el('strong', { style: 'font-weight:500', text: `${dayLabel(x.date)}, ${timeLabel(x.start)}\u2013${timeLabel(endTime(x))}` }),
        el('span', { class: 'muted', text: ` \u00b7 ${durationLabel(x.minutes)}${what ? ` \u00b7 ${what}` : ''}${x.note ? ` \u00b7 ${x.note}` : ''}` })),
      el('span', { class: 'step-links' },
        el('a', { class: 'small', href: `calendar.html?date=${x.date}`, text: 'Calendar' }),
        el('button', { type: 'button', class: 'btn-link small', text: 'Edit', onclick: () => {
          row.form = sessionForm({ projects, session: x, fixedProject: p, compact: true, plan: planFor,
            onSaved: (saved) => { Object.assign(x, saved); openSchedules.add(p.id); render(); done('Saved.'); },
            onDeleted: () => { sessions = sessions.filter((y) => y.id !== x.id); openSchedules.add(p.id); render(); },
            onCancel: () => render() });
          box.querySelector(`[data-session="${x.id}"]`).replaceWith(row.form);
        } })));
  };
  const list = el('div', {});
  upcoming.forEach((x) => { const r = row(x); r.dataset.session = x.id; list.append(r); });
  if (!upcoming.length) list.append(el('p', { class: 'muted small', style: 'margin:6px 0', text: 'No upcoming time scheduled.' }));
  if (past.length) {
    const older = el('details', { class: 'past-sessions' }, el('summary', { class: 'small', text: `Past (${past.length})` }));
    past.slice().reverse().forEach((x) => { const r = row(x); r.dataset.session = x.id; older.append(r); });
    list.append(older);
  }
  const addArea = el('div', { style: 'padding-top:8px' });
  const openAdd = (preset = {}) => {
    addArea.replaceChildren(sessionForm({ projects, session: preset, fixedProject: p, compact: true, plan: planFor,
      onSaved: (saved) => { sessions.push(saved); openSchedules.add(p.id); render(); done(`Time scheduled: ${dayLabel(saved.date)}, ${timeLabel(saved.start)}`); },
      onCancel: () => addArea.replaceChildren(addBtn) }));
  };
  const addBtn = el('button', { type: 'button', class: 'btn btn-outline btn-small', text: 'Schedule time', onclick: () => openAdd() });
  addArea.append(addBtn);
  if (scheduleFor && scheduleFor.projectId === p.id) {
    const key = scheduleFor.key; scheduleFor = null;
    openAdd(key.startsWith('t:') ? { taskId: key.slice(2) } : { assetId: key.slice(2) });
  }
  box.append(list, addArea);
  return box;
}

// ---------- Tracked time on each job / project ----------
function timeBlock(p) {
  const mine = timeEntries.filter((e) => e.projectId === p.id).sort((a, b) => (b.date + b.start).localeCompare(a.date + a.start));
  const total = mine.reduce((n, e) => n + elapsed(e), 0);
  const planned = sessionsFor(p).reduce((n, x) => n + x.minutes * 60, 0);
  const running = timeEntries.find((e) => e.running);
  const here = running && running.projectId === p.id;
  const quotedTotal = planItems(details, p).reduce((n, it) => n + it.quoted, 0);
  const box = el('details', { class: 'onboarding schedule-block', open: openTime.has(p.id), ontoggle: (e) => { if (e.target.open) openTime.add(p.id); else openTime.delete(p.id); } },
    el('summary', {}, 'Time tracked',
      el('span', { class: 'muted next', text: mine.length ? `${hm(total)} (${hours(total)} h)${quotedTotal ? ` of ${hrs(quotedTotal)} ${planWord(p)}` : planned ? ` of ${hours(planned)} h scheduled` : ''}${quotedTotal && total / 3600 > quotedTotal ? ` \u00b7 over the ${planWord(p) === 'allotted' ? 'allotted time' : 'quote'}` : ''}${p.billing === 'hourly' ? ' \u00b7 billed hourly' : ''}` : 'No time tracked yet' })));
  const timerBtn = here
    ? el('button', { type: 'button', class: 'btn btn-primary btn-small', text: `Stop  ${clock(elapsed(running))}`, onclick: async (e) => {
        e.target.disabled = true; try { const r = await stopTimer(running); if (r) done(r.discarded ? 'The timer ran under a minute, so nothing was saved.' : `Saved ${hm(r.seconds)}.`); } catch (err) { failed(err, 'The timer didn\u2019t stop.'); }
      } })
    : el('button', { type: 'button', class: 'btn btn-outline btn-small', text: 'Start timer', title: running ? 'Stops the timer that is running now and starts this one' : '', onclick: async (e) => {
        e.target.disabled = true; openTime.add(p.id);
        try { await startTimer({ projectId: p.id }); done(`Timing ${p.title}. Stop it here or in the sidebar.`); } catch (err) { failed(err, 'The timer didn\u2019t start.'); }
      } });
  const list = el('div', {}, mine.slice(0, 5).map((e) => {
    const what = itemName(p, e);
    return el('div', { class: 'step session-row' },
      el('span', { class: 'step-label' },
        el('strong', { style: 'font-weight:500', text: `${dayLabel(e.date)}, ${timeLabel(e.start)}` }),
        el('span', { class: 'muted', text: ` \u00b7 ${e.running ? 'running' : hm(elapsed(e))}${what ? ` \u00b7 ${what}` : ''}${e.note ? ` \u00b7 ${e.note}` : ''}` })));
  }));
  const addArea = el('div', { class: 'actions', style: 'padding-top:8px' });
  const draw = () => addArea.replaceChildren(...[timerBtn,
    el('button', { type: 'button', class: 'btn btn-outline btn-small', text: 'Add time', onclick: () => {
      addArea.replaceChildren(entryForm({ projects, fixedProject: p, onSaved: (saved) => { openTime.add(p.id); done(`Added ${hm(saved.seconds)}.`); }, onCancel: draw }));
    } }),
    mine.length ? el('a', { class: 'small', href: `time.html?project=${p.id}`, text: mine.length > 5 ? `See all ${mine.length} entries` : 'Open in time tracker' }) : null].filter(Boolean));
  draw();
  box.append(list, addArea);
  return box;
}

function renderBoard(shown) {
  const board = el('div', { class: 'board' });
  for (const status of JOB_STATUSES) {
    const cards = shown.flatMap(({ job, assets }) => assets.filter((a) => (a.status || 'To do') === status).map((a) => ({ job, a })))
      .sort((x, y) => (x.a.due || '9999').localeCompare(y.a.due || '9999'));
    board.append(el('div', { class: 'column' },
      el('div', { class: 'column-head' }, el('span', { class: statusClass(status), text: status }), el('span', { class: 'muted', text: String(cards.length) })),
      cards.length ? cards.map(({ job, a }) => {
        const group = (job.groups || []).find((g) => g.id === a.groupId);
        return el('div', { class: 'board-card' + (dueState(a.due) === 'overdue' && status !== 'Done' ? ' overdue' : '') },
          el('div', { class: 'board-name', text: a.name }),
          a.hidden ? el('span', { class: 'chip hidden-chip', style: 'align-self:flex-start', text: 'Hidden from client' }) : null,
          el('div', { class: 'muted small', text: [job.clientName, job.title, group && group.name].filter(Boolean).join(' \u00b7 ') }),
          el('div', { class: 'row-between' },
            el('span', { class: 'chip type', text: a.type }),
            el('span', { class: 'muted small', text: a.due ? formatDate(a.due) : '' })),
          el('select', { class: 'compact', 'aria-label': `Status for ${a.name}`, onchange: (e) => saveAsset(job, a, { status: e.target.value }) },
            JOB_STATUSES.map((s) => el('option', { selected: a.status === s, text: s }))));
      }) : el('div', { class: 'muted small-pad', text: 'Nothing here' })));
  }
  return board;
}

function renderClientRows() {
  const body = document.getElementById('client-rows');
  body.replaceChildren();
  if (!clients.length) {
    body.append(el('tr', {}, el('td', { colspan: '4', class: 'empty', text: 'No clients yet. Add your first one with \u201cNew client\u201d.' })));
    return;
  }
  for (const c of clients) {
    body.append(el('tr', {},
      el('td', { style: 'font-weight:500', text: c.name }),
      el('td', { text: c.contactName || '' }),
      el('td', { class: c.contactEmail ? '' : 'muted', text: c.contactEmail || 'No email yet' }),
      el('td', { text: String(projects.filter((p) => p.clientId === c.id).length) })));
  }
}

function setUpFilters() {
  const opt = (value, text) => el('option', { value, text });
  document.getElementById('f-type').replaceChildren(opt('', 'All types'), ...ASSET_TYPES.map((t) => opt(t, t)));
  document.getElementById('f-status').replaceChildren(opt('', 'All statuses'), ...JOB_STATUSES.map((s) => opt(s, s)));
  for (const id of ['f-search', 'f-client', 'f-type', 'f-status', 'f-due']) {
    document.getElementById(id).addEventListener('input', renderJobs);
  }
  document.querySelectorAll('.segmented button').forEach((b) => b.addEventListener('click', () => {
    view = b.dataset.view;
    document.querySelectorAll('.segmented button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    renderJobs();
  }));
}
function fillClientSelects() {
  const keep = document.getElementById('f-client').value;
  document.getElementById('f-client').replaceChildren(el('option', { value: '', text: 'All clients' }), ...clients.map((c) => el('option', { value: c.id, text: c.name })));
  document.getElementById('f-client').value = keep;
  const pick = document.getElementById('p-client').value;
  document.getElementById('p-client').replaceChildren(...clients.map((c) => el('option', { value: c.id, text: c.name })));
  if (pick) document.getElementById('p-client').value = pick;
}

// ---------- Saving ----------
function done(text) {
  showMessage(message, text, 'success');
  clearTimeout(done.timer);
  done.timer = setTimeout(() => showMessage(message, ''), 2000);
}
function failed(err, text) {
  console.error(err);
  showMessage(message, text, 'error');
}

async function saveProject(p, changes) {
  try {
    await updateDoc(doc(db, 'projects', p.id), { ...changes, updatedAt: serverTimestamp() });
    Object.assign(p, changes);
    render(); done('Saved.');
    return true;
  } catch (err) { failed(err, 'That change didn\u2019t save. Please try again.'); return false; }
}

async function saveAsset(job, a, changes) {
  try {
    const finishing = changes.status === 'Done' && a.status !== 'Done';
    await updateDoc(doc(db, 'projects', job.id, 'assets', a.id), { ...changes, updatedAt: serverTimestamp() });
    Object.assign(a, changes);
    const freed = finishing ? await releaseFuture(sessions, job.id, a.id).catch(() => 0) : 0;
    render(); done(freed ? `Done. ${freed} booked block${freed === 1 ? '' : 's'} taken off the calendar.` : 'Saved.');
  } catch (err) { failed(err, 'That change didn\u2019t save. Please try again.'); }
}

async function addAsset(job, { name, type, groupId, due, hours = 0, notes = '', steps = [] }) {
  if (!name) { showMessage(message, 'Give the task a name first.', 'error'); return false; }
  const data = { name, type, groupId: groupId || '', due: due || '', status: 'To do', hidden: false, order: Date.now(), createdAt: serverTimestamp() };
  if (steps.length) data.steps = steps;
  try {
    const ref = await addDoc(collection(db, 'projects', job.id, 'assets'), data);
    const task = { id: ref.id, ...data };
    job.assets.push(task);
    openJobs.add(job.id);
    if (hours || notes) await saveDet(job, { specs: withSpec(det(job).specs, ref.id, { hours, notes }) }).catch(() => {});
    const booked = await bookTask(job, task);
    render(); done(`${name} added.${booked}`);
    return true;
  } catch (err) { failed(err, steps.length ? 'Couldn\u2019t add that task. If this keeps happening, publish the latest database rules (see the README).' : 'Couldn\u2019t add that task. Please try again.'); return false; }
}
// ---------- Client requests ----------
// Clients ask for a new project, or a new job in a current project. You can approve it as is,
// or send it for confirmation with a due date (and optional start date and note): the client
// accepts or asks for a change. Once they accept, it's set up automatically here.
// Nothing is scheduled until you add tasks.
function fmtShort(d) { return new Date(d).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }); }
function renderRequests() {
  const box = document.getElementById('requests-box');
  const review = requests.filter((r) => r.status === 'new' || r.status === 'changes').sort((a, b) => stampOf(a) - stampOf(b));
  const waiting = requests.filter((r) => r.status === 'proposed').sort((a, b) => stampOf(a) - stampOf(b));
  box.hidden = !review.length && !waiting.length;
  if (box.hidden) { box.replaceChildren(); return; }
  const where = (r) => { const job = r.projectId ? projects.find((p) => p.id === r.projectId) : null; return job ? `New job for ${job.title}` : 'New project'; };
  const who = (r) => { const client = clients.find((c) => c.id === r.clientId); return client ? client.name : r.clientEmail; };
  box.replaceChildren(...[
    el('div', { class: 'row-between' }, el('h2', { id: 'requests-h', text: review.length ? `Requests to review (${review.length})` : 'Requests' }),
      el('span', { class: 'muted small', text: 'Approve as is, or send dates for the client to confirm. Nothing is scheduled until you add tasks.' })),
    ...review.map((r) => {
      const client = clients.find((c) => c.id === r.clientId);
      const job = r.projectId ? projects.find((p) => p.id === r.projectId) : null;
      const changes = r.status === 'changes';
      return el('div', { class: 'request-row-admin' + (changes ? ' is-changes' : '') },
        el('div', { class: 'request-main' },
          el('span', { class: 'eyebrow', text: changes ? `${where(r)} \u00b7 asked for a change` : where(r) }),
          el('strong', { text: r.title }),
          el('span', { class: 'muted small', text: [who(r), r.authorName, r.neededBy ? `needed by ${formatDate(r.neededBy)}` : '', `sent ${fmtShort(stampOf(r))}`].filter(Boolean).join(' \u00b7 ') }),
          r.details ? el('p', { class: 'request-details', text: r.details }) : null,
          changes ? el('p', { class: 'request-details request-change', text: `You proposed: due ${formatDate(r.proposedDue)}${r.proposedStart ? `, starting ${formatDate(r.proposedStart)}` : ''}.${r.clientNote ? ` They said: \u201c${r.clientNote}\u201d` : ''}` }) : null),
        el('div', { class: 'asset-actions' },
          el('button', { type: 'button', class: 'btn btn-dark btn-small', text: changes ? 'Send new dates' : 'Send for confirmation', onclick: () => openProposal(r) }),
          el('button', { type: 'button', class: 'btn-link small', text: 'Approve as is', title: 'Set it up now with the client\u2019s own needed-by date, without asking them to confirm',
            onclick: (e) => setUp(r, { projectId: r.projectId, due: r.neededBy || '', start: '' }, e.target) }),
          !job && client && projects.some((p) => isJob(p) && p.clientId === client.id)
            ? el('button', { type: 'button', class: 'btn-link small', text: 'Approve as a job in\u2026', onclick: () => pickProjectFor(r, client) }) : null,
          el('button', { type: 'button', class: 'btn-link small', text: 'Decline', onclick: () => declineRequest(r) })));
    }),
    waiting.length ? el('h3', { class: 'requests-sub', text: `Waiting for the client to confirm (${waiting.length})` }) : null,
    ...waiting.map((r) => el('div', { class: 'request-row-admin is-waiting' },
      el('div', { class: 'request-main' },
        el('span', { class: 'eyebrow', text: where(r) }),
        el('strong', { text: r.title }),
        el('span', { class: 'muted small', text: [who(r), `due ${formatDate(r.proposedDue)}`, r.proposedStart ? `starting ${formatDate(r.proposedStart)}` : '', r.proposedAt && r.proposedAt.toDate ? `sent ${fmtShort(r.proposedAt.toDate())}` : ''].filter(Boolean).join(' \u00b7 ') })),
      el('div', { class: 'asset-actions' },
        el('button', { type: 'button', class: 'btn-link small', text: 'Edit and resend', onclick: () => openProposal(r) }),
        el('button', { type: 'button', class: 'btn-link small', text: 'Set up now', title: 'If they confirmed another way (a call or email), set it up with these dates',
          onclick: (e) => setUp(r, { projectId: r.projectId, due: r.proposedDue, start: r.proposedStart || '' }, e.target) }),
        el('button', { type: 'button', class: 'btn-link small', text: 'Decline', onclick: () => declineRequest(r) }))))
  ].filter(Boolean));
}
function stampOf(x) { return x.createdAt && x.createdAt.toDate ? x.createdAt.toDate().getTime() : Date.now(); }
function declineRequest(r) {
  const note = window.prompt(`Decline \u201c${r.title}\u201d? Add an optional note the client will see (or leave blank).`, '');
  if (note !== null) answerRequest(r, 'declined', note.trim().slice(0, 1000));
}
// On approval, `made` records what was created ({ resultProjectId, resultJobId }) so the client's
// page can tag it "Approved" even if it's renamed.
async function answerRequest(r, status, reply = '', made = {}) {
  try {
    await updateDoc(doc(db, 'requests', r.id), { status, reply, ...made, updatedAt: serverTimestamp() });
    Object.assign(r, { status, reply, ...made });
    renderRequests();
    if (status === 'declined') { sendDecisionEmail(user, r.id, 'declined'); done('Declined. The client gets an email and sees it on their page.'); }
    return true;
  } catch (err) { failed(err, 'Couldn\u2019t update that request. Publish the latest database rules (see the README).'); return false; }
}
// Propose dates for the client to confirm: where it goes, due date, optional start date and a note.
function openProposal(r) {
  const client = clients.find((c) => c.id === r.clientId);
  const theirs = projects.filter((p) => isJob(p) && client && p.clientId === client.id);
  const target = el('select', {}, el('option', { value: '', text: 'A new project' }),
    theirs.map((p) => el('option', { value: p.id, selected: p.id === r.projectId, text: `A new job in ${p.title}` })));
  const today = isoDate(new Date());
  const due = el('input', { type: 'date', min: today, value: r.proposedDue || r.neededBy || '' });
  const start = el('input', { type: 'date', min: today, value: r.proposedStart || '' });
  const note = el('textarea', { rows: '3', maxlength: '1000', placeholder: 'e.g. Two Instagram posts and three stories. First proofs by Jan 20.' });
  note.value = r.proposedNote || '';
  modal({
    title: `Send \u201c${r.title}\u201d for confirmation`, submitText: 'Send to client',
    body: [
      el('p', { class: 'muted small', style: 'margin:0', text: `${client ? client.contactName || client.name : 'The client'} gets an email and sees it on their page to accept or ask for a change. Once they accept, it\u2019s set up here automatically.` }),
      r.status === 'changes' && r.clientNote ? el('p', { class: 'request-details request-change', style: 'margin:0', text: `They said: \u201c${r.clientNote}\u201d` }) : null,
      dialogField('Where it goes', target),
      dialogField('Due date', due, r.neededBy ? `They asked for ${formatDate(r.neededBy)}.` : 'They didn\u2019t give a date.'),
      dialogField('Start date (optional)', start, 'Nothing is booked before this date.'),
      dialogField('Note to the client (optional)', note, 'What\u2019s included, or anything to agree on. Price stays in your QuickBooks quote.')].filter(Boolean),
    onSubmit: async (fail) => {
      if (!due.value) return fail('Choose a due date.');
      if (due.value < today) return fail('The due date is in the past.');
      if (start.value && start.value > due.value) return fail('The start date is after the due date.');
      const data = { status: 'proposed', projectId: target.value, proposedDue: due.value, proposedStart: start.value || '', proposedNote: note.value.trim().slice(0, 1000),
        proposedAt: serverTimestamp(), clientNote: '', updatedAt: serverTimestamp() };
      try {
        await updateDoc(doc(db, 'requests', r.id), data);
        Object.assign(r, data, { proposedAt: { toDate: () => new Date() } });
        sendProposalEmail(user, r.id);
        renderRequests();
        done(`Sent to ${client ? client.contactName || client.name : 'the client'} to confirm. They\u2019ll get an email.`);
        return true;
      } catch (err) { console.error(err); return fail('Couldn\u2019t send it. Publish the latest database rules (see the README).'); }
    }
  });
}
// Accepted proposals are set up when the dashboard opens.
async function setUpAgreed() {
  const agreed = requests.filter((r) => r.status === 'agreed');
  for (const r of agreed) {
    const ok = await setUp(r, { projectId: r.projectId, due: r.proposedDue, start: r.proposedStart || '' }, null, true);
    if (!ok) break;
  }
}
// Create the job (in its project) or the project, with its dates; mark the request accepted.
async function setUp(r, { projectId, due, start }, btn, confirmed = false) {
  const job = projectId ? projects.find((p) => p.id === projectId) : null;
  if (projectId && !job) { showMessage(message, `\u201c${r.title}\u201d was for a project that no longer exists. Send it for confirmation again.`, 'error'); return false; }
  const who = (clients.find((c) => c.id === r.clientId) || {}).contactName || 'The client';
  const lead = confirmed ? `${who} accepted \u201c${r.title}\u201d.` : 'Approved.';
  return job ? approveJob(r, job, { due, start, btn, lead }) : approveProject(r, { due, start, btn, lead });
}
// The request's details go into the project's notes so nothing the client wrote is lost.
function requestNote(r, label) {
  return [`${label}: ${r.title}${r.neededBy ? ` (needed by ${formatDate(r.neededBy)})` : ''}${r.authorName ? `, from ${r.authorName}` : ''}`, r.details,
    r.proposedNote && r.status !== 'new' ? `Agreed: ${r.proposedNote}` : ''].filter(Boolean).join('\n');
}
async function addToNotes(job, text) {
  const info = det(job).info || {};
  const notes = [notesText(info), text].filter(Boolean).join('\n\n').slice(0, 10000);
  await saveDet(job, { info: { notes } }).catch(() => {});
}
// A new job in a project (empty, ready for your tasks), with its dates.
async function approveJob(r, job, { due = '', start = '', btn = null, lead = 'Approved.' } = {}) {
  if (btn) btn.disabled = true;
  if (tasksOf(job).length >= 40) { showMessage(message, 'That project already has 40 jobs.', 'error'); if (btn) btn.disabled = false; return false; }
  const jobId = newId();
  const entry = { id: jobId, name: r.title.slice(0, 120), section: true, ...(due ? { due } : {}), ...(start ? { start } : {}) };
  const ok = await saveProject(job, { groups: [...tasksOf(job), entry] });
  if (!ok) { if (btn) btn.disabled = false; return false; }
  if (r.details || r.neededBy || r.proposedNote) await addToNotes(job, requestNote(r, 'Requested job'));
  openJobs.add(job.id);
  if (await answerRequest(r, 'accepted', '', { resultProjectId: job.id, resultJobId: jobId })) {
    // A client who accepted in the portal already knows; anyone else gets an email.
    if (lead === 'Approved.') sendDecisionEmail(user, r.id, 'approved');
    render(); done(`${lead} ${lead === 'Approved.' ? `\u201c${r.title}\u201d is` : 'It\u2019s'} now a job in ${job.title}${due ? `, due ${formatDate(due)}` : ''}; add its tasks when you\u2019re ready.`);
    return true;
  }
  return false;
}
// A new project (the client can see it), with their details in its notes.
async function approveProject(r, { due = '', start = '', btn = null, lead = 'Approved.' } = {}) {
  const client = clients.find((c) => c.id === r.clientId);
  if (!client) { showMessage(message, 'That client isn\u2019t on your Clients page any more.', 'error'); return false; }
  if (btn) btn.disabled = true;
  try {
    const data = { clientId: client.id, clientName: client.name, clientEmail: client.contactEmail || '', title: r.title.slice(0, 200), kind: 'job',
      billing: 'flat', due: due || '', visibleToClient: true, groups: [], onboarding: [], createdAt: serverTimestamp() };
    const ref = await addDoc(collection(db, 'projects'), data);
    const job = { id: ref.id, ...data, assets: [] };
    projects.push(job); openJobs.add(ref.id);
    const extra = start ? `Agreed start: ${formatDate(start)}` : '';
    if (r.details || r.proposedNote || extra) await addToNotes(job, [requestNote(r, 'Requested project'), extra].filter(Boolean).join('\n'));
    await answerRequest(r, 'accepted', '', { resultProjectId: ref.id, resultJobId: '' });
    render();
    if (lead === 'Approved.') sendDecisionEmail(user, r.id, 'approved');
    done(`${lead} ${lead === 'Approved.' ? `\u201c${data.title}\u201d` : 'The project is'} created for ${client.name}${due ? `, due ${formatDate(due)}` : ''}; add its jobs and tasks when you\u2019re ready.`);
    return true;
  } catch (err) { if (btn) btn.disabled = false; failed(err, 'Couldn\u2019t create that project. Please try again.'); return false; }
}
// A "new project" request that really belongs in a current project: approve it as a job there.
function pickProjectFor(r, client) {
  const list = projects.filter((p) => isJob(p) && p.clientId === client.id);
  const sel = el('select', {}, list.map((j) => el('option', { value: j.id, text: j.title })));
  const dlg = el('dialog', { class: 'form-dialog', 'aria-label': 'Approve as a job' });
  const close = () => dlg.open && dlg.close();
  dlg.append(el('form', { onsubmit: (e) => {
    e.preventDefault(); close();
    approveJob(r, list.find((j) => j.id === sel.value), { due: r.neededBy || '' });
  } }, el('h3', { class: 'dialog-title', text: `Approve \u201c${r.title}\u201d as a job in\u2026` }),
    el('label', { class: 'dialog-field' }, el('span', { class: 'small', text: 'Project' }), sel),
    el('div', { class: 'actions' }, el('button', { class: 'btn btn-dark btn-small', type: 'submit', text: 'Approve' }), el('button', { class: 'btn-link small', type: 'button', text: 'Cancel', onclick: close }))));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
  document.body.append(dlg); dlg.showModal();
}

// Put a task's unscheduled hours on the calendar; returns a short sentence for the message.
async function bookTask(job, task) {
  try {
    const [r] = await autoBook([{ p: job, a: task }], { details, sessions });
    if (!r || !r.blocks.length) return r && r.short ? ' No open work time found to book it.' : '';
    const shown = r.blocks.slice(0, 2).map(blockLabel).join(' and ');
    const more = r.blocks.length > 2 ? ` and ${r.blocks.length - 2} more` : '';
    const late = r.late ? ` ${hrs(r.late / 60)} lands after the due date, so check the calendar.` : '';
    return ` Booked ${shown}${more}${/[.]$/.test(shown + more) ? '' : '.'}${late}`;
  } catch (err) {
    console.error(err);
    return ' It couldn\u2019t be booked on the calendar. Publish the latest database rules (see the README), then use \u201cBook all\u201d on the calendar.';
  }
}

async function addSection(job, name) {
  openJobs.add(job.id);
  const ok = await saveProject(job, { groups: [...tasksOf(job), { id: newId(), name: name.slice(0, 120), section: true }] });
  if (ok) done(`${name} added.`);
  return ok;
}
async function removeSection(job, sec) {
  if (!window.confirm(`Remove the job \u201c${sec.name}\u201d?`)) return;
  openJobs.add(job.id);
  await saveProject(job, { groups: tasksOf(job).filter((x) => x.id !== sec.id) });
}

// One-time move to the task/step layout. Old task headings that hold assets become sections;
// old tasks with no assets (a list of steps, like a t-shirt order) become tasks themselves,
// keeping their id so time already logged against them still counts. Hours and notes move with them.
async function upgradeLayout(job) {
  const old = tasksOf(job).filter((g) => !g.section);
  if (!old.length) return;
  const d = det(job);
  const batch = writeBatch(db);
  const groups = [];
  let specs = d.specs || {};
  const restGroups = { ...(d.groups || {}) };
  const added = [];
  for (const g of tasksOf(job)) {
    if (g.section) { groups.push(g); continue; }
    const hasAssets = job.assets.some((a) => a.groupId === g.id);
    if (hasAssets) { groups.push({ id: g.id, name: g.name, section: true }); continue; }
    const extra = restGroups[g.id] || {};
    const data = { name: g.name.slice(0, 200), type: 'Other', groupId: '', due: '', status: g.done ? 'Done' : 'To do', hidden: false,
      order: (job.assets.reduce((m, a) => Math.max(m, a.order || 0), 0) || Date.now()) + added.length + 1, createdAt: serverTimestamp() };
    batch.set(doc(db, 'projects', job.id, 'assets', g.id), data);
    added.push({ id: g.id, ...data });
    if (extra.hours || notesText(extra)) specs = withSpec(specs, g.id, { hours: Number(extra.hours) || 0, notes: notesText(extra) });
    delete restGroups[g.id];
  }
  batch.update(doc(db, 'projects', job.id), { groups, updatedAt: serverTimestamp() });
  const hadDetails = Object.keys(d).length > 0;
  if (hadDetails || added.length) {
    batch.set(doc(db, 'jobDetails', job.id), { info: d.info || {}, specs, ...(Object.keys(restGroups).length ? { groups: restGroups } : {}), updatedAt: serverTimestamp() });
  }
  await batch.commit();
  job.groups = groups;
  job.assets.push(...added);
  details[job.id] = { ...d, specs, groups: restGroups };
}

async function deleteAsset(job, a) {
  if (!window.confirm(`Delete \u201c${a.name}\u201d? This can\u2019t be undone.`)) return;
  try {
    await deleteDoc(doc(db, 'projects', job.id, 'assets', a.id));
    job.assets = job.assets.filter((x) => x.id !== a.id);
    await releaseFuture(sessions, job.id, a.id).catch(() => 0);
    if ((det(job).specs || {})[a.id]) {
      const specs = { ...det(job).specs }; delete specs[a.id];
      await saveDet(job, { specs }).catch(() => {});
    }
    render();
  } catch (err) { failed(err, 'Couldn\u2019t delete that task.'); }
}
function nextName(title) {
  const year = title.match(/\b(20\d\d)\b/);
  return year ? title.replace(year[1], String(Number(year[1]) + 1)) : `${title} (copy)`;
}
async function duplicateJob(job) {
  const title = window.prompt('Name for the new project. Every job, task, step and note is copied, statuses reset to \u201cTo do\u201d, due dates cleared, and the client won\u2019t see it until you tick \u201cClient can see this\u201d.', nextName(job.title));
  if (!title || !title.trim()) return;
  try {
    const batch = writeBatch(db);
    const ref = doc(collection(db, 'projects'));
    batch.set(ref, {
      clientId: job.clientId, clientName: job.clientName || '', clientEmail: job.clientEmail,
      title: title.trim(), kind: 'job', billing: job.billing || 'flat', due: '',
      groups: tasksOf(job).map((t) => ({ ...t, done: false })), visibleToClient: false, createdAt: serverTimestamp(),
      onboarding: (job.onboarding || []).map((s) => ({ ...s, id: newId(), done: false }))
    });
    const d = det(job); const specs = {};
    job.assets.forEach((a, i) => {
      const aref = doc(collection(db, 'projects', ref.id, 'assets'));
      const from = (d.specs || {})[a.id];
      const copy = withSpec({}, aref.id, { notes: notesText(from), hours: Number(from && from.hours) || 0 });
      Object.assign(specs, copy);
      batch.set(aref, {
        name: a.name, type: a.type, groupId: a.groupId || '', due: '', status: 'To do',
        hidden: !!a.hidden, order: Date.now() + i, createdAt: serverTimestamp(),
        ...(a.steps && a.steps.length ? { steps: a.steps.map((x) => ({ name: x.name, done: false })) } : {})
      });
    });
    const taskQuotes = d.groups || {};
    if (notesText(d.info) || Object.keys(specs).length || Object.keys(taskQuotes).length) {
      batch.set(doc(db, 'jobDetails', ref.id), { info: notesText(d.info) ? { notes: notesText(d.info) } : {}, groups: taskQuotes, specs, updatedAt: serverTimestamp() });
    }
    await batch.commit();
    openJobs.add(ref.id);
    done(`\u201c${title.trim()}\u201d created with ${job.assets.length} tasks.`);
    await loadAll();
  } catch (err) { failed(err, 'Couldn\u2019t duplicate that job. Please try again.'); }
}

async function deleteProject(p) {
  const parts = [isJob(p) && p.assets.length ? `${p.assets.length} assets` : '', 'feedback', 'scheduled and tracked time', (p.proofs || []).length ? `${(p.proofs || []).length} proofs` : ''].filter(Boolean);
  if (!window.confirm(`Delete \u201c${p.title}\u201d with its ${parts.join(', ')}? This can\u2019t be undone.\n\nTip: download the time tracker spreadsheet first if you still need to invoice this time.`)) return;
  try {
    const batch = writeBatch(db);
    (p.assets || []).forEach((a) => batch.delete(doc(db, 'projects', p.id, 'assets', a.id)));
    const fb = await getDocs(collection(db, 'projects', p.id, 'feedback'));
    fb.docs.forEach((d) => batch.delete(d.ref));
    const sched = await getDocs(query(collection(db, 'schedule'), where('projectId', '==', p.id)));
    sched.docs.forEach((d) => batch.delete(d.ref));
    const tracked = await getDocs(query(collection(db, 'timeEntries'), where('projectId', '==', p.id)));
    tracked.docs.forEach((d) => batch.delete(d.ref));
    await deleteProofsOf(p);
    batch.delete(doc(db, 'jobDetails', p.id));
    batch.delete(doc(db, 'projects', p.id));
    await batch.commit();
    projects = projects.filter((x) => x.id !== p.id);
    sessions = sessions.filter((x) => x.projectId !== p.id);
    render();
  } catch (err) { failed(err, 'Couldn\u2019t delete that.'); }
}

// ---------- Forms ----------
const clientForm = document.getElementById('client-form');
const projectForm = document.getElementById('project-form');

function openProjectForm(kind, existing = null) {
  if (!clients.length) { showMessage(message, 'Add a client first (at the bottom of the page), then you can create work for them.', 'error'); return; }
  editing = existing;
  fillClientSelects();
  document.getElementById('p-kind').value = kind;
  document.getElementById('p-checklist-field').hidden = !!existing;
  document.getElementById('p-visible-field').hidden = !!existing;
  const want = kind === 'brand' ? /brand/i : /job/i;
  document.getElementById('p-checklist').replaceChildren(el('option', { value: '', text: 'None' }),
    ...checklists.map((c) => el('option', { value: c.id, text: c.name })));
  const match = checklists.find((c) => want.test(c.name));
  document.getElementById('p-checklist').value = match ? match.id : '';
  document.getElementById('project-form-title').textContent = existing ? `Edit ${kind === 'brand' ? 'brand project' : 'project'}` : kind === 'brand' ? 'New brand project' : 'New project';
  document.getElementById('p-title').placeholder = kind === 'brand' ? 'e.g. Brand identity' : 'e.g. 2027 Spring Home Show lineup';
  if (existing) {
    document.getElementById('p-client').value = existing.clientId;
    document.getElementById('p-title').value = existing.title;
    document.getElementById('p-billing').value = existing.billing || 'flat';
    document.getElementById('p-due').value = existing.due || '';
  }
  projectForm.hidden = false;
  projectForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
  document.getElementById('p-title').focus({ preventScroll: true });
}
function closeProjectForm() { projectForm.reset(); projectForm.hidden = true; editing = null; }
document.getElementById('new-job').addEventListener('click', () => openProjectForm('job'));
document.getElementById('new-brand').addEventListener('click', () => openProjectForm('brand'));
document.getElementById('cancel-project').addEventListener('click', closeProjectForm);
document.getElementById('toggle-client-form').addEventListener('click', () => { clientForm.hidden = false; document.getElementById('c-name').focus(); });
document.getElementById('cancel-client').addEventListener('click', () => { clientForm.reset(); clientForm.hidden = true; });

clientForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = document.getElementById('c-name').value.trim();
  const contactEmail = document.getElementById('c-email').value.trim().toLowerCase();
  if (!name) { showMessage(message, 'The client needs a business name.', 'error'); return; }
  if (contactEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contactEmail)) { showMessage(message, 'That email address doesn\u2019t look right.', 'error'); return; }
  try {
    await addDoc(collection(db, 'clients'), { name, contactName: document.getElementById('c-contact').value.trim(), contactEmail, createdAt: serverTimestamp() });
    clientForm.reset(); clientForm.hidden = true;
    done(`${name} added.`);
    await loadAll();
  } catch (err) { failed(err, 'Couldn\u2019t save that client. Check the email address and try again.'); }
});

projectForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const client = clients.find((c) => c.id === document.getElementById('p-client').value);
  const title = document.getElementById('p-title').value.trim();
  if (!client || !title) { showMessage(message, 'Choose a client and give it a name.', 'error'); return; }
  const kind = document.getElementById('p-kind').value;
  if (editing) {
    const p = editing;
    const changes = { title: title.slice(0, 200), billing: document.getElementById('p-billing').value, due: document.getElementById('p-due').value || '' };
    if (client.id !== p.clientId) {
      if (!window.confirm(`Move \u201c${p.title}\u201d to ${client.name}? ${p.visibleToClient ? `${client.name} will see it in their portal and ${p.clientName || 'the previous client'} won\u2019t.` : 'It stays hidden from clients until you tick \u201cClient can see this\u201d.'}`)) return;
      Object.assign(changes, { clientId: client.id, clientName: client.name, clientEmail: client.contactEmail });
    }
    if (isJob(p)) openJobs.add(p.id);
    closeProjectForm();
    await saveProject(p, changes);
    return;
  }
  const data = {
    clientId: client.id, clientName: client.name, clientEmail: client.contactEmail, title, kind,
    billing: document.getElementById('p-billing').value,
    due: document.getElementById('p-due').value || '',
    visibleToClient: document.getElementById('p-visible').checked,
    createdAt: serverTimestamp()
  };
  if (kind === 'brand') data.stage = 1; else data.groups = [];
  data.onboarding = fromTemplate(document.getElementById('p-checklist').value);
  try {
    const ref = await addDoc(collection(db, 'projects'), data);
    if (kind !== 'brand') openJobs.add(ref.id);
    if (data.onboarding.length) openOnboarding.add(ref.id);
    projectForm.reset(); projectForm.hidden = true;
    done(`${title} added for ${client.name}.`);
    await loadAll();
  } catch (err) { failed(err, 'Couldn\u2019t save that. Please try again.'); }
});

document.getElementById('signout').addEventListener('click', signOutAndLeave);
