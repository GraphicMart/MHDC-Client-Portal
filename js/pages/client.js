import { db } from '../firebase-init.js';
import { sendAlert, sendRequestAlert, sendResponseAlert } from '../alert.js';
import { collection, getDocs, addDoc, updateDoc, doc, query, where, serverTimestamp } from '../vendor/firebase.js';
import { renderHub } from '../hub-view.js';
import { modal, field } from '../dialog.js';
import { STATUS_CLIENT, STATUS_CLASS, latestOfEach } from '../proofs.js';
import { passwordCard, shouldOfferPassword } from '../account.js';
import { STAGES, STAGE_LONG, FEEDBACK_SOURCES, statusClass, el, currentUser, pageUrl, signOutAndLeave, formatDate, showMessage } from '../common.js';

const message = document.getElementById('message');
let clientRecord = null;
let myRequests = [];
// Declared up here: the page renders while the module is still loading.
let requestProjects = []; let requestUser = null;
let allProjects = []; const openProjects = new Set();
const APPROVED_FOR = 48 * 3600e3; const DECLINED_FOR = 7 * 864e5;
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

// Page order: request buttons beside the title, then each project. Requests don't get a box of
// their own: a waiting one shows where it will live (a faded job in its project, or a faded
// project), and once approved the new job or project carries an "Approved" tag for 48 hours.
// With more than one project, each folds closed; a single project stays open.
function render(projects, user) {
  allProjects = projects;
  const box = document.getElementById('projects');
  box.replaceChildren();
  requestProjects = projects.filter((p) => p.kind !== 'brand'); requestUser = user;
  if (clientRecord) drawRequestBar();
  const reqs = requestState();
  const waitingProjects = [...reqs.waiting, ...reqs.declined].filter((r) => !r.projectId);
  // Proposals waiting for the client's OK come first: they're the one thing here that needs them.
  for (const r of reqs.proposed) box.append(confirmCard(r));
  if (!projects.length && !waitingProjects.length) {
    if (reqs.proposed.length) return;
    box.append(el('div', { class: 'card' },
      el('h2', { text: 'No projects to show yet' }),
      el('p', { class: 'muted', text: 'Once your project is set up, you\u2019ll see its progress here. If you were expecting to see something, reply to your last email from MH Design Co.' }),
      el('p', { class: 'muted', style: 'font-size:12px;margin-bottom:0', text: `Signed in as ${user.email}` })));
    return;
  }
  const fold = projects.length > 1;
  for (const r of waitingProjects) box.append(requestCard(r));
  for (const p of projects) {
    const flags = projectFlags(p, reqs);
    const tags = el('span', { class: 'client-tags' }, ...[
      flags.approved ? el('span', { class: 'chip done', text: 'Approved' }) : null,
      // Folded projects say what's inside that needs a look.
      fold && flags.newJobs ? el('span', { class: 'chip done', text: flags.newJobs === 1 ? 'New job approved' : `${flags.newJobs} new jobs approved` }) : null,
      fold && flags.toReview ? el('span', { class: 'chip waiting', text: flags.toReview === 1 ? 'Proof to review' : `${flags.toReview} proofs to review` }) : null,
      fold && flags.waiting ? el('span', { class: 'chip', text: 'Request pending' }) : null].filter(Boolean));
    let head; const body = [];
    if (p.kind === 'brand') {
      const stage = p.stage || 1;
      head = el('div', { class: 'client-project-head' },
        el('div', {}, el('div', { class: 'eyebrow', text: p.category || 'Brand project' }), el('h2', {}, el('span', { text: p.title }), tags),
          el('div', { class: 'muted small', text: [`Stage ${stage} of 9: ${STAGE_LONG[stage - 1]}`, p.due ? `Estimated completion: ${formatDate(p.due)}` : ''].filter(Boolean).join(' \u00b7 ') })));
      body.push(tracker(stage));
    } else {
      const tasks = p.assets || [];
      const jobs = p.groups || [];
      const loose = tasks.filter((a) => !jobs.some((g) => g.id === a.groupId));
      const doneCount = tasks.filter((a) => a.status === 'Done').length;
      const pct = tasks.length ? Math.round((doneCount / tasks.length) * 100) : 0;
      head = el('div', { class: 'client-project-head-wrap' },
        el('div', { class: 'client-project-head' },
          el('div', {}, el('h2', {}, el('span', { text: p.title }), tags),
            el('div', { class: 'muted small', text: [tasks.length ? `${doneCount} of ${tasks.length} tasks done` : '', p.due ? `Due ${formatDate(p.due)}` : ''].filter(Boolean).join(' \u00b7 ') }))),
        tasks.length ? el('div', { class: 'bar', role: 'img', 'aria-label': `${pct}% done` }, el('span', { style: `width:${pct}%` })) : null);
      if (loose.length) body.push(el('div', { class: 'client-loose' }, loose.map((a) => clientTask(p, a))));
      for (const g of jobs) {
        const list = tasks.filter((a) => a.groupId === g.id);
        const isNew = reqs.approved.some((r) => madeJob(r, p, g));
        if (!list.length && !isNew) continue;
        const done = list.filter((a) => a.status === 'Done').length;
        const allDone = list.length && done === list.length;
        // Finished jobs start folded so current work stands out.
        body.push(el('details', { class: 'client-job' + (allDone ? ' is-done' : ''), open: !allDone },
          el('summary', {}, el('span', { class: 'client-job-name' }, el('span', { text: g.name }), isNew ? el('span', { class: 'chip done', text: 'Approved' }) : null),
            el('span', { class: 'muted small', text: [!list.length ? '' : allDone ? 'All done' : `${done} of ${list.length} done`, g.due && !allDone ? `due ${formatDate(g.due)}` : ''].filter(Boolean).join(' \u00b7 ') })),
          el('div', { class: 'client-job-body' }, list.length ? list.map((a) => clientTask(p, a))
            : el('p', { class: 'muted small', style: 'margin:4px 0 8px', text: 'MH Design Co. is planning the tasks for this job.' }))));
      }
      // Requested jobs, shown faded where they'll go.
      for (const r of [...reqs.waiting, ...reqs.declined].filter((x) => x.projectId === p.id)) body.push(requestJobRow(r));
      if (!tasks.length && !body.length) body.push(el('p', { class: 'muted', style: 'margin:0', text: 'Details for this project will appear here soon.' }));
      if (clientRecord) body.push(el('button', { type: 'button', class: 'btn-link small request-link', text: 'Request a new job for this project', onclick: () => openRequestDialog('job', p.id) }));
    }
    body.push(...[proofsSection(p), feedbackSection(p, user)].filter(Boolean));
    if (fold) {
      const d = el('details', { class: 'card client-project client-project-fold', open: openProjects.has(p.id) },
        el('summary', {}, head), el('div', { class: 'client-project-body' }, body));
      d.addEventListener('toggle', () => (d.open ? openProjects.add(p.id) : openProjects.delete(p.id)));
      box.append(d);
    } else {
      box.append(el('section', { class: 'card client-project' }, head, ...body));
    }
  }
}

// Requests sorted by where they stand: waiting, approved in the last 48 hours, declined in the last week.
function requestState() {
  const at = (r) => (r.updatedAt && r.updatedAt.toDate ? r.updatedAt.toDate().getTime() : stamp(r));
  return {
    waiting: myRequests.filter((r) => ['new', 'changes', 'agreed'].includes(r.status)),
    proposed: myRequests.filter((r) => r.status === 'proposed'),
    approved: myRequests.filter((r) => r.status === 'accepted' && Date.now() - at(r) < APPROVED_FOR),
    declined: myRequests.filter((r) => r.status === 'declined' && Date.now() - at(r) < DECLINED_FOR)
  };
}
// What an approval created: newer approvals record the job or project id; older ones are
// matched by the requested name.
function madeProject(r, p) { return r.resultProjectId ? r.resultProjectId === p.id && !r.resultJobId : !r.projectId && sameName(r.title, p.title); }
function madeJob(r, p, g) { return r.resultJobId ? r.resultProjectId === p.id && r.resultJobId === g.id : !r.resultProjectId && sameName(r.title, g.name); }
function sameName(a, b) { return String(a || '').trim().slice(0, 120).toLowerCase() === String(b || '').trim().slice(0, 120).toLowerCase(); }
function projectFlags(p, reqs) {
  const jobs = p.groups || [];
  return {
    approved: reqs.approved.some((r) => madeProject(r, p)),
    newJobs: jobs.filter((g) => reqs.approved.some((r) => madeJob(r, p, g))).length,
    toReview: latestOfEach(p.proofs || []).filter((x) => x.status === 'review').length,
    waiting: reqs.waiting.some((r) => r.projectId === p.id)
  };
}
function requestLabel(r) {
  return { declined: 'Not going ahead', changes: 'Change requested', agreed: 'Agreed \u00b7 being set up' }[r.status] || 'Waiting for approval';
}
// What a request's dates are: the agreed or proposed ones once there are some, else what they asked.
function requestDates(r) {
  if (r.proposedDue && r.status !== 'new') return [`due ${formatDate(r.proposedDue)}`, r.proposedStart ? `starting ${formatDate(r.proposedStart)}` : ''].filter(Boolean).join(' \u00b7 ');
  return r.neededBy ? `needed by ${formatDate(r.neededBy)}` : '';
}
// A proposal from the studio: accept it, or ask for a change (with a note).
function confirmCard(r) {
  const project = r.projectId ? requestProjects.find((p) => p.id === r.projectId) : null;
  const card = el('section', { class: 'card client-confirm' });
  const draw = (asking = false) => {
    const note = el('textarea', { rows: '3', maxlength: '1000', placeholder: 'e.g. Could it be due a week earlier? The show moved.', 'aria-label': 'What would you like changed?' });
    const answer = async (status, btn) => {
      const clientNote = status === 'changes' ? note.value.trim() : '';
      if (status === 'changes' && !clientNote) { note.focus(); showMessage(message, 'Tell MH Design Co. what you\u2019d like changed.', 'error'); return; }
      btn.disabled = true;
      try {
        await updateDoc(doc(db, 'requests', r.id), { status, clientNote, respondedAt: serverTimestamp() });
        Object.assign(r, { status, clientNote, respondedAt: { toDate: () => new Date() } });
        sendResponseAlert(requestUser, r.id);
        if (r.projectId) openProjects.add(r.projectId);
        render(allProjects, requestUser);
        showMessage(message, status === 'agreed' ? 'Thanks, it\u2019s confirmed. MH Design Co. will set it up and plan the tasks.' : 'Thanks, your note was sent. MH Design Co. will get back to you with new dates.', 'success');
      } catch (err) {
        console.error(err); btn.disabled = false;
        showMessage(message, 'That didn\u2019t go through. Please try again, or reply to your last email from MH Design Co.', 'error');
      }
    };
    const accept = el('button', { type: 'button', class: 'btn btn-primary btn-small', text: 'Accept', onclick: (e) => answer('agreed', e.target) });
    const send = el('button', { type: 'button', class: 'btn btn-primary btn-small', text: 'Send note', onclick: (e) => answer('changes', e.target) });
    card.replaceChildren(...[
      el('div', { class: 'eyebrow', text: 'Ready for your OK' }),
      el('h2', { text: r.title }),
      el('div', { class: 'muted small', text: project ? `A new job for ${project.title}` : 'A new project' }),
      el('dl', { class: 'confirm-dates' },
        el('div', {}, el('dt', { text: 'Due' }), el('dd', { text: formatDate(r.proposedDue) })),
        r.proposedStart ? el('div', {}, el('dt', { text: 'Starting' }), el('dd', { text: formatDate(r.proposedStart) })) : null),
      r.proposedNote ? el('p', { class: 'confirm-note', text: r.proposedNote }) : null,
      asking ? el('div', { class: 'stack', style: 'gap:8px' }, note,
        el('div', { class: 'actions' }, send, el('button', { type: 'button', class: 'btn-link small', text: 'Cancel', onclick: () => draw(false) })))
        : el('div', { class: 'actions' }, accept, el('button', { type: 'button', class: 'btn btn-outline btn-small', text: 'Ask for a change', onclick: () => { draw(true); } }))
    ].filter(Boolean));
    if (asking) setTimeout(() => note.focus(), 0);
  };
  draw();
  return card;
}
function requestJobRow(r) {
  return el('div', { class: 'client-request-row' + (r.status === 'declined' ? ' is-declined' : '') },
    el('div', { class: 'client-request-main' },
      el('span', { class: 'client-job-name' }, el('span', { text: r.title }), el('span', { class: 'chip', text: requestLabel(r) })),
      el('span', { class: 'muted small', text: ['Requested job', requestDates(r)].filter(Boolean).join(' \u00b7 ') }),
      r.status === 'changes' && r.clientNote ? el('span', { class: 'muted small request-reply', text: `You asked: ${r.clientNote}` }) : null,
      r.reply ? el('span', { class: 'muted small request-reply', text: `MH Design Co.: ${r.reply}` }) : null));
}
function requestCard(r) {
  return el('section', { class: 'card client-request-card' + (r.status === 'declined' ? ' is-declined' : '') },
    el('div', { class: 'client-project-head' },
      el('div', {}, el('h2', {}, el('span', { text: r.title }), el('span', { class: 'client-tags' }, el('span', { class: 'chip', text: requestLabel(r) }))),
        el('div', { class: 'muted small', text: ['Requested project', requestDates(r)].filter(Boolean).join(' \u00b7 ') }),
        r.status === 'changes' && r.clientNote ? el('div', { class: 'muted small request-reply', text: `You asked: ${r.clientNote}` }) : null,
        r.reply ? el('div', { class: 'muted small request-reply', text: `MH Design Co.: ${r.reply}` }) : null)));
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
// Clients ask for a new project, or a new job in a current project. The studio approves it
// before anything is scheduled, and adds the tasks itself.
async function loadRequests(email) {
  try {
    const snap = await getDocs(query(collection(db, 'requests'), where('clientEmail', '==', email)));
    myRequests = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => stamp(b) - stamp(a));
  } catch (err) { console.warn(err); myRequests = []; }
}
// Buttons beside the page title.
function drawRequestBar() {
  if (document.getElementById('request-actions')) return;
  const intro = document.getElementById('intro');
  const canJob = requestProjects.length > 0;
  intro.classList.add('client-intro');
  intro.append(el('div', { class: 'actions client-request-actions', id: 'request-actions' },
    canJob ? el('button', { type: 'button', class: 'btn btn-primary btn-small', text: 'Request a new job', onclick: () => openRequestDialog('job') }) : null,
    el('button', { type: 'button', class: canJob ? 'btn btn-outline btn-small' : 'btn btn-primary btn-small', text: 'Request a new project', onclick: () => openRequestDialog('project') })));
}
// The request pop-up. kind: 'job' (a new job in a current project) or 'project'.
function openRequestDialog(kind, projectId = '') {
  const isJob = kind === 'job' && requestProjects.length > 0;
  const forProject = el('select', {}, requestProjects.map((p) => el('option', { value: p.id, selected: p.id === projectId, text: p.title })));
  const title = el('input', { maxlength: '200', autocomplete: 'off', placeholder: isJob ? 'e.g. Social media campaign for all the shows' : 'e.g. New logo for our second location' });
  const details = el('textarea', { rows: '4', maxlength: '3000', placeholder: isJob ? 'What you need, where it\u2019s going, sizes, links to examples\u2026' : 'What it\u2019s for, what you have in mind, budget or timing if you know it\u2026' });
  const needed = el('input', { type: 'date', min: new Date().toISOString().slice(0, 10) });
  modal({
    title: isJob ? 'Request a new job' : 'Request a new project', submitText: 'Send request',
    body: [
      el('p', { class: 'muted small', style: 'margin:0', text: isJob
        ? 'A new piece of work inside a project we\u2019re already working on. MH Design Co. will review it and plan the tasks.'
        : 'Something separate from your current projects. MH Design Co. will review it and be in touch.' }),
      isJob ? field('Project', forProject) : null,
      field(isJob ? 'Job name' : 'Project name', title),
      field(isJob ? 'What does it involve? (optional)' : 'Tell us about it (optional)', details),
      field('Needed by (optional)', needed)].filter(Boolean),
    onSubmit: async (fail) => {
      const t = title.value.trim();
      if (!t) { title.focus(); return fail(isJob ? 'Give the job a name.' : 'Give the project a name.'); }
      try {
        const ref = await addDoc(collection(db, 'requests'), {
          clientId: clientRecord.id, clientEmail: (requestUser.email || '').toLowerCase(), authorName: clientRecord.contactName || '',
          projectId: isJob ? forProject.value : '', title: t, details: details.value.trim(), neededBy: needed.value || '',
          status: 'new', reply: '', createdAt: serverTimestamp()
        });
        sendRequestAlert(requestUser, ref.id);
        await loadRequests((requestUser.email || '').toLowerCase());
        if (isJob) openProjects.add(forProject.value);
        render(allProjects, requestUser);
        showMessage(message, isJob ? 'Thanks, your request was sent. It shows in that project as waiting for approval.' : 'Thanks, your request was sent. It shows at the top of your projects as waiting for approval.', 'success');
        return true;
      } catch (err) {
        console.error(err);
        return fail('Your request didn\u2019t send. Please try again, or reply to your last email from MH Design Co.');
      }
    }
  });
  setTimeout(() => (isJob && !projectId ? forProject : title).focus(), 0);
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

// Feedback for a project: the newest message shows; earlier ones fold away, and the form
// opens from a button so the card stays short.
function feedbackSection(p, user) {
  const wrap = el('div', { class: 'client-feedback' });
  let showAll = false; let writing = false;
  const entry = (f) => {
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
  };
  const draw = () => {
    const list = p.feedback || [];
    const earlier = list.length - 1;
    const asset = el('select', { 'aria-label': 'What is this about?' }, el('option', { value: '', text: 'The whole project' }),
      ...((p.assets || []).map((a) => el('option', { value: a.id, text: a.name }))));
    const text = el('textarea', { rows: '3', placeholder: 'Share your thoughts, questions or changes\u2026', 'aria-label': `Feedback on ${p.title}`, maxlength: '5000' });
    const button = el('button', { type: 'submit', class: 'btn btn-primary btn-small', text: 'Send feedback' });
    const form = el('form', { class: 'fb-reply', onsubmit: async (e) => {
      e.preventDefault();
      const value = text.value.trim();
      if (!value) { text.focus(); return; }
      button.disabled = true;
      try {
        const ref = await addDoc(collection(db, 'projects', p.id, 'feedback'), {
          text: value, author: 'client', authorName: (clientRecord && clientRecord.contactName) || '',
          authorEmail: (user.email || '').toLowerCase(), source: 'portal', round: 0,
          assetId: asset.value, status: 'open', internal: false, createdAt: serverTimestamp()
        });
        sendAlert(user, p.id, ref.id);
        await loadFeedback(p);
        writing = false; draw();
        showMessage(message, 'Thanks, your feedback was sent to MH Design Co.', 'success');
      } catch (err) {
        console.error(err);
        button.disabled = false;
        showMessage(message, 'Your feedback didn\u2019t send. Please try again, or reply to your last email from MH Design Co.', 'error');
      }
    } },
      (p.assets || []).length ? el('div', { style: 'max-width:320px' }, el('label', { class: 'small', text: 'About' }), asset) : null,
      text,
      el('div', { class: 'actions' }, button, el('button', { type: 'button', class: 'btn-link small', text: 'Cancel', onclick: () => { writing = false; draw(); } })));
    wrap.replaceChildren(...[
      el('div', { class: 'row-between fb-head' },
        el('h3', { class: 'fb-heading', text: list.length ? `Feedback (${list.length})` : 'Feedback' }),
        writing ? null : el('button', { type: 'button', class: 'btn btn-outline btn-small', text: 'Send feedback', onclick: () => { writing = true; draw(); text.focus(); } })),
      list.length ? null : el('p', { class: 'muted small', style: 'margin:0', text: 'Questions or changes? Send them here.' }),
      earlier > 0 ? el('button', { type: 'button', class: 'btn-link small show-more', 'aria-expanded': String(showAll),
        text: showAll ? 'Hide earlier messages' : `Show ${earlier} earlier message${earlier === 1 ? '' : 's'}`, onclick: () => { showAll = !showAll; draw(); } }) : null,
      list.length ? el('div', { class: 'stack', style: 'gap:10px' }, (showAll ? list : list.slice(-1)).map(entry)) : null,
      writing ? form : null].filter(Boolean));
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
