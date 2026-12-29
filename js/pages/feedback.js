import { db } from '../firebase-init.js';
import { collection, getDocs, addDoc, updateDoc, deleteDoc, doc, serverTimestamp } from '../vendor/firebase.js';
import { FEEDBACK_SOURCES, ROUNDS, el, currentUser, isAdmin, pageUrl, signOutAndLeave, showMessage } from '../common.js';
import { mountSidebarTimer } from '../timer.js';

const message = document.getElementById('message');
let clients = [];
let projects = [];   // each with .feedback and .assets
const params = new URLSearchParams(window.location.search);
let focusProject = params.get('project') || '';

// ---------- Start up ----------
const user = await currentUser();
if (!user) {
  window.location.replace(pageUrl('index.html'));
} else if (!(await isAdmin(user))) {
  window.location.replace(pageUrl('client.html'));
} else {
  document.getElementById('loading').hidden = true;
  document.getElementById('app').hidden = false;
  mountSidebarTimer();
  setUpForm();
  await loadAll();
  if (focusProject) {
    document.getElementById('f-show').value = 'all';
    render();
    const card = document.getElementById(`thread-${focusProject}`);
    if (card) card.scrollIntoView({ block: 'start' });
  }
}

async function loadAll() {
  try {
    const [c, p] = await Promise.all([getDocs(collection(db, 'clients')), getDocs(collection(db, 'projects'))]);
    clients = c.docs.map((x) => ({ id: x.id, ...x.data() })).sort((a, b) => a.name.localeCompare(b.name));
    projects = p.docs.map((x) => ({ id: x.id, feedback: [], assets: [], ...x.data() }));
    await Promise.all(projects.map(async (proj) => {
      const [f, a] = await Promise.all([
        getDocs(collection(db, 'projects', proj.id, 'feedback')),
        proj.kind === 'brand' ? Promise.resolve({ docs: [] }) : getDocs(collection(db, 'projects', proj.id, 'assets'))
      ]);
      proj.feedback = f.docs.map((x) => ({ id: x.id, ...x.data() })).sort((x, y) => when(x) - when(y));
      proj.assets = a.docs.map((x) => ({ id: x.id, ...x.data() })).sort((x, y) => (x.order || 0) - (y.order || 0));
    }));
    fillSelects();
    render();
  } catch (err) {
    console.error(err);
    showMessage(message, 'Couldn\u2019t load feedback. Check that the latest database rules are published (see the README).', 'error');
  }
}

function when(f) { return f.createdAt && f.createdAt.toDate ? f.createdAt.toDate().getTime() : Date.now(); }
function whenText(f) {
  const d = new Date(when(f));
  return d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) + ' \u00b7 ' + d.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' });
}

// ---------- Rendering ----------
function render() {
  const area = document.getElementById('threads');
  area.replaceChildren();
  const clientId = document.getElementById('f-client').value;
  const show = document.getElementById('f-show').value;
  const search = document.getElementById('f-search').value.trim().toLowerCase();
  const list = projects
    .filter((p) => !clientId || p.clientId === clientId)
    .filter((p) => !focusProject || p.id === focusProject)
    .map((p) => ({ p, entries: p.feedback.filter((f) => !search || f.text.toLowerCase().includes(search)) }))
    .filter(({ p, entries }) => {
      if (focusProject) return true;                      // always show the project you came to see
      if (search && !entries.length) return false;        // nothing matches the search
      return show === 'open' ? p.feedback.some((f) => f.status === 'open') : entries.length > 0;
    })
    .sort((a, b) => latest(b.p) - latest(a.p));

  if (focusProject) {
    area.append(el('div', { class: 'row-between' },
      el('span', { class: 'muted', text: 'Showing one project.' }),
      el('button', { type: 'button', class: 'btn-link', onclick: () => { focusProject = ''; history.replaceState(null, '', 'feedback.html'); render(); }, text: 'Show all projects' })));
  }
  if (!list.length) {
    area.append(el('div', { class: 'card empty', text: show === 'open' ? 'No open feedback. You\u2019re all caught up.' : 'No feedback yet.' }));
    return;
  }
  for (const { p, entries } of list) area.append(thread(p, entries));
}

function latest(p) { return p.feedback.length ? when(p.feedback[p.feedback.length - 1]) : 0; }

function thread(p, entries) {
  const open = p.feedback.filter((f) => f.status === 'open').length;
  const card = el('article', { class: 'card thread', id: `thread-${p.id}` },
    el('div', { class: 'row-between' },
      el('div', {}, el('div', { class: 'eyebrow', text: p.clientName || 'Client' }), el('h3', { class: 'job-title', text: p.title })),
      el('div', { class: 'actions' },
        roundsUsed(p),
        el('span', { class: open ? 'chip waiting' : 'chip done', text: open ? `${open} open` : 'All addressed' }),
        p.visibleToClient ? null : el('span', { class: 'chip hidden-chip', text: 'Project hidden from client' }))));
  if (!entries.length) card.append(el('p', { class: 'muted small', text: 'No feedback on this project yet.' }));
  for (const f of entries) card.append(entry(p, f));
  card.append(replyForm(p));
  return card;
}

function roundsUsed(p) {
  const used = new Set(p.feedback.map((f) => f.round || 0).filter((r) => r > 0));
  if (!used.size) return null;
  const highest = Math.max(...used);
  return el('span', { class: 'muted small', text: highest === 4 ? 'Extra rounds in use' : `Up to round ${highest} of 3` });
}

function entry(p, f) {
  const asset = p.assets.find((a) => a.id === f.assetId);
  const fromClient = f.author === 'client';
  return el('div', { class: 'fb-entry' + (fromClient ? ' from-client' : ' from-studio') + (f.status === 'addressed' ? ' is-addressed' : '') },
    el('div', { class: 'fb-meta' },
      el('strong', { text: fromClient ? (f.authorName || 'Client') : 'MH Design Co.' }),
      el('span', { class: 'chip type', text: FEEDBACK_SOURCES[f.source] || f.source }),
      f.round ? el('span', { class: 'chip', text: ROUNDS[f.round] }) : null,
      asset ? el('span', { class: 'chip', text: asset.name }) : null,
      f.internal ? el('span', { class: 'chip hidden-chip', text: 'Studio-only' }) : null,
      el('span', { class: 'muted small', text: whenText(f) })),
    el('p', { class: 'fb-text', text: f.text }),
    el('div', { class: 'fb-actions' },
      fromClient ? el('span', { class: f.status === 'open' ? 'chip waiting' : 'chip done', text: f.status === 'open' ? 'Open' : 'Addressed' }) : null,
      fromClient ? el('button', { type: 'button', class: 'btn-link small', onclick: () => save(p, f, { status: f.status === 'open' ? 'addressed' : 'open' }), text: f.status === 'open' ? 'Mark addressed' : 'Reopen' }) : null,
      fromClient ? el('select', { class: 'compact', 'aria-label': 'Revision round', onchange: (e) => save(p, f, { round: Number(e.target.value) }) },
        ROUNDS.map((r, i) => el('option', { value: String(i), selected: (f.round || 0) === i, text: r }))) : null,
      el('button', { type: 'button', class: 'btn-link small', onclick: () => remove(p, f), text: 'Delete' })));
}

function replyForm(p) {
  const text = el('textarea', { rows: '2', placeholder: 'Reply, or note a decision\u2026', 'aria-label': `Reply on ${p.title}` });
  const internal = el('input', { type: 'checkbox' });
  return el('form', { class: 'fb-reply', onsubmit: async (e) => {
    e.preventDefault();
    if (!text.value.trim()) return;
    await add(p, { text: text.value.trim(), author: 'studio', authorName: 'MH Design Co.', source: 'portal', round: 0, assetId: '', internal: internal.checked });
  } },
    text,
    el('div', { class: 'row-between' },
      el('label', { class: 'check small' }, internal, 'Studio-only note'),
      el('button', { type: 'submit', class: 'btn btn-dark btn-small', text: 'Add to thread' })));
}

// ---------- Form ----------
function setUpForm() {
  document.getElementById('fb-source').replaceChildren(...Object.entries(FEEDBACK_SOURCES).filter(([k]) => k !== 'portal')
    .map(([k, v]) => el('option', { value: k, text: v })));
  document.getElementById('fb-round').replaceChildren(...ROUNDS.map((r, i) => el('option', { value: String(i), text: r })));
  for (const id of ['f-client', 'f-show', 'f-search']) document.getElementById(id).addEventListener('input', render);
  document.getElementById('fb-project').addEventListener('change', fillAssets);
  document.getElementById('new-feedback').addEventListener('click', () => {
    if (!projects.length) { showMessage(message, 'Create a job or brand project first.', 'error'); return; }
    document.getElementById('fb-form').hidden = false;
    if (focusProject) document.getElementById('fb-project').value = focusProject;
    fillAssets();
    document.getElementById('fb-text').focus();
  });
  document.getElementById('cancel-fb').addEventListener('click', () => { document.getElementById('fb-form').reset(); document.getElementById('fb-form').hidden = true; });
  document.getElementById('fb-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const p = projects.find((x) => x.id === document.getElementById('fb-project').value);
    const text = document.getElementById('fb-text').value.trim();
    if (!p || !text) { showMessage(message, 'Choose a project and write what was said.', 'error'); return; }
    const author = document.getElementById('fb-author').value;
    const client = clients.find((c) => c.id === p.clientId);
    const ok = await add(p, {
      text, author,
      authorName: author === 'client' ? ((client && client.contactName) || p.clientName || 'Client') : 'MH Design Co.',
      source: document.getElementById('fb-source').value,
      round: Number(document.getElementById('fb-round').value),
      assetId: document.getElementById('fb-asset').value,
      internal: document.getElementById('fb-internal').checked
    });
    if (ok) { document.getElementById('fb-form').reset(); document.getElementById('fb-form').hidden = true; }
  });
}

function fillSelects() {
  const keep = document.getElementById('f-client').value;
  document.getElementById('f-client').replaceChildren(el('option', { value: '', text: 'All clients' }), ...clients.map((c) => el('option', { value: c.id, text: c.name })));
  document.getElementById('f-client').value = keep;
  const pick = document.getElementById('fb-project').value;
  document.getElementById('fb-project').replaceChildren(...[...projects].sort((a, b) => (a.clientName || '').localeCompare(b.clientName || ''))
    .map((p) => el('option', { value: p.id, text: `${p.clientName || 'Client'} \u2013 ${p.title}` })));
  if (pick) document.getElementById('fb-project').value = pick;
  fillAssets();
}

function fillAssets() {
  const p = projects.find((x) => x.id === document.getElementById('fb-project').value);
  document.getElementById('fb-asset').replaceChildren(el('option', { value: '', text: 'Whole project' }),
    ...((p && p.assets) || []).map((a) => el('option', { value: a.id, text: a.name })));
}

// ---------- Saving ----------
function done(text) {
  showMessage(message, text, 'success');
  clearTimeout(done.timer);
  done.timer = setTimeout(() => showMessage(message, ''), 2000);
}
function failed(err, text) { console.error(err); showMessage(message, text, 'error'); }

async function add(p, data) {
  try {
    await addDoc(collection(db, 'projects', p.id, 'feedback'), { ...data, status: data.author === 'client' ? 'open' : 'addressed', createdAt: serverTimestamp() });
    done('Added to the log.');
    await loadAll();
    return true;
  } catch (err) { failed(err, 'Couldn\u2019t save that. Please try again.'); return false; }
}

async function save(p, f, changes) {
  try {
    await updateDoc(doc(db, 'projects', p.id, 'feedback', f.id), { ...changes, updatedAt: serverTimestamp() });
    Object.assign(f, changes);
    render(); done('Saved.');
  } catch (err) { failed(err, 'That change didn\u2019t save.'); }
}

async function remove(p, f) {
  if (!window.confirm('Delete this entry from the log? This can\u2019t be undone.')) return;
  try {
    await deleteDoc(doc(db, 'projects', p.id, 'feedback', f.id));
    p.feedback = p.feedback.filter((x) => x.id !== f.id);
    render();
  } catch (err) { failed(err, 'Couldn\u2019t delete that entry.'); }
}

document.getElementById('signout').addEventListener('click', signOutAndLeave);
