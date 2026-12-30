import { db } from '../firebase-init.js';
import { collection, getDocs, doc, serverTimestamp, writeBatch } from '../vendor/firebase.js';
import { STAGE_LONG, el, currentUser, isAdmin, pageUrl, signOutAndLeave, formatDate, showMessage } from '../common.js';
import { mountSidebarTimer } from '../timer.js';

const message = document.getElementById('message');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SOURCES = { referral: 'Referral', repeat: 'Returning client', website: 'My website', social: 'Social media', search: 'Google or search', event: 'Event or networking', other: 'Other' };
const PREFERRED = { email: 'Email', phone: 'Phone call', text: 'Text message' };

let clients = [];          // each with .profile, .projects, .openFeedback
let selected = '';
let editing = null;        // client being edited (null = new)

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
  selected = new URLSearchParams(window.location.search).get('client') || '';
  await loadAll();
}

async function loadAll() {
  try {
    const [c, pr, pj] = await Promise.all(['clients', 'clientProfiles', 'projects'].map((n) => getDocs(collection(db, n))));
    const profiles = Object.fromEntries(pr.docs.map((d) => [d.id, d.data()]));
    const projects = pj.docs.map((d) => ({ id: d.id, ...d.data() }));
    await Promise.all(projects.map(async (p) => {
      const [f, a] = await Promise.all([
        getDocs(collection(db, 'projects', p.id, 'feedback')),
        p.kind === 'brand' ? Promise.resolve({ docs: [] }) : getDocs(collection(db, 'projects', p.id, 'assets'))
      ]);
      p.openFeedback = f.docs.filter((d) => d.data().status === 'open').length;
      p.assets = a.docs.map((d) => d.data());
    }));
    clients = c.docs.map((d) => {
      const mine = projects.filter((p) => p.clientId === d.id);
      return { id: d.id, ...d.data(), profile: profiles[d.id] || {}, projects: mine, openFeedback: mine.reduce((n, p) => n + p.openFeedback, 0) };
    });
    if (!clients.some((x) => x.id === selected)) selected = '';
    render();
  } catch (err) {
    console.error(err);
    showMessage(message, 'Couldn\u2019t load clients. Check that the latest database rules are published (see the README).', 'error');
  }
}

// ---------- Helpers ----------
function isActive(p) {
  if (p.kind === 'brand') return (p.stage || 1) < 9;
  return !p.assets.length || p.assets.some((a) => a.status !== 'Done');
}
function daysUntilBirthday(profile) {
  const m = profile.birthMonth; const d = profile.birthDay;
  if (!m || !d) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  let next = new Date(today.getFullYear(), m - 1, d);
  if (next < today) next = new Date(today.getFullYear() + 1, m - 1, d);
  return Math.round((next - today) / 86400000);
}
function birthdayText(profile) {
  const days = daysUntilBirthday(profile);
  if (days === null) return '';
  const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
  return `${MONTHS[profile.birthMonth - 1]} ${profile.birthDay} \u00b7 ${when}`;
}
function created(c) { return c.createdAt && c.createdAt.toDate ? c.createdAt.toDate().getTime() : 0; }

// ---------- Rendering ----------
function render() {
  renderBirthdays();
  renderList();
  renderDetail();
}

function renderBirthdays() {
  const soon = clients.map((c) => ({ c, days: daysUntilBirthday(c.profile) }))
    .filter((x) => x.days !== null && x.days <= 30).sort((a, b) => a.days - b.days);
  document.getElementById('birthdays').hidden = !soon.length;
  document.getElementById('bday-list').replaceChildren(...soon.map(({ c }) =>
    el('button', { type: 'button', class: 'copy-chip', onclick: () => select(c.id) },
      el('strong', { text: c.contactName || c.name }), ` \u00b7 ${birthdayText(c.profile)}`)));
}

function renderList() {
  const box = document.getElementById('client-list');
  const q = document.getElementById('c-search').value.trim().toLowerCase();
  const sort = document.getElementById('c-sort').value;
  let list = clients.filter((c) => !q || [c.name, c.contactName, c.contactEmail, c.profile.phone, c.profile.notes, c.profile.social]
    .some((v) => (v || '').toLowerCase().includes(q)));
  list = list.sort((a, b) => sort === 'recent' ? created(b) - created(a)
    : sort === 'active' ? b.projects.filter(isActive).length - a.projects.filter(isActive).length || a.name.localeCompare(b.name)
    : a.name.localeCompare(b.name));
  box.replaceChildren();
  if (!clients.length) { box.append(el('div', { class: 'card empty', text: 'No clients yet. Add your first with \u201cNew client\u201d.' })); return; }
  if (!list.length) { box.append(el('div', { class: 'card empty', text: 'No clients match that search.' })); return; }
  for (const c of list) {
    const active = c.projects.filter(isActive).length;
    const days = daysUntilBirthday(c.profile);
    box.append(el('button', { type: 'button', class: 'client-item' + (c.id === selected ? ' is-selected' : ''), 'aria-pressed': String(c.id === selected), onclick: () => select(c.id) },
      el('span', { class: 'client-item-name', text: c.name }),
      el('span', { class: 'muted small', text: [c.contactName, c.profile.phone].filter(Boolean).join(' \u00b7 ') || c.contactEmail }),
      el('span', { class: 'client-item-chips' },
        active ? el('span', { class: 'chip progress', text: `${active} active` }) : el('span', { class: 'chip', text: 'No active work' }),
        c.openFeedback ? el('span', { class: 'chip waiting', text: `${c.openFeedback} feedback open` }) : null,
        days !== null && days <= 14 ? el('span', { class: 'chip done', text: days === 0 ? 'Birthday today' : `Birthday in ${days} day${days === 1 ? '' : 's'}` }) : null)));
  }
}

function field(label, value) {
  if (!value) return null;
  return el('div', { class: 'detail-field' }, el('div', { class: 'eyebrow', text: label }), typeof value === 'string' ? el('div', { text: value }) : value);
}

function renderDetail() {
  const box = document.getElementById('detail');
  const c = clients.find((x) => x.id === selected);
  if (!c) { box.replaceChildren(el('p', { class: 'muted', style: 'margin:0', text: clients.length ? 'Choose a client to see their details.' : 'Add a client to get started.' })); return; }
  const p = c.profile;
  const phone = p.phone ? el('div', { class: 'actions', style: 'gap:10px' },
    el('a', { href: `tel:${p.phone.replace(/[^\d+]/g, '')}`, text: p.phone }),
    el('a', { class: 'small', href: `sms:${p.phone.replace(/[^\d+]/g, '')}`, text: 'Text' })) : null;
  const source = p.source ? [SOURCES[p.source], p.sourceDetail].filter(Boolean).join(': ') : p.sourceDetail;
  const visible = c.projects.filter((x) => x.visibleToClient).length;

  box.replaceChildren(
    el('div', { class: 'row-between' },
      el('div', {}, el('div', { class: 'eyebrow', text: p.since ? `Client since ${formatDate(p.since)}` : 'Client' }), el('h2', { text: c.name })),
      el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'btn btn-outline btn-small', onclick: () => openForm(c), text: 'Edit' }),
        el('button', { type: 'button', class: 'btn-link small', onclick: () => removeClient(c), text: 'Delete' }))),
    el('div', { class: 'detail-grid' },
      field('Contact', c.contactName),
      field('Email', c.contactEmail ? el('a', { href: `mailto:${c.contactEmail}`, text: c.contactEmail }) : el('span', { class: 'muted', text: 'Not added yet' })),
      field('Phone', phone),
      field('Prefers', PREFERRED[p.preferred]),
      field('Birthday', p.birthMonth && p.birthDay ? el('div', {}, el('div', { text: birthdayText(p) }),
        el('button', { type: 'button', class: 'btn-link small', onclick: () => downloadCalendar([c], `birthday-${c.name}`), text: 'Add to calendar' })) : null),
      field('Website', p.website ? el('a', { href: p.website, target: '_blank', rel: 'noopener', text: p.website.replace(/^https:\/\/(www\.)?/, '') }) : null),
      field('Social media', p.social),
      field('Address', p.address),
      field('Found you through', source)),
    p.notes ? el('div', { class: 'detail-notes' }, el('div', { class: 'eyebrow', text: 'Private notes' }), el('p', { class: 'fb-text', style: 'margin-top:4px', text: p.notes })) : null,
    el('div', { class: 'detail-section' },
      el('h3', { class: 'hub-title', text: 'Work' }),
      c.projects.length ? el('div', { class: 'stack', style: 'gap:6px' }, [...c.projects].sort((a, b) => Number(isActive(b)) - Number(isActive(a))).map((x) => {
        const done = x.assets.filter((a) => a.status === 'Done').length;
        const progress = x.kind === 'brand' ? `Stage ${x.stage || 1} of 9: ${STAGE_LONG[(x.stage || 1) - 1]}` : x.assets.length ? `${done} of ${x.assets.length} assets done` : 'No assets yet';
        return el('div', { class: 'work-row' },
          el('div', {}, el('strong', { style: 'font-weight:500', text: x.title }), el('div', { class: 'muted small', text: `${x.kind === 'brand' ? 'Brand project' : 'Job'} \u00b7 ${progress}` })),
          el('div', { class: 'actions', style: 'gap:8px' },
            isActive(x) ? el('span', { class: 'chip progress', text: 'Active' }) : el('span', { class: 'chip done', text: 'Complete' }),
            x.openFeedback ? el('a', { class: 'chip waiting fb-link', href: `feedback.html?project=${encodeURIComponent(x.id)}`, text: `${x.openFeedback} feedback open` }) : null,
            x.visibleToClient ? null : el('span', { class: 'chip hidden-chip', text: 'Hidden from client' })));
      })) : el('p', { class: 'muted small', style: 'margin:0', text: 'No jobs or projects yet. Create one from the dashboard.' })),
    el('div', { class: 'detail-section actions' },
      el('a', { class: 'btn btn-outline btn-small', href: `hubs.html?client=${encodeURIComponent(c.id)}`, text: c.hubVisible ? 'Brand hub (shared)' : 'Brand hub (not shared)' }),
      el('a', { class: 'btn btn-outline btn-small', href: 'admin.html', text: 'Go to dashboard' }),
      el('span', { class: 'muted small', text: c.contactEmail ? `Portal: signs in with ${c.contactEmail} \u00b7 ${visible} of ${c.projects.length} shown to them` : 'Portal: can\u2019t sign in until you add their email (Edit)' })));
}

function select(id) {
  selected = id;
  history.replaceState(null, '', `clients.html?client=${encodeURIComponent(id)}`);
  document.getElementById('client-form').hidden = true;
  document.getElementById('detail').hidden = false;
  render();
  if (window.innerWidth < 900) document.getElementById('detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------- Form ----------
function setUpForm() {
  document.getElementById('f-bmonth').replaceChildren(el('option', { value: '0', text: 'Month' }), ...MONTHS.map((m, i) => el('option', { value: String(i + 1), text: m })));
  document.getElementById('f-bday').replaceChildren(el('option', { value: '0', text: 'Day' }), ...Array.from({ length: 31 }, (_, i) => el('option', { value: String(i + 1), text: String(i + 1) })));
  document.getElementById('new-client').addEventListener('click', () => openForm(null));
  document.getElementById('all-bdays').addEventListener('click', () => {
    const list = clients.filter((c) => c.profile.birthMonth && c.profile.birthDay);
    if (!list.length) { showMessage(message, 'No birthdays saved yet. Add them by editing a client.', 'error'); return; }
    downloadCalendar(list, 'client-birthdays');
    showMessage(message, `Downloaded ${list.length} birthday${list.length === 1 ? '' : 's'}. Open the file to add them to your calendar.`, 'success');
  });
  document.getElementById('cancel-form').addEventListener('click', closeForm);
  document.getElementById('c-search').addEventListener('input', renderList);
  document.getElementById('c-sort').addEventListener('input', renderList);
  document.getElementById('client-form').addEventListener('submit', saveClient);
}

function openForm(c) {
  editing = c;
  const p = (c && c.profile) || {};
  const set = (id, v) => { document.getElementById(id).value = v === undefined || v === null ? '' : v; };
  document.getElementById('form-title').textContent = c ? `Edit ${c.name}` : 'New client';
  set('f-name', c && c.name); set('f-contact', c && c.contactName); set('f-email', c && c.contactEmail);
  set('f-phone', p.phone); set('f-preferred', p.preferred || ''); set('f-bmonth', String(p.birthMonth || 0)); set('f-bday', String(p.birthDay || 0));
  set('f-address', p.address); set('f-website', p.website); set('f-social', p.social);
  set('f-since', p.since || (c ? '' : new Date().toISOString().slice(0, 10)));
  set('f-source', p.source || ''); set('f-source-detail', p.sourceDetail); set('f-notes', p.notes);
  document.getElementById('detail').hidden = true;
  document.getElementById('client-form').hidden = false;
  document.getElementById('client-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
  document.getElementById('f-name').focus({ preventScroll: true });
}

function closeForm() {
  document.getElementById('client-form').hidden = true;
  document.getElementById('detail').hidden = false;
  editing = null;
}

async function saveClient(event) {
  event.preventDefault();
  const v = (id) => document.getElementById(id).value.trim();
  const name = v('f-name');
  const contactEmail = v('f-email').toLowerCase();
  if (!name) { showMessage(message, 'The client needs a business name.', 'error'); return; }
  if (contactEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contactEmail)) { showMessage(message, 'That email address doesn\u2019t look right.', 'error'); return; }
  const website = v('f-website');
  if (website && !/^https:\/\/\S+$/.test(website)) { showMessage(message, 'The website needs to start with https://', 'error'); return; }
  const clash = contactEmail && clients.find((x) => x.contactEmail === contactEmail && (!editing || x.id !== editing.id));
  if (clash && !window.confirm(`${clash.name} already signs in with ${contactEmail}. Two clients sharing an email would see each other\u2019s portal. Save anyway?`)) return;

  const month = Number(v('f-bmonth')); const day = Number(v('f-bday'));
  if ((month && !day) || (!month && day)) { showMessage(message, 'Choose both a month and a day for the birthday, or neither.', 'error'); return; }
  const profile = {
    phone: v('f-phone').slice(0, 40), preferred: v('f-preferred'), birthMonth: month, birthDay: day,
    address: v('f-address').slice(0, 300), website, social: v('f-social').slice(0, 200), since: v('f-since'),
    source: v('f-source'), sourceDetail: v('f-source-detail').slice(0, 200), notes: document.getElementById('f-notes').value.slice(0, 5000),
    updatedAt: serverTimestamp()
  };
  const basics = { name, contactName: v('f-contact'), contactEmail, updatedAt: serverTimestamp() };

  try {
    const batch = writeBatch(db);
    let id;
    if (editing) {
      id = editing.id;
      batch.update(doc(db, 'clients', id), basics);
      batch.set(doc(db, 'clientProfiles', id), { ...profile, createdAt: (editing.profile && editing.profile.createdAt) || serverTimestamp() });
      // Jobs and projects keep a copy of the client's name and sign-in email: keep them in step.
      if (editing.name !== name || editing.contactEmail !== contactEmail) {
        editing.projects.forEach((p) => batch.update(doc(db, 'projects', p.id), { clientName: name, clientEmail: contactEmail, updatedAt: serverTimestamp() }));
      }
    } else {
      const ref = doc(collection(db, 'clients'));
      id = ref.id;
      batch.set(ref, { ...basics, createdAt: serverTimestamp() });
      batch.set(doc(db, 'clientProfiles', id), { ...profile, createdAt: serverTimestamp() });
    }
    await batch.commit();
    showMessage(message, `${name} saved.`, 'success');
    setTimeout(() => showMessage(message, ''), 2500);
    closeForm();
    selected = id;
    await loadAll();
  } catch (err) {
    console.error(err);
    showMessage(message, 'Couldn\u2019t save that client. Please try again.', 'error');
  }
}

async function removeClient(c) {
  if (c.projects.length) {
    showMessage(message, `${c.name} still has ${c.projects.length} job${c.projects.length === 1 ? '' : 's'} or project${c.projects.length === 1 ? '' : 's'}. Delete those on the dashboard first.`, 'error');
    return;
  }
  if (!window.confirm(`Delete ${c.name} and their details and brand hub? This can\u2019t be undone.`)) return;
  try {
    const hub = await getDocs(collection(db, 'clients', c.id, 'hub'));
    const batch = writeBatch(db);
    hub.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'clientProfiles', c.id));
    batch.delete(doc(db, 'clients', c.id));
    await batch.commit();
    selected = '';
    await loadAll();
  } catch (err) {
    console.error(err);
    showMessage(message, 'Couldn\u2019t delete that client.', 'error');
  }
}

// ---------- Birthdays to calendar ----------
// A standard calendar file (.ics): opens in Google Calendar, Apple Calendar or Outlook.
// Each birthday is a yearly all-day event; re-importing updates instead of duplicating.
function icsText(value) { return String(value).replace(/[\\;,]/g, (m) => `\\${m}`).replace(/\r?\n/g, '\\n'); }
function downloadCalendar(list, filename) {
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const year = new Date().getFullYear();
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MH Design Co.//Client portal//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const c of list) {
    const { birthMonth: m, birthDay: d } = c.profile;
    const leap = m === 2 && d === 29;
    const start = leap ? `${year}0228` : `${year}${pad(m)}${pad(d)}`;
    const endDate = new Date(year, m - 1, leap ? 29 : d + 1);
    const end = `${endDate.getFullYear()}${pad(endDate.getMonth() + 1)}${pad(endDate.getDate())}`;
    const who = c.contactName || c.name;
    const where = c.contactName ? ` \u00b7 ${c.name}` : '';
    lines.push('BEGIN:VEVENT', `UID:birthday-${c.id}@mhdesignco.ca`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`,
      leap ? 'RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1' : 'RRULE:FREQ=YEARLY',
      `SUMMARY:${icsText(`\u{1F382} ${who}'s birthday${where}`)}`,
      `DESCRIPTION:${icsText(`Client birthday. ${c.profile.phone ? `Phone: ${c.profile.phone}. ` : ''}${c.contactEmail ? `Email: ${c.contactEmail}` : ''}`)}`,
      'TRANSP:TRANSPARENT',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(`${who}'s birthday in 3 days${where}`)}`, 'TRIGGER:-P2DT15H', 'END:VALARM',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(`${who}'s birthday today${where}`)}`, 'TRIGGER:PT9H', 'END:VALARM',
      'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/calendar' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${filename.replace(/[^\w-]+/g, '-').toLowerCase()}.ics`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

document.getElementById('signout').addEventListener('click', signOutAndLeave);
