import { db } from '../firebase-init.js';
import { collection, getDocs, addDoc, updateDoc, deleteDoc, doc, serverTimestamp, writeBatch } from '../vendor/firebase.js';
import { el, currentUser, isAdmin, pageUrl, signOutAndLeave, showMessage } from '../common.js';

const message = document.getElementById('message');
let docs = [];
let lists = [];
let clients = [];
let projects = [];
let editing = null;   // document being edited
let using = null;     // document open in the "Use" panel

const USED_FOR = { both: 'Brand projects and jobs', brand: 'Brand projects', job: 'Jobs' };

// ---------- Starter content ----------
const WELCOME_SUBJECT = 'Welcome to MH Design Co. \u2013 here\u2019s what happens next';
const WELCOME_BODY = `Hi {contact},

Thank you for choosing MH Design Co. for your {project}. I\u2019m looking forward to working with you, and I want the process to feel clear and easy from the start, so here\u2019s what to expect.

# What happens next

1. Discovery questionnaire. I\u2019ll send you a questionnaire about your business, your customers and your goals. Your answers shape everything that follows, so take your time with it.
2. Kickoff call. Once your answers are in, we\u2019ll book a call to go through them together and agree on the direction.
3. Concepts. I\u2019ll present your first concepts on a video call and walk you through the thinking behind each one.
4. Refining and final files. We\u2019ll refine the direction you choose, then I\u2019ll deliver your final files and brand guidelines.

# Your client portal

You can check where your project stands at any time in your client portal:
{portal}

Sign in with this email address. There\u2019s no password: you\u2019ll get a sign-in link by email. The first one sometimes lands in spam, so check there if it doesn\u2019t arrive, or choose \u201cContinue with Google\u201d.

# Feedback and questions

To keep everything in one place, please send feedback and questions by replying to this email thread. That way nothing gets missed between calls, and we both have a record of decisions.

Thanks again, {contact}. I\u2019m excited to get started.

Matthew Hillar
MH Design Co.`;

const STARTER_DOCS = [
  { key: 'quote', name: 'Quote / estimate', kind: 'link', usedFor: 'both', version: '', url: 'https://qbo.intuit.com/', subject: '', body: '' },
  { key: 'welcome', name: 'Welcome email', kind: 'text', usedFor: 'brand', version: 'v1', url: '', subject: WELCOME_SUBJECT, body: WELCOME_BODY },
  { key: 'contract', name: 'Design services agreement', kind: 'text', usedFor: 'both', version: 'Draft', url: '', subject: '',
    body: '# Design services agreement\n\nPrepared for {business} on {today}.\n\nThis template is empty for now. We\u2019ll write it together next.' },
  { key: 'questionnaire', name: 'Discovery questionnaire', kind: 'text', usedFor: 'brand', version: 'Draft', url: '', subject: '',
    body: '# Discovery questionnaire\n\nPrepared for {business}.\n\nThis template is empty for now. We\u2019ll write it together after the contract.' }
];
const STARTER_LISTS = [
  { name: 'Brand project onboarding', steps: [
    ['Quote sent', 'quote'], ['Quote accepted'], ['Contract sent', 'contract'], ['Contract signed and deposit received'],
    ['Welcome email sent', 'welcome'], ['Discovery questionnaire sent', 'questionnaire'], ['Questionnaire returned'], ['Kickoff call booked']] },
  { name: 'Job onboarding', steps: [['Quote sent', 'quote'], ['Quote accepted'], ['Files or brief received from client']] }
];

// ---------- Start up ----------
const user = await currentUser();
if (!user) {
  window.location.replace(pageUrl('index.html'));
} else if (!(await isAdmin(user))) {
  window.location.replace(pageUrl('client.html'));
} else {
  document.getElementById('loading').hidden = true;
  document.getElementById('app').hidden = false;
  await loadAll();
  const params = new URLSearchParams(window.location.search);
  const wanted = docs.find((d) => d.id === params.get('use'));
  if (wanted) openUse(wanted, params.get('project') || '');
}

async function loadAll() {
  try {
    const [d, l, c, p] = await Promise.all(['library', 'checklists', 'clients', 'projects'].map((name) => getDocs(collection(db, name))));
    docs = d.docs.map((x) => ({ id: x.id, ...x.data() })).sort((a, b) => a.name.localeCompare(b.name));
    lists = l.docs.map((x) => ({ id: x.id, ...x.data() })).sort((a, b) => a.name.localeCompare(b.name));
    clients = c.docs.map((x) => ({ id: x.id, ...x.data() }));
    projects = p.docs.map((x) => ({ id: x.id, ...x.data() })).sort((a, b) => (a.clientName || '').localeCompare(b.clientName || ''));
    render();
  } catch (err) {
    console.error(err);
    showMessage(message, 'Couldn\u2019t load the library. Check that the latest database rules are published (see the README).', 'error');
  }
}

// ---------- Rendering ----------
function render() {
  document.getElementById('starter').hidden = !!(docs.length || lists.length);
  renderDocs();
  renderLists();
}

function updatedText(d) {
  const when = d.updatedAt && d.updatedAt.toDate ? d.updatedAt.toDate() : d.createdAt && d.createdAt.toDate ? d.createdAt.toDate() : null;
  return [d.version, when ? `updated ${when.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''].filter(Boolean).join(' \u00b7 ');
}

function renderDocs() {
  const box = document.getElementById('doc-list');
  box.replaceChildren();
  if (!docs.length) {
    box.append(el('div', { class: 'card empty', text: 'No documents yet.' }));
    return;
  }
  for (const d of docs) {
    box.append(el('article', { class: 'card doc-card' },
      el('div', { class: 'eyebrow', text: d.kind === 'link' ? 'Link' : 'Written here' }),
      el('h3', { class: 'job-title', text: d.name }),
      el('div', { class: 'muted small', text: USED_FOR[d.usedFor] || '' }),
      el('div', { class: 'muted small', text: updatedText(d) }),
      el('div', { class: 'actions', style: 'margin-top:auto' },
        d.kind === 'link'
          ? el('a', { class: 'btn btn-dark btn-small', href: d.url, target: '_blank', rel: 'noopener', text: 'Open' })
          : el('button', { class: 'btn btn-dark btn-small', type: 'button', onclick: () => openUse(d, ''), text: 'Use' }),
        el('button', { class: 'btn-link', type: 'button', onclick: () => openForm(d), text: 'Edit' }),
        el('button', { class: 'btn-link', type: 'button', onclick: () => removeDoc(d), text: 'Delete' }))));
  }
}

function docOptions(selected) {
  return [el('option', { value: '', text: 'No document' }), ...docs.map((d) => el('option', { value: d.id, selected: d.id === selected, text: d.name }))];
}

function renderLists() {
  const area = document.getElementById('list-area');
  area.replaceChildren();
  if (!lists.length) area.append(el('div', { class: 'empty', text: 'No checklists yet.' }));
  for (const list of lists) area.append(listEditor(list));
}

function listEditor(list) {
  const steps = (list.steps || []).map((s) => ({ ...s }));
  const name = el('input', { value: list.name, 'aria-label': 'Checklist name' });
  const rows = el('div', { class: 'stack', style: 'gap:8px' });
  const drawRows = () => {
    rows.replaceChildren(...steps.map((s, i) => el('div', { class: 'step-edit' },
      el('span', { class: 'muted small', text: `${i + 1}.` }),
      el('input', { value: s.label, 'aria-label': `Step ${i + 1}`, oninput: (e) => { s.label = e.target.value; } }),
      el('select', { 'aria-label': `Document for step ${i + 1}`, onchange: (e) => { s.docId = e.target.value; } }, docOptions(s.docId || '')),
      el('button', { type: 'button', class: 'btn-link small', onclick: () => { steps.splice(i, 1); drawRows(); }, text: 'Remove' }))));
  };
  drawRows();
  return el('div', { class: 'card stack', style: 'background:#fbf9f4' },
    el('div', { style: 'max-width:420px' }, el('label', { text: 'Checklist name' }), name),
    rows,
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'btn btn-outline btn-small', onclick: () => { steps.push({ label: '', docId: '' }); drawRows(); rows.lastChild.querySelector('input').focus(); }, text: '+ Add step' }),
      el('button', { type: 'button', class: 'btn btn-dark btn-small', onclick: () => saveList(list, name.value.trim(), steps), text: 'Save checklist' }),
      el('button', { type: 'button', class: 'btn-link', onclick: () => removeList(list), text: 'Delete' })));
}

// ---------- Fill-ins, preview and printing ----------
function fill(text, projectId) {
  const p = projects.find((x) => x.id === projectId);
  const c = p ? clients.find((x) => x.id === p.clientId) : null;
  const first = c && c.contactName ? c.contactName.split(' ')[0] : '';
  const values = {
    contact: first || 'there',
    business: (c && c.name) || (p && p.clientName) || '[client business]',
    project: (p && p.title) || '[project]',
    portal: pageUrl('index.html'),
    today: new Date().toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' })
  };
  return String(text || '').replace(/\{(contact|business|project|portal|today)\}/g, (_, k) => values[k]);
}

// Turns the text into headings and paragraphs, always as plain text (never HTML).
function formatted(text) {
  const out = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n');
    if (lines[0].startsWith('# ')) {
      out.push(el('h3', { text: lines[0].slice(2) }));
      lines.shift();
      if (!lines.length) continue;
    }
    const p = el('p');
    lines.forEach((line, i) => { if (i) p.append(el('br')); p.append(line); });
    out.push(p);
  }
  return out;
}

function plainText(text) {
  return text.replace(/^# /gm, '');
}

function openUse(d, projectId) {
  using = d;
  const select = document.getElementById('use-project');
  const relevant = projects.filter((p) => d.usedFor === 'both' || (d.usedFor === 'brand' ? p.kind === 'brand' : p.kind !== 'brand'));
  select.replaceChildren(el('option', { value: '', text: 'No project (leave fill-ins blank)' }),
    ...relevant.map((p) => el('option', { value: p.id, selected: p.id === projectId, text: `${p.clientName || 'Client'} \u2013 ${p.title}` })));
  document.getElementById('use-title').textContent = d.name;
  document.getElementById('use-panel').hidden = false;
  drawPreview();
  document.getElementById('use-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function drawPreview() {
  const pid = document.getElementById('use-project').value;
  const subject = fill(using.subject, pid);
  document.getElementById('use-subject').textContent = subject ? `Subject: ${subject}` : '';
  document.getElementById('use-preview').replaceChildren(...formatted(fill(using.body, pid)));
}

document.getElementById('use-project').addEventListener('change', drawPreview);
document.getElementById('close-use').addEventListener('click', () => { document.getElementById('use-panel').hidden = true; using = null; });
document.getElementById('copy-doc').addEventListener('click', async () => {
  const pid = document.getElementById('use-project').value;
  const subject = fill(using.subject, pid);
  const text = (subject ? `Subject: ${subject}\n\n` : '') + plainText(fill(using.body, pid));
  try {
    await navigator.clipboard.writeText(text);
    done('Copied. Paste it into your email.');
  } catch (err) { failed(err, 'Your browser blocked copying. Select the text in the preview and copy it instead.'); }
});
document.getElementById('print-doc').addEventListener('click', () => {
  const pid = document.getElementById('use-project').value;
  const area = document.getElementById('print-area');
  area.replaceChildren(
    el('header', { class: 'print-head' }, el('img', { src: 'assets/favicon.svg', alt: '' }), el('div', {}, el('strong', { text: 'MH Design Co.' }), el('div', { text: 'mhdesignco.ca' }))),
    ...formatted(fill(using.body, pid)));
  const before = document.title;
  const p = projects.find((x) => x.id === pid);
  document.title = [using.name, p && p.clientName].filter(Boolean).join(' \u2013 ');
  window.print();
  document.title = before;
});

// ---------- Document form ----------
const form = document.getElementById('doc-form');
function syncKind() {
  const link = document.getElementById('d-kind').value === 'link';
  document.getElementById('d-link-fields').hidden = !link;
  document.getElementById('d-text-fields').hidden = link;
}
function openForm(d) {
  editing = d || null;
  document.getElementById('doc-form-title').textContent = d ? `Edit: ${d.name}` : 'New document';
  document.getElementById('d-name').value = d ? d.name : '';
  document.getElementById('d-kind').value = d ? d.kind : 'text';
  document.getElementById('d-used').value = d ? d.usedFor : 'both';
  document.getElementById('d-version').value = d ? d.version || '' : '';
  document.getElementById('d-url').value = d ? d.url || '' : '';
  document.getElementById('d-subject').value = d ? d.subject || '' : '';
  document.getElementById('d-body').value = d ? d.body || '' : '';
  syncKind();
  form.hidden = false;
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  document.getElementById('d-name').focus({ preventScroll: true });
}
document.getElementById('d-kind').addEventListener('change', syncKind);
document.getElementById('new-doc').addEventListener('click', () => openForm(null));
document.getElementById('cancel-doc').addEventListener('click', () => { form.hidden = true; editing = null; });

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const kind = document.getElementById('d-kind').value;
  const data = {
    name: document.getElementById('d-name').value.trim(),
    kind,
    usedFor: document.getElementById('d-used').value,
    version: document.getElementById('d-version').value.trim(),
    url: kind === 'link' ? document.getElementById('d-url').value.trim() : '',
    subject: kind === 'text' ? document.getElementById('d-subject').value.trim() : '',
    body: kind === 'text' ? document.getElementById('d-body').value : '',
    updatedAt: serverTimestamp()
  };
  if (!data.name) { showMessage(message, 'Give the document a name.', 'error'); return; }
  if (kind === 'link' && !/^https:\/\/.+/.test(data.url)) { showMessage(message, 'Links need to start with https://', 'error'); return; }
  try {
    if (editing) await updateDoc(doc(db, 'library', editing.id), data);
    else await addDoc(collection(db, 'library'), { ...data, createdAt: serverTimestamp() });
    form.hidden = true; editing = null;
    done(`${data.name} saved.`);
    await loadAll();
  } catch (err) { failed(err, 'Couldn\u2019t save that document. Please try again.'); }
});

// ---------- Saving ----------
function done(text) {
  showMessage(message, text, 'success');
  clearTimeout(done.timer);
  done.timer = setTimeout(() => showMessage(message, ''), 2500);
}
function failed(err, text) { console.error(err); showMessage(message, text, 'error'); }

async function removeDoc(d) {
  if (!window.confirm(`Delete \u201c${d.name}\u201d? Checklist steps linked to it will keep their names but lose the link.`)) return;
  try { await deleteDoc(doc(db, 'library', d.id)); await loadAll(); } catch (err) { failed(err, 'Couldn\u2019t delete that document.'); }
}

async function saveList(list, name, steps) {
  if (!name) { showMessage(message, 'Give the checklist a name.', 'error'); return; }
  const clean = steps.filter((s) => s.label.trim()).map((s) => ({ label: s.label.trim().slice(0, 200), docId: s.docId || '' }));
  try {
    if (list.id) await updateDoc(doc(db, 'checklists', list.id), { name, steps: clean, updatedAt: serverTimestamp() });
    else await addDoc(collection(db, 'checklists'), { name, steps: clean, createdAt: serverTimestamp() });
    done(`${name} saved.`);
    await loadAll();
  } catch (err) { failed(err, 'Couldn\u2019t save that checklist.'); }
}

async function removeList(list) {
  if (!list.id) { lists = lists.filter((x) => x !== list); renderLists(); return; }
  if (!window.confirm(`Delete the \u201c${list.name}\u201d checklist? Jobs already using it keep their steps.`)) return;
  try { await deleteDoc(doc(db, 'checklists', list.id)); await loadAll(); } catch (err) { failed(err, 'Couldn\u2019t delete that checklist.'); }
}

document.getElementById('new-list').addEventListener('click', () => {
  lists.push({ name: 'New checklist', steps: [{ label: 'Quote sent', docId: (docs.find((d) => d.kind === 'link') || {}).id || '' }] });
  renderLists();
});

document.getElementById('add-starter').addEventListener('click', async () => {
  try {
    const batch = writeBatch(db);
    const ids = {};
    for (const s of STARTER_DOCS) {
      const ref = doc(collection(db, 'library'));
      ids[s.key] = ref.id;
      const { key, ...data } = s;
      batch.set(ref, { ...data, createdAt: serverTimestamp() });
    }
    for (const l of STARTER_LISTS) {
      batch.set(doc(collection(db, 'checklists')), {
        name: l.name, steps: l.steps.map(([label, key]) => ({ label, docId: key ? ids[key] : '' })), createdAt: serverTimestamp()
      });
    }
    await batch.commit();
    done('Starter templates added.');
    await loadAll();
  } catch (err) { failed(err, 'Couldn\u2019t add the starter templates. Check that the latest database rules are published.'); }
});

document.getElementById('signout').addEventListener('click', signOutAndLeave);
