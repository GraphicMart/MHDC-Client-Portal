import { db } from '../firebase-init.js';
import { collection, getDocs, addDoc, updateDoc, deleteDoc, doc, serverTimestamp, writeBatch } from '../vendor/firebase.js';
import { STAGES, STAGE_LONG, JOB_STATUSES, ASSET_TYPES, statusClass, el, currentUser, isAdmin, pageUrl, signOutAndLeave, formatDate, showMessage } from '../common.js';

const message = document.getElementById('message');
let clients = [];
let projects = [];          // brand projects and jobs
let checklists = [];       // onboarding checklist templates
let library = [];          // document library (for step links)
let view = 'list';
const openOnboarding = new Set();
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
  document.getElementById('today').textContent = new Date().toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' });
  const hour = new Date().getHours();
  document.getElementById('greeting').textContent = `${hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}. Here's your studio today.`;
  setUpFilters();
  await loadAll();
}

async function loadAll() {
  try {
    const [clientSnap, projectSnap, listSnap, librarySnap] = await Promise.all([
      getDocs(collection(db, 'clients')),
      getDocs(collection(db, 'projects')),
      getDocs(collection(db, 'checklists')),
      getDocs(collection(db, 'library'))
    ]);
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
    render();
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
  renderBrand(brand);
  renderJobs();
  renderClientRows();
}

function visibleToggle(p) {
  return el('label', { class: 'check small' },
    el('input', { type: 'checkbox', checked: !!p.visibleToClient, onchange: (e) => saveProject(p, { visibleToClient: e.target.checked }) }),
    'Client can see this');
}

function renderBrand(list) {
  const box = document.getElementById('brand-list');
  box.replaceChildren();
  if (!list.length) {
    box.append(el('div', { class: 'card empty', text: 'No brand projects yet. Start one with \u201c+ New brand project\u201d.' }));
    return;
  }
  list.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  for (const p of list) {
    const stage = p.stage || 1;
    box.append(el('article', { class: 'card' },
      el('div', { class: 'row-between' },
        el('div', {}, el('div', { class: 'eyebrow', text: p.clientName || 'Client' }), el('h3', { class: 'job-title', text: p.title })),
        el('div', { class: 'muted', text: p.due ? `Due ${formatDate(p.due)}` : 'No due date' })),
      el('div', { class: 'segments', role: 'img', 'aria-label': `Stage ${stage} of 9: ${STAGE_LONG[stage - 1]}` },
        STAGES.map((_, i) => el('span', { class: i < stage - 1 ? 'done' : i === stage - 1 ? 'now' : '' }))),
      el('div', { class: 'row-between' },
        el('select', { class: 'compact', 'aria-label': `Stage for ${p.title}`, onchange: (e) => saveProject(p, { stage: Number(e.target.value) }) },
          STAGE_LONG.map((name, i) => el('option', { value: String(i + 1), selected: stage === i + 1, text: `Stage ${i + 1} of 9: ${name}` }))),
        el('div', { class: 'actions' }, feedbackLink(p), visibleToggle(p),
          el('button', { type: 'button', class: 'btn-link', onclick: () => deleteProject(p), text: 'Delete' }))),
      onboardingBlock(p)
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
    area.append(el('div', { class: 'card empty', text: 'No jobs yet. Add one with \u201c+ New job\u201d.' }));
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

function progress(job) {
  const total = job.assets.length;
  const done = job.assets.filter((a) => a.status === 'Done').length;
  return { total, done, pct: total ? Math.round((done / total) * 100) : 0 };
}

function jobCard(job, assets, f) {
  const { total, done, pct } = progress(job);
  const open = openJobs.has(job.id) || filtersActive(f);
  const details = el('details', { class: 'job card', open, ontoggle: (e) => { if (e.target.open) openJobs.add(job.id); else openJobs.delete(job.id); } });
  details.append(el('summary', {},
    el('div', { class: 'job-summary' },
      el('div', {}, el('div', { class: 'eyebrow', text: job.clientName || 'Client' }), el('h3', { class: 'job-title', text: job.title })),
      el('div', { class: 'job-meta' },
        job.openFeedback ? el('span', { class: 'chip waiting', text: `${job.openFeedback} feedback open` }) : null,
        el('span', { class: 'muted', text: total ? `${done} of ${total} assets done` : 'No assets yet' }),
        el('span', { class: 'muted', text: job.due ? `Due ${formatDate(job.due)}` : '' }))),
    el('div', { class: 'bar', role: 'img', 'aria-label': `${pct}% done` }, el('span', { style: `width:${pct}%` }))));

  const body = el('div', { class: 'job-body' });
  body.append(onboardingBlock(job));
  // Ungrouped assets first, then each group in order.
  const sections = [{ id: '', name: '' }, ...(job.groups || [])];
  for (const g of sections) {
    const list = assets.filter((a) => (a.groupId || '') === g.id);
    if (!g.id && !list.length) continue;
    if (g.id && !list.length && filtersActive(f)) continue;
    const head = g.id ? el('div', { class: 'group-head' },
      el('h4', { text: g.name }),
      job.assets.some((a) => a.groupId === g.id) ? null
        : el('button', { type: 'button', class: 'btn-link small', onclick: () => removeGroup(job, g), text: 'Remove group' })) : null;
    body.append(el('div', { class: 'group' }, head,
      list.length ? el('div', { class: 'asset-list' }, list.map((a) => assetRow(job, a)))
        : el('div', { class: 'muted small-pad', text: 'No assets in this group yet.' })));
  }
  if (!job.assets.length) body.append(el('div', { class: 'muted small-pad', text: 'Add the first asset below. Use groups if this job has parts, like one group per show.' }));

  body.append(addAssetForm(job), jobActions(job));
  details.append(body);
  return details;
}

function assetRow(job, a) {
  return el('div', { class: 'asset' + (a.status === 'Done' ? ' is-done' : '') },
    el('div', { class: 'asset-name' }, el('span', { text: a.name }), a.hidden ? el('span', { class: 'chip hidden-chip', text: 'Hidden from client' }) : null),
    el('span', { class: 'chip type', text: a.type }),
    el('select', { class: 'compact', 'aria-label': `Status for ${a.name}`, onchange: (e) => saveAsset(job, a, { status: e.target.value }) },
      JOB_STATUSES.map((s) => el('option', { selected: a.status === s, text: s }))),
    el('input', { type: 'date', class: 'compact', value: a.due || '', 'aria-label': `Due date for ${a.name}`, onchange: (e) => saveAsset(job, a, { due: e.target.value }) }),
    el('div', { class: 'asset-actions' },
      el('button', { type: 'button', class: 'btn-link small', onclick: () => saveAsset(job, a, { hidden: !a.hidden }), text: a.hidden ? 'Show to client' : 'Hide from client' }),
      el('button', { type: 'button', class: 'btn-link small', onclick: () => deleteAsset(job, a), text: 'Delete' })));
}

function addAssetForm(job) {
  const name = el('input', { placeholder: 'New asset, e.g. Entrance banner', 'aria-label': 'Asset name', required: true });
  const type = el('select', { 'aria-label': 'Asset type' }, ASSET_TYPES.map((t) => el('option', { text: t })));
  const group = el('select', { 'aria-label': 'Group' }, el('option', { value: '', text: 'No group' }), (job.groups || []).map((g) => el('option', { value: g.id, text: g.name })));
  const due = el('input', { type: 'date', 'aria-label': 'Due date' });
  const groupName = el('input', { placeholder: 'New group, e.g. Kamloops Home Show', 'aria-label': 'Group name' });
  return el('div', { class: 'add-forms' },
    el('form', { class: 'inline-form', onsubmit: (e) => { e.preventDefault(); addAsset(job, { name: name.value.trim(), type: type.value, groupId: group.value, due: due.value }); } },
      name, type, (job.groups || []).length ? group : null, due, el('button', { class: 'btn btn-dark btn-small', type: 'submit', text: 'Add asset' })),
    el('form', { class: 'inline-form', onsubmit: (e) => { e.preventDefault(); addGroup(job, groupName.value.trim()); } },
      groupName, el('button', { class: 'btn btn-outline btn-small', type: 'submit', text: 'Add group' })));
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
  const label = el('input', { placeholder: 'Add a step for this job only', 'aria-label': 'New step' });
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

function jobActions(job) {
  return el('div', { class: 'job-actions' },
    el('div', { class: 'actions' }, visibleToggle(job), feedbackLink(job)),
    el('span', { class: 'muted small', text: job.billing === 'hourly' ? 'Hourly' : 'Flat rate' }),
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'btn btn-outline btn-small', onclick: () => duplicateJob(job), text: 'Duplicate job' }),
      el('button', { type: 'button', class: 'btn-link', onclick: () => deleteProject(job), text: 'Delete job' })));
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
    body.append(el('tr', {}, el('td', { colspan: '4', class: 'empty', text: 'No clients yet. Add your first one with \u201c+ New client\u201d.' })));
    return;
  }
  for (const c of clients) {
    body.append(el('tr', {},
      el('td', { style: 'font-weight:500', text: c.name }),
      el('td', { text: c.contactName || '' }),
      el('td', { text: c.contactEmail }),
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
  } catch (err) { failed(err, 'That change didn\u2019t save. Please try again.'); }
}

async function saveAsset(job, a, changes) {
  try {
    await updateDoc(doc(db, 'projects', job.id, 'assets', a.id), { ...changes, updatedAt: serverTimestamp() });
    Object.assign(a, changes);
    render(); done('Saved.');
  } catch (err) { failed(err, 'That change didn\u2019t save. Please try again.'); }
}

async function addAsset(job, { name, type, groupId, due }) {
  if (!name) { showMessage(message, 'Give the asset a name first.', 'error'); return; }
  const data = { name, type, groupId: groupId || '', due: due || '', status: 'To do', hidden: false, order: Date.now(), createdAt: serverTimestamp() };
  try {
    const ref = await addDoc(collection(db, 'projects', job.id, 'assets'), data);
    job.assets.push({ id: ref.id, ...data });
    openJobs.add(job.id);
    render(); done(`${name} added.`);
  } catch (err) { failed(err, 'Couldn\u2019t add that asset. Please try again.'); }
}

async function deleteAsset(job, a) {
  if (!window.confirm(`Delete \u201c${a.name}\u201d? This can\u2019t be undone.`)) return;
  try {
    await deleteDoc(doc(db, 'projects', job.id, 'assets', a.id));
    job.assets = job.assets.filter((x) => x.id !== a.id);
    render();
  } catch (err) { failed(err, 'Couldn\u2019t delete that asset.'); }
}

async function addGroup(job, name) {
  if (!name) { showMessage(message, 'Give the group a name first.', 'error'); return; }
  openJobs.add(job.id);
  await saveProject(job, { groups: [...(job.groups || []), { id: newId(), name }] });
}

async function removeGroup(job, g) {
  await saveProject(job, { groups: (job.groups || []).filter((x) => x.id !== g.id) });
}

// Suggest next year's name: "2027 Spring Home Show lineup" -> "2028 Spring Home Show lineup".
function nextName(title) {
  const year = title.match(/\b(20\d\d)\b/);
  return year ? title.replace(year[1], String(Number(year[1]) + 1)) : `${title} (copy)`;
}

async function duplicateJob(job) {
  const title = window.prompt('Name for the new job. Every asset and group is copied, statuses reset to \u201cTo do\u201d, due dates cleared, and the client won\u2019t see it until you tick \u201cClient can see this\u201d.', nextName(job.title));
  if (!title || !title.trim()) return;
  try {
    const batch = writeBatch(db);
    const ref = doc(collection(db, 'projects'));
    batch.set(ref, {
      clientId: job.clientId, clientName: job.clientName || '', clientEmail: job.clientEmail,
      title: title.trim(), kind: 'job', billing: job.billing || 'flat', due: '',
      groups: job.groups || [], visibleToClient: false, createdAt: serverTimestamp(),
      onboarding: (job.onboarding || []).map((s) => ({ ...s, id: newId(), done: false }))
    });
    job.assets.forEach((a, i) => {
      batch.set(doc(collection(db, 'projects', ref.id, 'assets')), {
        name: a.name, type: a.type, groupId: a.groupId || '', due: '', status: 'To do',
        hidden: !!a.hidden, order: Date.now() + i, createdAt: serverTimestamp()
      });
    });
    await batch.commit();
    openJobs.add(ref.id);
    done(`\u201c${title.trim()}\u201d created with ${job.assets.length} assets.`);
    await loadAll();
  } catch (err) { failed(err, 'Couldn\u2019t duplicate that job. Please try again.'); }
}

async function deleteProject(p) {
  const extra = isJob(p) && p.assets.length ? ` and its ${p.assets.length} assets` : '';
  if (!window.confirm(`Delete \u201c${p.title}\u201d${extra}? This can\u2019t be undone.`)) return;
  try {
    const batch = writeBatch(db);
    (p.assets || []).forEach((a) => batch.delete(doc(db, 'projects', p.id, 'assets', a.id)));
    const fb = await getDocs(collection(db, 'projects', p.id, 'feedback'));
    fb.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'projects', p.id));
    await batch.commit();
    projects = projects.filter((x) => x.id !== p.id);
    render();
  } catch (err) { failed(err, 'Couldn\u2019t delete that.'); }
}

// ---------- Forms ----------
const clientForm = document.getElementById('client-form');
const projectForm = document.getElementById('project-form');

function openProjectForm(kind) {
  if (!clients.length) { showMessage(message, 'Add a client first (at the bottom of the page), then you can create work for them.', 'error'); return; }
  fillClientSelects();
  document.getElementById('p-kind').value = kind;
  const want = kind === 'brand' ? /brand/i : /job/i;
  document.getElementById('p-checklist').replaceChildren(el('option', { value: '', text: 'None' }),
    ...checklists.map((c) => el('option', { value: c.id, text: c.name })));
  const match = checklists.find((c) => want.test(c.name));
  document.getElementById('p-checklist').value = match ? match.id : '';
  document.getElementById('project-form-title').textContent = kind === 'brand' ? 'New brand project' : 'New job';
  document.getElementById('p-title').placeholder = kind === 'brand' ? 'e.g. Brand identity' : 'e.g. 2027 Spring Home Show lineup';
  projectForm.hidden = false;
  document.getElementById('p-title').focus();
}
document.getElementById('new-job').addEventListener('click', () => openProjectForm('job'));
document.getElementById('new-brand').addEventListener('click', () => openProjectForm('brand'));
document.getElementById('cancel-project').addEventListener('click', () => { projectForm.reset(); projectForm.hidden = true; });
document.getElementById('toggle-client-form').addEventListener('click', () => { clientForm.hidden = false; document.getElementById('c-name').focus(); });
document.getElementById('cancel-client').addEventListener('click', () => { clientForm.reset(); clientForm.hidden = true; });

clientForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = document.getElementById('c-name').value.trim();
  const contactEmail = document.getElementById('c-email').value.trim().toLowerCase();
  if (!name || !contactEmail) { showMessage(message, 'Business name and contact email are both needed.', 'error'); return; }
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
