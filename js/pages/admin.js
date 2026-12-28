import { db } from '../firebase-init.js';
import { collection, getDocs, addDoc, updateDoc, deleteDoc, doc, serverTimestamp } from '../vendor/firebase.js';
import { STAGES, STAGE_LONG, JOB_STATUSES, el, currentUser, isAdmin, pageUrl, signOutAndLeave, formatDate, showMessage } from '../common.js';

const message = document.getElementById('message');
let clients = [];
let projects = [];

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
  await loadAll();
}

async function loadAll() {
  try {
    const [clientSnap, projectSnap] = await Promise.all([
      getDocs(collection(db, 'clients')),
      getDocs(collection(db, 'projects'))
    ]);
    clients = clientSnap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.name.localeCompare(b.name));
    projects = projectSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  } catch (err) {
    console.error(err);
    showMessage(message, 'Couldn\u2019t load your data. Check that the database security rules are published (see the README).', 'error');
  }
}

function isOpen(p) {
  return p.kind === 'brand' ? (p.stage || 1) <= 9 && !p.complete : p.status !== 'Done';
}

function render() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const week = new Date(today); week.setDate(week.getDate() + 7);
  const open = projects.filter(isOpen);
  document.getElementById('stat-brand').textContent = open.filter((p) => p.kind === 'brand').length;
  document.getElementById('stat-small').textContent = open.filter((p) => p.kind === 'small').length;
  document.getElementById('stat-due').textContent = open.filter((p) => {
    if (!p.due) return false;
    const d = new Date(p.due + 'T00:00:00');
    return d >= today && d <= week;
  }).length;
  document.getElementById('stat-waiting').textContent = open.filter((p) => p.status === 'Waiting on client').length;

  renderBrandCards(open.filter((p) => p.kind === 'brand'));
  renderProjectRows();
  renderClientRows();
  renderClientOptions();
}

function renderBrandCards(list) {
  const box = document.getElementById('brand-list');
  box.replaceChildren();
  if (!list.length) {
    box.append(el('div', { class: 'card empty', text: 'No active brand projects yet. Add one with \u201c+ New project\u201d below.' }));
    return;
  }
  list.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  for (const p of list) {
    const stage = p.stage || 1;
    const segs = el('div', { class: 'segments', role: 'img', 'aria-label': `Stage ${stage} of 9: ${STAGE_LONG[stage - 1]}` },
      STAGES.map((_, i) => el('span', { class: i < stage - 1 ? 'done' : i === stage - 1 ? 'now' : '' })));
    box.append(el('article', { class: 'card' },
      el('div', { style: 'display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px' },
        el('div', {}, el('div', { style: 'font-size:16px;font-weight:500', text: p.clientName || 'Client' }), el('div', { class: 'muted', text: p.title })),
        el('div', { class: 'muted', text: p.due ? `Due ${formatDate(p.due)}` : 'No due date' })),
      segs,
      el('div', { style: 'font-size:13px' }, el('strong', { style: 'font-weight:500', text: `Stage ${stage} of 9: ` }), STAGE_LONG[stage - 1])
    ));
  }
}

function chipClass(status) {
  return status === 'In progress' ? 'chip progress' : status === 'Waiting on client' ? 'chip waiting' : status === 'Done' ? 'chip done' : 'chip';
}

function renderProjectRows() {
  const body = document.getElementById('project-rows');
  body.replaceChildren();
  if (!projects.length) {
    body.append(el('tr', {}, el('td', { colspan: '6', class: 'empty', text: 'No projects yet. Add a client first, then a project.' })));
    return;
  }
  const sorted = [...projects].sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  for (const p of sorted) {
    const control = p.kind === 'brand'
      ? el('select', { 'aria-label': `Stage for ${p.title}`, onchange: (e) => save(p, { stage: Number(e.target.value) }) },
          STAGE_LONG.map((name, i) => el('option', { value: String(i + 1), selected: (p.stage || 1) === i + 1, text: `${i + 1}. ${name}` })))
      : el('select', { 'aria-label': `Status for ${p.title}`, onchange: (e) => save(p, { status: e.target.value }) },
          JOB_STATUSES.map((s) => el('option', { selected: (p.status || 'To do') === s, text: s })));
    const visible = el('input', { type: 'checkbox', checked: !!p.visibleToClient, 'aria-label': `Client can see ${p.title}`, onchange: (e) => save(p, { visibleToClient: e.target.checked }) });
    body.append(el('tr', {},
      el('td', {}, el('span', { style: 'font-weight:500', text: p.title }), el('span', { class: 'sub', text: `${p.kind === 'brand' ? 'Brand project' : 'Small job'} · ${p.category || ''} · ${p.billing === 'hourly' ? 'Hourly' : 'Flat rate'}` })),
      el('td', { text: p.clientName || '' }),
      el('td', {}, control),
      el('td', { text: formatDate(p.due) }),
      el('td', {}, el('label', { class: 'check' }, visible, p.visibleToClient ? 'Yes' : 'No')),
      el('td', {}, el('button', { type: 'button', class: 'btn-link', onclick: () => removeProject(p), text: 'Delete' }))
    ));
  }
}

function renderClientRows() {
  const body = document.getElementById('client-rows');
  body.replaceChildren();
  if (!clients.length) {
    body.append(el('tr', {}, el('td', { colspan: '4', class: 'empty', text: 'No clients yet. Add your first one with \u201c+ New client\u201d.' })));
    return;
  }
  for (const c of clients) {
    const count = projects.filter((p) => p.clientId === c.id).length;
    body.append(el('tr', {},
      el('td', { style: 'font-weight:500', text: c.name }),
      el('td', { text: c.contactName || '' }),
      el('td', { text: c.contactEmail }),
      el('td', { text: String(count) })
    ));
  }
}

function renderClientOptions() {
  const select = document.getElementById('p-client');
  select.replaceChildren(...clients.map((c) => el('option', { value: c.id, text: c.name })));
}

async function save(p, changes) {
  try {
    await updateDoc(doc(db, 'projects', p.id), { ...changes, updatedAt: serverTimestamp() });
    Object.assign(p, changes);
    render();
    showMessage(message, 'Saved.', 'success');
    setTimeout(() => showMessage(message, ''), 1800);
  } catch (err) {
    console.error(err);
    showMessage(message, 'That change didn\u2019t save. Please try again.', 'error');
  }
}

async function removeProject(p) {
  if (!window.confirm(`Delete \u201c${p.title}\u201d for ${p.clientName}? This can\u2019t be undone.`)) return;
  try {
    await deleteDoc(doc(db, 'projects', p.id));
    projects = projects.filter((x) => x.id !== p.id);
    render();
  } catch (err) {
    showMessage(message, 'Couldn\u2019t delete that project.', 'error');
  }
}

// Forms
const clientForm = document.getElementById('client-form');
const projectForm = document.getElementById('project-form');
document.getElementById('toggle-client-form').addEventListener('click', () => { clientForm.hidden = false; document.getElementById('c-name').focus(); });
document.getElementById('cancel-client').addEventListener('click', () => { clientForm.reset(); clientForm.hidden = true; });
document.getElementById('toggle-project-form').addEventListener('click', () => {
  if (!clients.length) { showMessage(message, 'Add a client first, then you can create projects for them.', 'error'); return; }
  projectForm.hidden = false; document.getElementById('p-title').focus();
});
document.getElementById('cancel-project').addEventListener('click', () => { projectForm.reset(); projectForm.hidden = true; });
document.getElementById('p-kind').addEventListener('change', (e) => {
  document.getElementById('p-category').value = e.target.value === 'brand' ? 'Brand identity' : 'Print';
});

clientForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = document.getElementById('c-name').value.trim();
  const contactEmail = document.getElementById('c-email').value.trim().toLowerCase();
  if (!name || !contactEmail) { showMessage(message, 'Business name and contact email are both needed.', 'error'); return; }
  try {
    await addDoc(collection(db, 'clients'), {
      name, contactName: document.getElementById('c-contact').value.trim(), contactEmail, createdAt: serverTimestamp()
    });
    clientForm.reset(); clientForm.hidden = true;
    showMessage(message, `${name} added.`, 'success');
    await loadAll();
  } catch (err) {
    console.error(err);
    showMessage(message, 'Couldn\u2019t save that client. Please try again.', 'error');
  }
});

projectForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const client = clients.find((c) => c.id === document.getElementById('p-client').value);
  const title = document.getElementById('p-title').value.trim();
  if (!client || !title) { showMessage(message, 'Choose a client and give the project a name.', 'error'); return; }
  const kind = document.getElementById('p-kind').value;
  const data = {
    clientId: client.id, clientName: client.name, clientEmail: client.contactEmail,
    title, kind,
    category: document.getElementById('p-category').value,
    billing: document.getElementById('p-billing').value,
    due: document.getElementById('p-due').value || '',
    visibleToClient: document.getElementById('p-visible').checked,
    createdAt: serverTimestamp()
  };
  if (kind === 'brand') data.stage = 1; else data.status = 'To do';
  try {
    await addDoc(collection(db, 'projects'), data);
    projectForm.reset(); projectForm.hidden = true;
    showMessage(message, `${title} added for ${client.name}.`, 'success');
    await loadAll();
  } catch (err) {
    console.error(err);
    showMessage(message, 'Couldn\u2019t save that project. Please try again.', 'error');
  }
});

document.getElementById('signout').addEventListener('click', signOutAndLeave);
