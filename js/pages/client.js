import { db } from '../firebase-init.js';
import { collection, getDocs, query, where } from '../vendor/firebase.js';
import { STAGES, STAGE_LONG, statusClass, el, currentUser, pageUrl, signOutAndLeave, formatDate, showMessage } from '../common.js';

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
    // Each job's assets, except any the studio has hidden.
    await Promise.all(projects.filter((p) => p.kind !== 'brand').map(async (p) => {
      const snap = await getDocs(query(collection(db, 'projects', p.id, 'assets'), where('hidden', '==', false)));
      p.assets = snap.docs.map((d) => d.data()).sort((a, b) => (a.order || 0) - (b.order || 0));
    }));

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
      const assets = p.assets || [];
      const doneCount = assets.filter((a) => a.status === 'Done').length;
      const pct = assets.length ? Math.round((doneCount / assets.length) * 100) : 0;
      const card = el('section', { class: 'card', style: 'display:flex;flex-direction:column;gap:14px;padding:24px' },
        el('div', { style: 'display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:8px' },
          el('h2', { text: p.title }),
          el('div', { class: 'muted', text: [assets.length ? `${doneCount} of ${assets.length} done` : '', p.due ? `Due ${formatDate(p.due)}` : ''].filter(Boolean).join(' \u00b7 ') })),
        assets.length ? el('div', { class: 'bar', role: 'img', 'aria-label': `${pct}% done` }, el('span', { style: `width:${pct}%` })) : null);
      const sections = [{ id: '', name: '' }, ...(p.groups || [])];
      for (const g of sections) {
        const list = assets.filter((a) => (a.groupId || '') === g.id);
        if (!list.length) continue;
        card.append(el('div', { class: 'client-group' },
          g.id ? el('div', { class: 'group-head' }, el('h4', { text: g.name })) : null,
          list.map((a) => el('div', { class: 'client-asset' },
            el('span', {}, el('span', { style: 'font-weight:500', text: a.name }), el('span', { class: 'muted', text: `  ${a.type}` })),
            el('span', { style: 'display:flex;gap:14px;align-items:center' },
              a.due ? el('span', { class: 'muted', text: formatDate(a.due) }) : null,
              el('span', { class: statusClass(a.status || 'To do'), text: a.status || 'To do' }))))));
      }
      if (!assets.length) card.append(el('p', { class: 'muted', style: 'margin:0', text: 'Details for this job will appear here soon.' }));
      box.append(card);
    }
  }
}
