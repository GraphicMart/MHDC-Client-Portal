import { db } from '../firebase-init.js';
import { collection, getDocs, query, where } from '../vendor/firebase.js';
import { STAGES, STAGE_LONG, el, currentUser, pageUrl, signOutAndLeave, formatDate, showMessage } from '../common.js';

const message = document.getElementById('message');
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
    const projectSnap = await getDocs(query(collection(db, 'projects'),
      where('clientEmail', '==', email), where('visibleToClient', '==', true)));
    const projects = projectSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'brand' ? -1 : 1));

    document.getElementById('loading').hidden = true;
    document.getElementById('intro').hidden = false;
    if (client) {
      document.getElementById('business').textContent = client.name;
      if (client.contactName) document.getElementById('hello').textContent = `Hi ${client.contactName}, here's where your projects stand.`;
    }
    render(projects, user);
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
      const status = p.status || 'To do';
      const cls = status === 'In progress' ? 'chip progress' : status === 'Waiting on client' ? 'chip waiting' : status === 'Done' ? 'chip done' : 'chip';
      box.append(el('section', { class: 'card', style: 'display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px' },
        el('div', {}, el('div', { class: 'eyebrow', text: p.category || 'Project' }), el('h2', { style: 'font-size:18px', text: p.title })),
        el('div', { style: 'display:flex;align-items:center;gap:16px' },
          p.due ? el('span', { class: 'muted', text: `Due ${formatDate(p.due)}` }) : null,
          el('span', { class: cls, text: status }))));
    }
  }
}
