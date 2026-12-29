// Proof review: the client (or the studio) pins notes to spots or marks areas on an image,
// replies to notes, and the client approves the proof or sends their changes.
import { db } from '../firebase-init.js';
import { collection, getDocs, getDoc, addDoc, updateDoc, deleteDoc, doc, query, where, serverTimestamp } from '../vendor/firebase.js';
import { el, currentUser, isAdmin, pageUrl, signOutAndLeave, showMessage } from '../common.js';
import { sendAlert } from '../alert.js';
import { STATUS_STUDIO, STATUS_CLIENT, STATUS_CLASS, loadImage, setProof, stamp } from '../proofs.js';
import { uploadFromFile } from '../proofs-admin.js';

const message = document.getElementById('message');
const stage = document.getElementById('stage');
const canvas = document.getElementById('canvas');
const img = document.getElementById('proof-img');
const marks = document.getElementById('marks');
const params = new URLSearchParams(window.location.search);
const projectId = params.get('project') || '';
const proofId = params.get('proof') || '';
const ID = /^[A-Za-z0-9_-]{1,64}$/;

let user = null; let studio = false; let email = ''; let myName = '';
let project = null; let proof = null; let versions = []; let notes = [];
let zoom = 1; let fit = 1; let tool = 'pin';
let selected = ''; let pending = null; let replyingTo = ''; let editingId = '';

document.getElementById('signout').addEventListener('click', signOutAndLeave);


async function start() {
  email = (user.email || '').toLowerCase();
  studio = await isAdmin(user);
  document.getElementById('back').href = studio ? 'admin.html' : 'client.html';
  document.getElementById('back').textContent = studio ? '\u2039 Back to dashboard' : '\u2039 Back to your projects';
  try {
    if (!ID.test(projectId) || !ID.test(proofId)) throw new Error('bad link');
    const [projectSnap, proofSnap] = await Promise.all([getDoc(doc(db, 'projects', projectId)), getDoc(doc(db, 'projects', projectId, 'proofs', proofId))]);
    if (!projectSnap.exists() || !proofSnap.exists()) throw new Error('missing');
    project = { id: projectSnap.id, ...projectSnap.data() };
    proof = { id: proofSnap.id, ...proofSnap.data() };
    const vq = studio
      ? query(collection(db, 'projects', projectId, 'proofs'), where('series', '==', proof.series))
      : query(collection(db, 'projects', projectId, 'proofs'), where('hidden', '==', false), where('series', '==', proof.series));
    const [vSnap, dataUrl] = await Promise.all([getDocs(vq), loadImage(projectId, proofId), loadNotes()]);
    versions = vSnap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.version - b.version);
    if (studio) myName = 'MH Design Co.';
    else {
      const c = await getDocs(query(collection(db, 'clients'), where('contactEmail', '==', email)));
      myName = c.docs[0] ? (c.docs[0].data().contactName || '') : '';
    }
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = dataUrl; });
    img.alt = `Proof: ${proof.name}, version ${proof.version}`;
    document.getElementById('loading').hidden = true;
    document.getElementById('app').hidden = false;
    setUp();
    fitZoom();
    renderHead();
    render();
  } catch (err) {
    console.error(err);
    document.getElementById('loading').hidden = true;
    document.getElementById('app').hidden = false;
    document.querySelector('.proof-layout').hidden = true;
    showMessage(message, 'This proof isn\u2019t available. It may have been removed or replaced; go back and open it again.', 'error');
  }
}

async function loadNotes() {
  const snap = await getDocs(collection(db, 'projects', projectId, 'proofs', proofId, 'notes'));
  notes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// ---------- Header, version, decision ----------
const latest = () => versions.length ? versions[versions.length - 1] : proof;
const isLatest = () => latest().id === proof.id;
function when(ts) { return ts && ts.toDate ? ts.toDate().toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' }) : 'just now'; }
function onWhen(ts) { return ts && ts.toDate ? `on ${when(ts)}` : 'just now'; }

function renderHead() {
  document.getElementById('p-job').textContent = `${studio && project.clientName ? `${project.clientName} \u00b7 ` : ''}${project.title}`;
  document.getElementById('p-name').textContent = proof.name;
  document.title = `${proof.name} \u00b7 Proof review \u00b7 MH Design Co.`;
  const vPick = document.getElementById('p-version');
  vPick.replaceChildren(...versions.map((v) => el('option', { value: v.id, selected: v.id === proof.id, text: `Version ${v.version}${v.id === latest().id ? ' (latest)' : ''}` })));
  vPick.hidden = versions.length < 2;
  const labels = studio ? STATUS_STUDIO : STATUS_CLIENT;
  document.getElementById('p-status').replaceChildren(...[el('span', { class: STATUS_CLASS[proof.status] || 'chip', text: labels[proof.status] || proof.status }),
    studio && proof.hidden ? el('span', { class: 'chip', style: 'margin-left:6px', text: 'Hidden from client' }) : null].filter(Boolean));

  const actions = document.getElementById('p-actions');
  const banner = document.getElementById('decision-area');
  actions.replaceChildren(); banner.replaceChildren();
  if (!isLatest()) {
    banner.append(el('div', { class: 'message' }, `You\u2019re looking at version ${proof.version}. `,
      el('a', { href: `proof.html?project=${projectId}&proof=${latest().id}`, text: `Open version ${latest().version} (latest)` })));
  }
  if (proof.status !== 'review') {
    const who = studio ? (proof.decidedBy || 'The client') : 'You';
    banner.append(el('div', { class: 'message', 'data-kind': proof.status === 'approved' ? 'success' : 'info',
      text: proof.status === 'approved'
        ? `${who} approved this proof ${onWhen(proof.decidedAt)}.`
        : `${who} sent changes ${onWhen(proof.decidedAt)}.${studio ? ' Upload a new version when it\u2019s ready.' : ' MH Design Co. will upload a new version for you.'}` }));
  }
  if (studio) {
    const picker = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const top = latest();
        const { saved } = await uploadFromFile(project, f, { name: top.name, assetId: top.assetId, hidden: top.hidden, series: top.series, version: top.version + 1 }, (t) => showMessage(message, t));
        window.location.href = `proof.html?project=${projectId}&proof=${saved.id}`;
      } catch (err) { console.error(err); showMessage(message, err.message || 'That upload didn\u2019t work.', 'error'); }
    } });
    actions.append(...[picker,
      proof.status !== 'review' ? el('button', { class: 'btn btn-outline btn-small', type: 'button', text: 'Reopen for review', onclick: async () => {
        await setProof(projectId, proof, { status: 'review', decidedBy: '', decidedAt: null }); renderHead();
      } }) : null,
      el('button', { class: 'btn btn-outline btn-small', type: 'button', text: proof.hidden ? 'Show to client' : 'Hide from client', onclick: async () => {
        await setProof(projectId, proof, { hidden: !proof.hidden }); renderHead();
      } }),
      el('button', { class: 'btn btn-dark btn-small', type: 'button', text: `Upload version ${latest().version + 1}`, onclick: () => picker.click() })].filter(Boolean));
  } else if (isLatest() && proof.status === 'review') {
    actions.append(
      el('button', { class: 'btn btn-outline btn-small', type: 'button', text: 'Send my changes', onclick: () => decide('changes') }),
      el('button', { class: 'btn btn-primary btn-small', type: 'button', text: 'Approve', onclick: () => decide('approved') }));
  }
}

function myOpenNotes() {
  return numbered().filter(({ n }) => n.author === 'client' && n.authorEmail === email && n.status === 'open');
}

// The client approves, or sends their notes. Either way it's logged as feedback on the
// project (so it shows in the studio's feedback log and triggers the email alert).
function decide(kind) {
  const area = document.getElementById('decision-area');
  const mine = myOpenNotes();
  const extra = el('textarea', { rows: '3', maxlength: '1500', placeholder: kind === 'approved' ? 'A message for MH Design Co. (optional)' : 'Anything else to add? (optional)', 'aria-label': 'Message' });
  const go = el('button', { class: 'btn btn-primary btn-small', type: 'submit', text: kind === 'approved' ? 'Approve this proof' : `Send ${mine.length ? `${mine.length} note${mine.length === 1 ? '' : 's'}` : 'changes'}` });
  area.replaceChildren(el('form', { class: 'card stack decision-card', style: 'gap:10px', onsubmit: async (e) => {
    e.preventDefault();
    const note = extra.value.trim();
    if (kind === 'changes' && !mine.length && !note) { showMessage(message, 'Add a note on the image, or write what you\u2019d like changed, first.', 'error'); return; }
    go.disabled = true;
    const lines = mine.map(({ n, num }) => `#${num}${n.kind === 'box' ? ' (area)' : ''}: ${n.text}`);
    let text = kind === 'approved'
      ? `Approved the proof \u201c${proof.name}\u201d (version ${proof.version}).${note ? `\n\n${note}` : ''}`
      : `Changes requested on the proof \u201c${proof.name}\u201d (version ${proof.version}):\n\n${lines.join('\n')}${note ? `\n\n${note}` : ''}`;
    if (text.length > 4900) text = `${text.slice(0, 4850)}\n\u2026 (see all notes on the proof)`;
    try {
      const ref = await addDoc(collection(db, 'projects', projectId, 'feedback'), {
        text, author: 'client', authorName: myName, authorEmail: email, source: 'portal', round: 0,
        assetId: proof.assetId || '', status: 'open', internal: false, createdAt: serverTimestamp()
      });
      await updateDoc(doc(db, 'projects', projectId, 'proofs', proofId), { status: kind, decidedBy: email, decidedAt: serverTimestamp() });
      Object.assign(proof, { status: kind, decidedBy: email, decidedAt: null });
      sendAlert(user, projectId, ref.id);
      renderHead();
      showMessage(message, kind === 'approved' ? 'Thank you! MH Design Co. has been told this proof is approved.' : 'Thanks, your changes were sent to MH Design Co.', 'success');
    } catch (err) {
      console.error(err); go.disabled = false;
      showMessage(message, 'That didn\u2019t send. Please try again, or reply to your last email from MH Design Co.', 'error');
    }
  } },
    el('h2', { style: 'font-size:18px', text: kind === 'approved' ? `Approve version ${proof.version}?` : 'Send your changes to MH Design Co.?' }),
    kind === 'approved'
      ? el('p', { class: 'muted', style: 'margin:0', text: mine.length ? `You still have ${mine.length} open note${mine.length === 1 ? '' : 's'}. Approving tells MH Design Co. the design is ready to finalize as it is.` : 'This tells MH Design Co. the design is ready to finalize.' })
      : el('div', { class: 'stack', style: 'gap:4px' },
        mine.length ? mine.map(({ n, num }) => el('div', { class: 'small' }, el('strong', { text: `#${num} ` }), n.text)) : el('p', { class: 'muted small', style: 'margin:0', text: 'You haven\u2019t pinned any notes. You can describe your changes below.' })),
    extra,
    el('div', { class: 'actions' }, go, el('button', { class: 'btn btn-outline btn-small', type: 'button', text: 'Cancel', onclick: renderHead }))));
  extra.focus();
}

// ---------- Image, zoom and drawing ----------
function fitZoom() {
  const w = img.naturalWidth || proof.width;
  fit = Math.min(1, (stage.clientWidth - 24) / w);
  setZoom(fit);
}
function setZoom(z) {
  zoom = Math.max(0.1, Math.min(4, z));
  canvas.style.width = `${Math.round((img.naturalWidth || proof.width) * zoom)}px`;
  document.getElementById('zoom-label').textContent = `${Math.round(zoom * 100)}%`;
}
function point(e) {
  const r = canvas.getBoundingClientRect();
  return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
}
const round = (v) => Math.round(v * 10000) / 10000;

function setTool(t) {
  tool = t;
  document.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === t)));
  canvas.classList.toggle('is-box', t === 'box');
  document.getElementById('hint').textContent = t === 'box'
    ? 'Drag across the image to mark an area, then type your note.'
    : 'Click a spot on the image to pin a note there.' + (studio ? '' : ' Your notes save as you go; send them when you\u2019re done.');
}

function setUp() {
  document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  setTool('pin');
  document.getElementById('zoom-in').addEventListener('click', () => setZoom(zoom * 1.25));
  document.getElementById('zoom-out').addEventListener('click', () => setZoom(zoom / 1.25));
  document.getElementById('zoom-fit').addEventListener('click', fitZoom);
  document.getElementById('show-resolved').addEventListener('input', render);
  document.getElementById('p-version').addEventListener('input', (e) => { window.location.href = `proof.html?project=${projectId}&proof=${e.target.value}`; });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pending) { pending = null; render(); } });

  canvas.addEventListener('click', (e) => {
    if (tool !== 'pin' || e.target.closest('.mark')) return;
    const p = point(e);
    pending = { kind: 'pin', x: round(p.x), y: round(p.y) };
    selected = ''; render(); focusComposer();
  });
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (tool !== 'box' || e.target.closest('.mark')) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    drag = { start: point(e), box: el('div', { class: 'mark-box is-pending is-drawing' }) };
    marks.append(drag.box);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = point(e); const s = drag.start;
    Object.assign(drag.box.style, { left: `${Math.min(s.x, p.x) * 100}%`, top: `${Math.min(s.y, p.y) * 100}%`, width: `${Math.abs(p.x - s.x) * 100}%`, height: `${Math.abs(p.y - s.y) * 100}%` });
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const p = point(e); const s = drag.start; drag.box.remove(); drag = null;
    const w = Math.abs(p.x - s.x); const h = Math.abs(p.y - s.y);
    if (w < 0.01 || h < 0.01) { showMessage(message, 'Drag across the image to mark an area.', 'info'); return; }
    pending = { kind: 'box', x: round(Math.min(s.x, p.x)), y: round(Math.min(s.y, p.y)), w: round(w), h: round(h) };
    selected = ''; showMessage(message, ''); render(); focusComposer();
  });
}
function focusComposer() {
  const t = document.querySelector('#composer textarea');
  if (t) { t.focus({ preventScroll: true }); if (window.innerWidth < 900) t.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
}

// ---------- Notes ----------
function numbered() {
  return notes.filter((n) => n.kind !== 'reply').sort((a, b) => stamp(a) - stamp(b)).map((n, i) => ({ n, num: i + 1 }));
}
const canEdit = (n) => (studio ? n.author === 'studio' : n.author === 'client' && n.authorEmail === email && n.status === 'open');
const canDelete = (n) => studio || (n.author === 'client' && n.authorEmail === email && n.status === 'open');
const authorLabel = (n) => (n.author === 'studio' ? (studio ? 'You (MH Design Co.)' : 'MH Design Co.') : n.authorEmail === email ? 'You' : (n.authorName || n.authorEmail || 'Client'));

function select(id, fromImage = false) {
  selected = selected === id ? '' : id; pending = null; render();
  if (!selected) return;
  const target = fromImage ? document.querySelector(`[data-note="${id}"]`) : document.querySelector(`[data-mark="${id}"]`);
  if (target) target.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
}

async function addNote(data, text) {
  const body = { ...data, text: text.slice(0, 2000), author: studio ? 'studio' : 'client', authorName: myName, authorEmail: studio ? '' : email, status: 'open', createdAt: serverTimestamp() };
  const ref = await addDoc(collection(db, 'projects', projectId, 'proofs', proofId, 'notes'), body);
  notes.push({ id: ref.id, ...body, createdAt: null });
  return ref.id;
}
async function changeNote(n, changes) {
  const body = { ...changes, updatedAt: serverTimestamp() };
  await updateDoc(doc(db, 'projects', projectId, 'proofs', proofId, 'notes', n.id), body);
  Object.assign(n, changes);
}
async function removeNote(n) {
  const replies = notes.filter((r) => r.parentId === n.id);
  for (const r of studio ? replies : []) await deleteDoc(doc(db, 'projects', projectId, 'proofs', proofId, 'notes', r.id));
  await deleteDoc(doc(db, 'projects', projectId, 'proofs', proofId, 'notes', n.id));
  notes = notes.filter((x) => x.id !== n.id && !(studio && x.parentId === n.id));
}
const guard = (fn) => async (...args) => {
  try { await fn(...args); } catch (err) { console.error(err); showMessage(message, 'That didn\u2019t save. Please try again.', 'error'); }
};

function render() {
  const showResolved = document.getElementById('show-resolved').checked;
  const list = numbered();
  const visible = list.filter(({ n }) => showResolved || n.status !== 'resolved');
  const openCount = list.filter(({ n }) => n.status === 'open').length;
  document.getElementById('notes-heading').textContent = list.length ? `Notes (${openCount} open)` : 'Notes';

  // Markers on the image.
  marks.replaceChildren();
  for (const { n, num } of visible) {
    const cls = `mark from-${n.author}${n.status === 'resolved' ? ' is-resolved' : ''}${selected === n.id ? ' is-selected' : ''}`;
    const badge = el('button', { type: 'button', class: 'mark-badge', 'aria-label': `Note ${num}: ${n.text}`, title: n.text, onclick: (e) => { e.stopPropagation(); select(n.id, true); }, text: String(num) });
    if (n.kind === 'box') {
      marks.append(el('div', { class: `${cls} mark-box`, 'data-mark': n.id, style: `left:${n.x * 100}%;top:${n.y * 100}%;width:${n.w * 100}%;height:${n.h * 100}%` }, badge));
    } else {
      badge.classList.add('mark', 'mark-pin', ...cls.split(' ').slice(1)); badge.dataset.mark = n.id;
      badge.style.left = `${n.x * 100}%`; badge.style.top = `${n.y * 100}%`;
      marks.append(badge);
    }
  }
  if (pending) {
    marks.append(pending.kind === 'box'
      ? el('div', { class: 'mark mark-box is-pending', style: `left:${pending.x * 100}%;top:${pending.y * 100}%;width:${pending.w * 100}%;height:${pending.h * 100}%` }, el('span', { class: 'mark-badge', text: String(list.length + 1) }))
      : el('span', { class: 'mark mark-pin is-pending', style: `left:${pending.x * 100}%;top:${pending.y * 100}%`, text: String(list.length + 1) }));
  }

  // New-note box.
  const composer = document.getElementById('composer');
  if (pending) {
    const text = el('textarea', { rows: '3', maxlength: '2000', placeholder: pending.kind === 'box' ? 'What should change in this area?' : 'What should change here?', 'aria-label': `Note ${list.length + 1}` });
    const save = el('button', { class: 'btn btn-primary btn-small', type: 'submit', text: 'Add note' });
    composer.replaceChildren(el('form', { class: 'note-card is-new', onsubmit: guard(async (e) => {
      e.preventDefault();
      const value = text.value.trim(); if (!value) return;
      save.disabled = true;
      const id = await addNote(pending, value);
      pending = null; selected = id; render();
    }) },
      el('div', { class: 'note-head' }, el('span', { class: 'note-num from-' + (studio ? 'studio' : 'client'), text: String(list.length + 1) }), el('strong', { text: pending.kind === 'box' ? 'New note on an area' : 'New note' })),
      text,
      el('div', { class: 'actions' }, save, el('button', { class: 'btn btn-outline btn-small', type: 'button', text: 'Cancel', onclick: () => { pending = null; render(); } }))));
  } else composer.replaceChildren();

  // The list of notes.
  const box = document.getElementById('notes');
  box.replaceChildren();
  if (!visible.length && !pending) {
    box.append(el('p', { class: 'muted small', style: 'margin:0', text: list.length ? 'All notes are resolved.' : (studio ? 'No notes yet. Notes your client adds will appear here.' : 'No notes yet. Click anywhere on the image to pin one.') }));
  }
  for (const { n, num } of visible) {
    const replies = notes.filter((r) => r.parentId === n.id).sort((a, b) => stamp(a) - stamp(b));
    const card = el('article', { class: `note-card${selected === n.id ? ' is-selected' : ''}${n.status === 'resolved' ? ' is-resolved' : ''}`, 'data-note': n.id,
      onclick: (e) => { if (!e.target.closest('button, a, textarea, input, form')) select(n.id); } },
      el('div', { class: 'note-head' },
        el('span', { class: `note-num from-${n.author}`, text: String(num) }),
        el('strong', { text: authorLabel(n) }),
        el('span', { class: 'muted small', text: n.createdAt ? when(n.createdAt) : 'just now' }),
        n.kind === 'box' ? el('span', { class: 'chip', text: 'Area' }) : null,
        n.status === 'resolved' ? el('span', { class: 'chip done', text: 'Resolved' }) : null));
    if (editingId === n.id) {
      const t = el('textarea', { rows: '3', maxlength: '2000', 'aria-label': 'Edit note' }); t.value = n.text;
      card.append(el('form', { class: 'stack', style: 'gap:8px', onsubmit: guard(async (e) => {
        e.preventDefault(); const v = t.value.trim(); if (!v) return;
        await changeNote(n, { text: v }); editingId = ''; render();
      }) }, t, el('div', { class: 'actions' }, el('button', { class: 'btn btn-dark btn-small', type: 'submit', text: 'Save' }),
        el('button', { class: 'btn btn-outline btn-small', type: 'button', text: 'Cancel', onclick: () => { editingId = ''; render(); } }))));
    } else card.append(el('p', { class: 'note-text', text: n.text }));
    for (const r of replies) {
      card.append(el('div', { class: 'note-reply' },
        el('div', { class: 'note-head' }, el('strong', { class: 'small', text: authorLabel(r) }), el('span', { class: 'muted small', text: r.createdAt ? when(r.createdAt) : 'just now' }),
          canDelete(r) ? el('button', { type: 'button', class: 'btn-link small', text: 'Delete', onclick: guard(async () => { if (window.confirm('Delete this reply?')) { await removeNote(r); render(); } }) }) : null),
        el('p', { class: 'note-text', text: r.text })));
    }
    if (replyingTo === n.id) {
      const t = el('textarea', { rows: '2', maxlength: '2000', placeholder: 'Write a reply\u2026', 'aria-label': 'Reply' });
      card.append(el('form', { class: 'stack', style: 'gap:8px;margin-top:8px', onsubmit: guard(async (e) => {
        e.preventDefault(); const v = t.value.trim(); if (!v) return;
        await addNote({ kind: 'reply', parentId: n.id }, v); replyingTo = ''; render();
      }) }, t, el('div', { class: 'actions' }, el('button', { class: 'btn btn-dark btn-small', type: 'submit', text: 'Reply' }),
        el('button', { class: 'btn btn-outline btn-small', type: 'button', text: 'Cancel', onclick: () => { replyingTo = ''; render(); } }))));
      setTimeout(() => t.focus({ preventScroll: true }), 0);
    } else {
      card.append(el('div', { class: 'note-actions' },
        el('button', { type: 'button', class: 'btn-link small', text: 'Reply', onclick: () => { replyingTo = n.id; editingId = ''; render(); } }),
        canEdit(n) ? el('button', { type: 'button', class: 'btn-link small', text: 'Edit', onclick: () => { editingId = n.id; replyingTo = ''; render(); } }) : null,
        studio ? el('button', { type: 'button', class: 'btn-link small', text: n.status === 'resolved' ? 'Reopen' : 'Mark resolved', onclick: guard(async () => { await changeNote(n, { status: n.status === 'resolved' ? 'open' : 'resolved' }); render(); }) }) : null,
        canDelete(n) ? el('button', { type: 'button', class: 'btn-link small', text: 'Delete', onclick: guard(async () => { if (window.confirm(`Delete note ${num}?`)) { await removeNote(n); if (selected === n.id) selected = ''; render(); } }) }) : null));
    }
    box.append(card);
  }
}

// ---------- Start (last, so everything above is ready) ----------
user = await currentUser();
if (!user) window.location.replace(pageUrl('index.html'));
else await start();
