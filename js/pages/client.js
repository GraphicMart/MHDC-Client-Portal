import { db } from '../firebase-init.js';
import { sendAlert, sendRequestAlert } from '../alert.js';
import { collection, getDocs, addDoc, query, where, serverTimestamp } from '../vendor/firebase.js';
import { renderHub } from '../hub-view.js';
import { STATUS_CLIENT, STATUS_CLASS, latestOfEach } from '../proofs.js';
import { passwordCard, shouldOfferPassword } from '../account.js';
import { STAGES, STAGE_LONG, FEEDBACK_SOURCES, statusClass, el, currentUser, pageUrl, signOutAndLeave, formatDate, showMessage } from '../common.js';

const message = document.getElementById('message');
let clientRecord = null;
let myRequests = [];
// Declared up here: the page renders while the module is still loading.
const REQUEST_STATUS = { new: ['Waiting for approval', 'chip'], accepted: ['Approved', 'chip done'], declined: ['Not going ahead', 'chip'] };
let requestProjects = []; let requestUser = null;
document.getElementById('signout').addEventListener('click', signOutAndLeave);

const user = await currentUser();
if (!user) {
  window.location.replace(pageUrl('index.html'));
} else {
  await load(user);
}

async function load(user) {
  const email = (user.email || '').toLowerCase();
  try {
    const clientSnap = await getDocs(query(collection(db, 'clients'), where('contactEmail', '==', email)));
    const client = clientSnap.docs[0] ? clientSnap.docs[0].data() : null;
    clientRecord = client ? { id: clientSnap.docs[0].id, ...client } : null;
    const projectSnap = await getDocs(query(collection(db, 'projects'),
      where('clientEmail', '==', email), where('visibleToClient', '==', true)));
    const projects = projectSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'brand' ? -1 : 1));
    // Each job's assets, except any the studio has hidden.
    await Promise.all(projects.filter((p) => p.kind !== 'brand').map(async (p) => {
      const snap = await getDocs(query(collection(db, 'projects', p.id, 'assets'), where('hidden', '==', false)));
      p.assets = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order || 0) - (b.order || 0));
    }));
    await Promise.all(projects.map(loadFeedback));
    await loadRequests(email);
    await Promise.all(projects.map(async (p) => {
      try {
        const snap = await getDocs(query(collection(db, 'projects', p.id, 'proofs'), where('hidden', '==', false)));
        p.proofs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      } catch (err) { console.error(err); p.proofs = []; }
    }));

    document.getElementById('loading').hidden = true;
    document.getElementById('intro').hidden = false;
    if (client) {
      document.getElementById('business').textContent = client.name;
    }
    render(projects, user);
    setUpPassword(user);
    if (clientRecord && clientRecord.hubVisible) await showHub(clientRecord);
  } catch (err) {
    console.error(err);
    document.getElementById('loading').hidden = true;
    showMessage(message, 'We couldn\u2019t load your projects right now. Please try again in a moment.', 'error');
  }
}

function tracker(stage) {
  return el('div', { class: 'tracker' },
    el('ol', { 'aria-label': `Stage ${stage} of 9` },
      STAGES.map((name, i) => {
        const n = i + 1;
        const state = n < stage ? 'done' : n === stage ? 'now' : '';
        return el('li', { class: state, 'aria-current': n === stage ? 'step' : null },
          el('span', { class: 'dot', text: String(n) }), name);
      })));
}

function render(projects, user) {
  const box = document.getElementById('projects');
  box.replaceChildren();
  if (!projects.length) {
    box.append(el('div', { class: 'card' },
      el('h2', { text: 'No projects to show yet' }),
      el('p', { class: 'muted', text: 'Once your project is set up, you\u2019ll see its progress here. If you were expecting to see something, reply to your last email from MH Design Co.' }),
      el('p', { class: 'muted', style: 'font-size:12px;margin-bottom:0', text: `Signed in as ${user.email}` })));
    if (clientRecord) box.append(requestsCard(projects, user));
    return;
  }
  for (const p of projects) {
    if (p.kind === 'brand') {
      const stage = p.stage || 1;
      box.append(el('section', { class: 'card', style: 'display:flex;flex-direction:column;gap:18px;padding:24px' },
        el('div', { style: 'display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px' },
          el('div', {}, el('div', { class: 'eyebrow', text: p.category || 'Brand project' }), el('h2', { text: p.title })),
          el('div', { class: 'muted', text: p.due ? `Estimated completion: ${formatDate(p.due)}` : '' })),
        el('div', { style: 'font-weight:500', text: `Stage ${stage} of 9: ${STAGE_LONG[stage - 1]}` }),
        tracker(stage)));
    } else {
      const assets = p.assets || [];
      // Tasks (with their steps), grouped under sections. Progress counts tasks done.
      const tasks = p.groups || [];
      const loose = assets.filter((a) => !tasks.some((t) => t.id === a.groupId));
      const units = assets.length;
      const doneCount = assets.filter((a) => a.status === 'Done').length;
      const pct = units ? Math.round((doneCount / units) * 100) : 0;
      const card = el('section', { class: 'card', style: 'display:flex;flex-direction:column;gap:14px;padding:24px' },
        el('div', { style: 'display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:8px' },
          el('h2', { text: p.title }),
          el('div', { class: 'muted', text: [units ? `${doneCount} of ${units} tasks done` : '', p.due ? `Due ${formatDate(p.due)}` : ''].filter(Boolean).join(' \u00b7 ') })),
        units ? el('div', { class: 'bar', role: 'img', 'aria-label': `${pct}% done` }, el('span', { style: `width:${pct}%` })) : null);
      const sections = [{ id: '', name: '' }, ...tasks];
      for (const g of sections) {
        const list = g.id ? assets.filter((a) => a.groupId === g.id) : loose;
        if (!list.length) continue;
        card.append(el('div', { class: 'client-group' },
          g.id ? el('div', { class: 'group-head client-task-head' }, el('h4', { text: g.name }),
            el('span', { class: 'muted small', text: `${list.filter((a) => a.status === 'Done').length} of ${list.length} done` })) : null,
          list.map((a) => clientTask(p, a))));
      }
      if (!assets.length) card.append(el('p', { class: 'muted', style: 'margin:0', text: 'Details for this project will appear here soon.' }));
      box.append(card);
    }
    box.lastChild.append(...[
      clientRecord && p.kind !== 'brand' ? el('button', { type: 'button', class: 'btn-link small request-link', text: 'Request a new job for this project', onclick: () => openRequest(p.id) }) : null,
      proofsSection(p), feedbackSection(p, user)].filter(Boolean));
  }
  if (clientRecord) box.append(requestsCard(projects, user));
}

// A task for the client: name, where it's at (current step), due date, status, and its steps as a row of ticks.
function clientTask(p, a) {
  const steps = a.steps || [];
  const doneN = steps.filter((x) => x.done).length;
  const current = steps.find((x) => !x.done);
  const where = !steps.length ? '' : current ? `Now: ${current.name} \u00b7 step ${doneN + 1} of ${steps.length}` : 'All steps done';
  return el('div', { class: 'client-task' + (a.status === 'Done' ? ' is-done' : '') },
    el('div', { class: 'client-asset' },
      el('span', {}, el('span', { style: 'font-weight:500', text: a.name }), el('span', { class: 'muted', text: `  ${a.type}` }), assetProofLink(p, a),
        steps.length && !current ? el('span', { class: 'muted small client-where', text: where }) : null),
      el('span', { style: 'display:flex;gap:14px;align-items:center' },
        a.due ? el('span', { class: 'muted', text: formatDate(a.due) }) : null,
        el('span', { class: statusClass(a.status || 'To do'), text: a.status || 'To do' }))),
    steps.length ? el('ol', { class: 'client-steps', 'aria-label': `Steps for ${a.name}` }, steps.map((x) =>
      el('li', { class: x.done ? 'is-done' : x === current ? 'is-current' : '' }, el('span', { class: 'step-dot', 'aria-hidden': 'true' }),
        el('span', { text: x.name }), el('span', { class: 'sr-only', text: x.done ? ' (done)' : x === current ? ' (current)' : '' })))) : null);
}

// ---------- Requests ----------
// Clients can ask for new work: it lands on the studio dashboard to accept or decline.
async function loadRequests(email) {
  try {
    const snap = await getDocs(query(collection(db, 'requests'), where('clientEmail', '==', email)));
    myRequests = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => stamp(b) - stamp(a));
  } catch (err) { console.warn(err); myRequests = []; }
}
function openRequest(projectId) {
  const card = document.getElementById('requests');
  if (!card) return;
  drawRequests(true, projectId);
  card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function requestsCard(projects, user) {
  requestProjects = projects.filter((p) => p.kind !== 'brand'); requestUser = user;
  const card = el('section', { class: 'card client-requests', id: 'requests' });
  setTimeout(() => drawRequests(false), 0);
  return card;
}
// The request form: a new project, or a new job inside a current project. Tasks are added by the studio.
function drawRequests(formOpen, projectId = '') {
  const card = document.getElementById('requests');
  if (!card) return;
  const canJob = requestProjects.length > 0;
  let kind = projectId && canJob ? 'job' : 'project';
  const radio = (value, label) => el('label', { class: 'check-line' },
    el('input', { type: 'radio', name: 'req-kind', value, checked: kind === value, onchange: () => { kind = value; sync(); } }), el('span', { text: label }));
  const forProject = el('select', {}, requestProjects.map((p) => el('option', { value: p.id, selected: p.id === projectId, text: p.title })));
  const title = el('input', { maxlength: '200', required: true, autocomplete: 'off' });
  const details = el('textarea', { rows: '4', maxlength: '3000' });
  const needed = el('input', { type: 'date', min: new Date().toISOString().slice(0, 10) });
  const titleLabel = el('span', { class: 'small' }); const detailsLabel = el('span', { class: 'small' });
  const projectField = el('label', { class: 'stack', style: 'gap:4px' }, el('span', { class: 'small', text: 'Which project?' }), forProject);
  const sync = () => {
    projectField.hidden = kind !== 'job';
    titleLabel.textContent = kind === 'job' ? 'Name the job' : 'Name the project';
    title.placeholder = kind === 'job' ? 'e.g. Social media campaign for all the shows' : 'e.g. New logo for our second location';
    detailsLabel.textContent = kind === 'job' ? 'What does it involve? (optional)' : 'Tell us about it (optional)';
    details.placeholder = kind === 'job' ? 'What you need, where it\u2019s going, sizes, links to examples\u2026' : 'What it\u2019s for, what you have in mind, budget or timing if you know it\u2026';
  };
  const send = el('button', { type: 'submit', class: 'btn btn-primary btn-small', text: 'Send request' });
  const form = el('form', { class: 'stack request-form', style: 'gap:12px', onsubmit: async (e) => {
    e.preventDefault();
    const t = title.value.trim();
    if (!t) { showMessage(message, kind === 'job' ? 'Give the job a name first.' : 'Give the project a name first.', 'error'); title.focus(); return; }
    send.disabled = true;
    try {
      const ref = await addDoc(collection(db, 'requests'), {
        clientId: clientRecord.id, clientEmail: (requestUser.email || '').toLowerCase(), authorName: clientRecord.contactName || '',
        projectId: kind === 'job' ? forProject.value : '', title: t, details: details.value.trim(), neededBy: needed.value || '',
        status: 'new', reply: '', createdAt: serverTimestamp()
      });
      sendRequestAlert(requestUser, ref.id);
      await loadRequests((requestUser.email || '').toLowerCase());
      drawRequests(false);
      showMessage(message, 'Thanks, your request was sent. MH Design Co. will review it and you\u2019ll see here once it\u2019s approved.', 'success');
    } catch (err) {
      console.error(err); send.disabled = false;
      showMessage(message, 'Your request didn\u2019t send. Please try again, or reply to your last email from MH Design Co.', 'error');
    }
  } },
    canJob ? el('div', { class: 'stack', style: 'gap:6px' }, el('span', { class: 'small', text: 'What would you like?' }),
      radio('job', 'A new job in a project we\u2019re working on'), radio('project', 'A new project')) : null,
    projectField,
    el('label', { class: 'stack', style: 'gap:4px' }, titleLabel, title),
    el('label', { class: 'stack', style: 'gap:4px' }, detailsLabel, details),
    el('label', { class: 'stack', style: 'gap:4px;max-width:220px' }, el('span', { class: 'small', text: 'Needed by (optional)' }), needed),
    el('div', { class: 'actions' }, send, el('button', { type: 'button', class: 'btn-link small', text: 'Cancel', onclick: () => drawRequests(false) })));
  sync();
  const projectName = (id) => (requestProjects.find((p) => p.id === id) || {}).title;
  card.replaceChildren(...[
    el('div', { class: 'row-between' }, el('h2', { text: 'Requests' }),
      formOpen ? null : el('button', { type: 'button', class: 'btn btn-primary btn-small', text: 'Request work', onclick: () => drawRequests(true) })),
    el('p', { class: 'muted', style: 'margin:0', text: 'Need something new? Request a new project, or a new job in a project we\u2019re already working on. MH Design Co. reviews each request before it\u2019s scheduled.' }),
    formOpen ? form : null,
    myRequests.length ? el('div', { class: 'stack', style: 'gap:0' }, myRequests.slice(0, 10).map((r) => {
      const [label, cls] = REQUEST_STATUS[r.status] || REQUEST_STATUS.new;
      return el('div', { class: 'client-asset request-item' },
        el('span', {}, el('span', { style: 'font-weight:500', text: r.title }),
          el('span', { class: 'muted small', text: `  ${r.projectId ? `New job${projectName(r.projectId) ? ` for ${projectName(r.projectId)}` : ''}` : 'New project'}${r.neededBy ? ` \u00b7 needed by ${formatDate(r.neededBy)}` : ''}` }),
          r.reply ? el('span', { class: 'muted small request-reply', text: `MH Design Co.: ${r.reply}` }) : null),
        el('span', { class: cls, text: label }));
    })) : null].filter(Boolean)); // replaceChildren would print "null"
  if (formOpen) setTimeout(() => title.focus(), 0);
}

// ---------- Proofs ----------
function proofHref(p, proof) { return `proof.html?project=${p.id}&proof=${proof.id}`; }
function thumb(p, proof, size = '') {
  return el('a', { class: `proof-thumb ${size}`.trim(), href: proofHref(p, proof), title: `Open ${proof.name}` },
    proof.thumb ? el('img', { src: proof.thumb, alt: '' }) : el('span', { class: 'proof-thumb-empty', text: 'Proof' }));
}
// On an asset row: a link to its latest proof, if there is one.
function assetProofLink(p, a) {
  const proof = latestOfEach(p.proofs || []).find((x) => x.assetId === a.id);
  if (!proof) return null;
  return el('a', { class: 'asset-proof-link small', href: proofHref(p, proof), text: proof.status === 'review' ? 'Proof ready to review' : 'View proof' });
}

function proofsSection(p) {
  const latest = latestOfEach(p.proofs || []);
  if (!latest.length) return null;
  return el('div', { class: 'client-proofs' },
    el('h3', { class: 'fb-heading', text: 'Proofs' }),
    latest.map((proof) => {
      const a = (p.assets || []).find((x) => x.id === proof.assetId);
      const href = `proof.html?project=${p.id}&proof=${proof.id}`;
      return el('div', { class: 'client-asset client-proof' },
        el('span', { class: 'client-proof-main' }, thumb(p, proof),
          el('span', {}, el('span', { style: 'font-weight:500;display:block', text: proof.name }),
            el('span', { class: 'muted small', text: `${a ? `For ${a.name} · ` : ''}Version ${proof.version}` }))),
        el('span', { style: 'display:flex;gap:12px;align-items:center' },
          el('span', { class: STATUS_CLASS[proof.status] || 'chip', text: STATUS_CLIENT[proof.status] || proof.status }),
          el('a', { class: proof.status === 'review' ? 'btn btn-primary btn-small' : 'btn btn-outline btn-small', href, text: proof.status === 'review' ? 'Review' : 'View' })));
    }));
}

// ---------- Feedback ----------
async function loadFeedback(p) {
  const snap = await getDocs(query(collection(db, 'projects', p.id, 'feedback'), where('internal', '==', false)));
  p.feedback = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => stamp(a) - stamp(b));
}
function stamp(f) { return f.createdAt && f.createdAt.toDate ? f.createdAt.toDate().getTime() : Date.now(); }

function feedbackSection(p, user) {
  const wrap = el('div', { class: 'client-feedback' });
  const draw = () => {
    const list = p.feedback || [];
    const asset = el('select', { 'aria-label': 'What is this about?' }, el('option', { value: '', text: 'The whole project' }),
      ...((p.assets || []).map((a) => el('option', { value: a.id, text: a.name }))));
    const text = el('textarea', { rows: '3', placeholder: 'Share your thoughts, questions or changes\u2026', 'aria-label': `Feedback on ${p.title}`, maxlength: '5000' });
    const button = el('button', { type: 'submit', class: 'btn btn-primary btn-small', text: 'Send feedback' });
    wrap.replaceChildren(
      el('h3', { class: 'fb-heading', text: 'Feedback' }),
      list.length ? el('div', { class: 'stack', style: 'gap:10px' }, list.map((f) => {
        const a = (p.assets || []).find((x) => x.id === f.assetId);
        const mine = f.author === 'client';
        return el('div', { class: 'fb-entry ' + (mine ? 'from-client' : 'from-studio') },
          el('div', { class: 'fb-meta' },
            el('strong', { text: mine ? (f.authorName || 'You') : 'MH Design Co.' }),
            a ? el('span', { class: 'chip', text: a.name }) : null,
            f.source !== 'portal' ? el('span', { class: 'chip type', text: `By ${(FEEDBACK_SOURCES[f.source] || '').toLowerCase()}` }) : null,
            el('span', { class: 'muted small', text: new Date(stamp(f)).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) }),
            mine ? el('span', { class: f.status === 'addressed' ? 'chip done' : 'chip', text: f.status === 'addressed' ? 'Addressed' : 'Received' }) : null),
          el('p', { class: 'fb-text', text: f.text }));
      })) : el('p', { class: 'muted small', style: 'margin:0', text: 'Questions or changes? Send them here.' }),
      el('form', { class: 'fb-reply', onsubmit: async (e) => {
        e.preventDefault();
        const value = text.value.trim();
        if (!value) return;
        button.disabled = true;
        try {
          const ref = await addDoc(collection(db, 'projects', p.id, 'feedback'), {
            text: value, author: 'client', authorName: (clientRecord && clientRecord.contactName) || '',
            authorEmail: (user.email || '').toLowerCase(), source: 'portal', round: 0,
            assetId: asset.value, status: 'open', internal: false, createdAt: serverTimestamp()
          });
          sendAlert(user, p.id, ref.id);
          await loadFeedback(p);
          draw();
          showMessage(message, 'Thanks, your feedback was sent to MH Design Co.', 'success');
        } catch (err) {
          console.error(err);
          button.disabled = false;
          showMessage(message, 'Your feedback didn\u2019t send. Please try again, or reply to your last email from MH Design Co.', 'error');
        }
      } },
        (p.assets || []).length ? el('div', { style: 'max-width:320px' }, el('label', { class: 'small', text: 'About' }), asset) : null,
        text,
        el('div', {}, button)));
  };
  draw();
  return wrap;
}

// ---------- Brand asset hub ----------
async function showHub(c) {
  try {
    const snap = await getDocs(collection(db, 'clients', c.id, 'hub'));
    const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (!items.length && !c.hubFolderUrl) return;
    document.getElementById('projects').append(el('section', { class: 'card stack', style: 'padding:24px;gap:18px' },
      el('div', {}, el('div', { class: 'eyebrow', text: 'Your brand' }), el('h2', { text: 'Brand assets' }),
        el('p', { class: 'muted', style: 'margin:6px 0 0', text: 'Your logo files, colours and fonts, always here when you or your printer, sign maker or web developer need them.' })),
      renderHub(items, c.hubFolderUrl)));
  } catch (err) {
    console.error(err);
  }
}

// ---------- Password (optional) ----------
function setUpPassword(user) {
  if (!(user.providerData || []).some((p) => p.providerId === 'password')) return; // Google sign-in: not needed
  const area = document.getElementById('account-area');
  const link = document.getElementById('password-link');
  link.hidden = false;
  const show = (prompt) => {
    area.replaceChildren(passwordCard(user, { prompt, onDone: () => area.replaceChildren() }));
    area.querySelector('input').focus({ preventScroll: true });
    area.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  link.addEventListener('click', () => (area.firstChild ? area.replaceChildren() : show(false)));
  if (shouldOfferPassword(user)) area.replaceChildren(passwordCard(user, { prompt: true, onDone: () => area.replaceChildren() }));
}
