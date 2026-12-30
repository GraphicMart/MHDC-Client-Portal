import { db } from '../firebase-init.js';
import { collection, getDocs } from '../vendor/firebase.js';
import { el, currentUser, isAdmin, pageUrl, signOutAndLeave, showMessage } from '../common.js';
import { sessionForm, saveSession, isoDate, parseDate, toMinutes, timeLabel, endTime, durationLabel, hoursLabel, clientColour, downloadSchedule, pad } from '../schedule.js';
import { mountSidebarTimer } from '../timer.js';
import { loadDetails } from '../details.js';
import { planOf, toScheduleItems, suggestedMinutes, hrs, planWord, itemName } from '../plan.js';
import { autoBook, isMissed, WORK, DEFAULTS, loadWork, saveWork, findBlocks, bookableEnd, hhmm, isHoliday } from '../autoplan.js';
import { modal, field } from '../dialog.js';

const message = document.getElementById('message');
const HOUR_PX = 48;
let projects = [];
let sessions = [];
let details = {};
let showAllToSchedule = false;
let anchor = new Date(); anchor.setHours(0, 0, 0, 0);
let view = window.innerWidth < 760 ? 'agenda' : 'week';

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
  const params = new URLSearchParams(window.location.search);
  if (/^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '')) anchor = parseDate(params.get('date'));
  if (['week', 'month', 'agenda'].includes(params.get('view'))) view = params.get('view');
  setUp();
  await loadAll();
}

async function loadAll() {
  try {
    const [projectSnap, scheduleSnap] = await Promise.all([getDocs(collection(db, 'projects')), getDocs(collection(db, 'schedule'))]);
    projects = projectSnap.docs.map((d) => ({ id: d.id, assets: [], ...d.data() }));
    await Promise.all(projects.filter((p) => p.kind !== 'brand').map(async (p) => {
      const snap = await getDocs(collection(db, 'projects', p.id, 'assets'));
      p.assets = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order || 0) - (b.order || 0));
    }));
    sessions = scheduleSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    details = await loadDetails().catch((err) => { console.warn(err); return {}; });
    await loadWork();
    const clientPick = document.getElementById('cal-client');
    const names = [...new Map(projects.map((p) => [p.clientId, p.clientName || 'Client'])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    clientPick.replaceChildren(el('option', { value: '', text: 'All clients' }), ...names.map(([id, name]) => el('option', { value: id, text: name })));
    render();
  } catch (err) {
    console.error(err);
    showMessage(message, 'Couldn\u2019t load the calendar. Check that the latest database rules are published (see the README).', 'error');
  }
}

// ---------- What goes on the calendar ----------
function project(id) { return projects.find((p) => p.id === id); }
function clientFilter() { return document.getElementById('cal-client').value; }
function visibleSessions() {
  const c = clientFilter();
  return sessions.filter((s) => { const p = project(s.projectId); return p && (!c || p.clientId === c); });
}
// Due dates: assets that aren't done, and jobs/projects with a due date.
function dueItems() {
  const c = clientFilter();
  const items = [];
  if (!document.getElementById('show-due').checked) return items;
  for (const p of projects) {
    if (c && p.clientId !== c) continue;
    if (p.due && !(p.kind === 'brand' && (p.stage || 1) >= 9)) items.push({ date: p.due, label: `${p.title} due`, p, whole: true });
    for (const a of p.assets || []) {
      if (a.due && a.status !== 'Done') items.push({ date: a.due, label: `${a.name} due`, p, a });
    }
  }
  return items;
}
function sessionTitle(s) {
  const p = project(s.projectId);
  const a = p && (p.assets || []).find((x) => x.id === s.assetId);
  const what = itemName(p, s);
  return { p, a, title: what || (p ? p.title : 'Removed job') };
}

// ---------- Ranges ----------
function startOfWeek(d) { const x = new Date(d); x.setDate(x.getDate() - x.getDay()); return x; }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function rangeLabel() {
  const fmt = (d, o) => d.toLocaleDateString('en-CA', o);
  if (view === 'month') return fmt(anchor, { month: 'long', year: 'numeric' });
  if (view === 'week') {
    const a = startOfWeek(anchor); const b = addDays(a, 6);
    return a.getMonth() === b.getMonth()
      ? `${fmt(a, { month: 'long' })} ${a.getDate()}\u2013${b.getDate()}, ${b.getFullYear()}`
      : `${fmt(a, a.getFullYear() === b.getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' })} \u2013 ${fmt(b, { month: 'short', day: 'numeric', year: 'numeric' })}`;
  }
  return `From ${fmt(anchor, { weekday: 'long', month: 'long', day: 'numeric' })}`;
}
function move(dir) {
  if (view === 'month') { anchor = new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1); }
  else if (view === 'week') anchor = addDays(anchor, 7 * dir);
  else anchor = addDays(anchor, 14 * dir);
  render();
}

// ---------- Rendering ----------
function render() {
  document.getElementById('range').textContent = rangeLabel();
  document.querySelectorAll('.segmented button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
  history.replaceState(null, '', `calendar.html?view=${view}&date=${isoDate(anchor)}`);
  const box = document.getElementById('cal');
  box.replaceChildren(view === 'week' ? weekView() : view === 'month' ? monthView() : agendaView());
  summary();
  toScheduleList();
}

// Book every unscheduled task into open work time, soonest due first.
async function bookAll(items, btn) {
  btn.disabled = true; btn.textContent = 'Booking\u2026';
  try {
    const list = items.map((x) => ({ p: x.p, a: (x.p.assets || []).find((a) => `a:${a.id}` === x.key) })).filter((x) => x.a);
    const results = await autoBook(list, { details, sessions });
    const blocks = results.reduce((n, r) => n + r.blocks.length, 0);
    const late = results.filter((r) => r.late).length;
    render();
    showMessage(message, blocks
      ? `Booked ${blocks} block${blocks === 1 ? '' : 's'} for ${results.filter((r) => r.blocks.length).length} task${results.length === 1 ? '' : 's'}.${late ? ` ${late} finish after their due date; check those first.` : ''}`
      : 'No open work time found.', blocks ? 'success' : 'error');
  } catch (err) {
    console.error(err); render();
    showMessage(message, 'Some time couldn\u2019t be booked. Publish the latest database rules (see the README) and try again.', 'error');
  }
}

// Blocks that ended without being ticked done, for tasks still open (last 30 days).
function missedList() {
  const since = new Date(); since.setDate(since.getDate() - 30);
  const c = clientFilter();
  return sessions.filter((s) => s.date >= isoDate(since) && isMissed(s, projects))
    .filter((s) => { const p = projects.find((x) => x.id === s.projectId); return p && (!c || p.clientId === c); })
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}

// Tasks that aren't all on the calendar yet, soonest due first; plus missed blocks to move.
function toScheduleList() {
  const box = document.getElementById('to-schedule');
  const c = clientFilter();
  const items = toScheduleItems(projects, details, sessions).filter((x) => !c || x.p.clientId === c);
  const missed = missedList();
  box.hidden = !items.length && !missed.length;
  if (box.hidden) { box.replaceChildren(); return; }
  const total = items.reduce((n, x) => n + x.left, 0);
  const shown = showAllToSchedule ? items : items.slice(0, 5);
  const missedBox = missed.length ? el('div', { class: 'missed-list' },
    el('div', { class: 'row-between' }, el('h2', { class: 'to-schedule-title', text: 'Missed' }),
      el('span', { class: 'muted small', text: 'Booked time that passed without being ticked done. Open one to move it or tick it done.' })),
    missed.map((s) => { const { p, title } = sessionTitle(s); return el('button', { type: 'button', class: 'to-schedule-row missed-row', onclick: () => openForm(s) },
      el('span', { class: 'cal-dot', style: `--c:${clientColour(p && p.clientId)}` }),
      el('span', { class: 'to-schedule-name' }, el('strong', { text: title }), el('span', { class: 'muted small', text: `  ${p ? `${p.clientName ? `${p.clientName} \u00b7 ` : ''}${p.title}` : ''}` })),
      el('span', { class: 'muted small', text: `${parseDate(s.date).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })}, ${timeLabel(s.start)}` }),
      el('span', { class: 'small missed-tag', text: durationLabel(s.minutes) })); })) : null;
  if (!items.length) { box.replaceChildren(missedBox); return; }
  const bookBtn = el('button', { type: 'button', class: 'btn btn-dark btn-small', text: 'Book all',
    title: `Fills open work time (weekdays ${WORK.windows.map(([a, b]) => `${timeLabel(a)}\u2013${timeLabel(b)}`).join(', ')}), soonest due first, up to ${WORK.maxBlock / 60} h per task per day`,
    onclick: () => bookAll(items, bookBtn) });
  box.replaceChildren(missedBox || '',
    el('div', { class: 'row-between' },
      el('h2', { class: 'to-schedule-title', text: 'Still to schedule' }),
      el('span', { class: 'to-schedule-actions' }, el('span', { class: 'muted small', text: `${hrs(total / 60)} not on the calendar yet` }), bookBtn)),
    ...shown.map((x) => el('div', { class: 'to-schedule-row' },
      el('span', { class: 'cal-dot', style: `--c:${clientColour(x.p.clientId)}` }),
      el('span', { class: 'to-schedule-name' },
        el('strong', { text: x.name }),
        el('span', { class: 'muted small', text: `  ${x.p.clientName ? `${x.p.clientName} \u00b7 ` : ''}${x.p.title}` })),
      el('span', { class: 'muted small', text: x.due ? `Due ${parseDate(x.due).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}` : 'No due date' }),
      el('span', { class: 'small to-schedule-left', text: `${hrs(x.left / 60)} of ${hrs(x.quoted)} left`, title: `${hrs(x.quoted)} ${planWord(x.p)}` }),
      el('button', { type: 'button', class: 'btn btn-outline btn-small', text: 'Schedule', onclick: () => openForm({
        projectId: x.p.id, ...(x.key.startsWith('t:') ? { taskId: x.key.slice(2) } : { assetId: x.key.slice(2) }), date: isoDate(anchor < new Date() ? new Date() : anchor), start: '09:00',
        minutes: suggestedMinutes(x.quoted, x.sched) || 60 }) }))),
    items.length > 5 ? el('button', { type: 'button', class: 'btn-link small', text: showAllToSchedule ? 'Show fewer' : `Show all ${items.length}`,
      onclick: () => { showAllToSchedule = !showAllToSchedule; toScheduleList(); } }) : '');
}

function summary() {
  let from; let to;
  if (view === 'month') { from = new Date(anchor.getFullYear(), anchor.getMonth(), 1); to = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0); }
  else if (view === 'week') { from = startOfWeek(anchor); to = addDays(from, 6); }
  else { from = anchor; to = addDays(anchor, 13); }
  const [a, b] = [isoDate(from), isoDate(to)];
  const list = visibleSessions().filter((s) => s.date >= a && s.date <= b);
  const total = list.reduce((n, s) => n + s.minutes, 0);
  const done = list.filter((s) => s.done).reduce((n, s) => n + s.minutes, 0);
  const label = view === 'month' ? 'this month' : view === 'week' ? 'this week' : 'in the next two weeks';
  document.getElementById('summary').textContent = list.length
    ? `${hoursLabel(total)} scheduled ${label} across ${list.length} block${list.length === 1 ? '' : 's'}${done ? ` \u00b7 ${hoursLabel(done)} done` : ''}.`
    : `Nothing scheduled ${label}.`;
}

function dueChip(item) {
  return el('a', { class: 'cal-due', title: `${item.p.clientName || ''} \u00b7 ${item.p.title}`,
    style: `--c:${clientColour(item.p.clientId)}`, text: item.label });
}

function sessionBlock(s, { compact = false } = {}) {
  const { p, a, title } = sessionTitle(s);
  const missed = isMissed(s, projects);
  return el('button', { type: 'button', class: 'cal-session' + (s.done ? ' is-done' : '') + (missed ? ' is-missed' : '') + (compact ? ' is-compact' : ''),
    style: `--c:${clientColour(p && p.clientId)}`,
    title: `${timeLabel(s.start)}\u2013${timeLabel(endTime(s))} \u00b7 ${p ? `${p.clientName} \u00b7 ${p.title}` : ''}${a ? ` \u00b7 ${a.name}` : ''}${s.note ? ` \u00b7 ${s.note}` : ''}`,
    onclick: (e) => { e.stopPropagation(); openForm(s); } },
    el('span', { class: 'cal-time', text: `${s.done ? '\u2713 ' : missed ? 'Missed \u00b7 ' : ''}${timeLabel(s.start)}` }),
    el('span', { class: 'cal-title', text: title }),
    compact ? null : el('span', { class: 'cal-sub', text: [p && p.clientName, s.note].filter(Boolean).join(' \u00b7 ') }));
}

// Week: a column per day, blocks placed by time.
function weekView() {
  const start = startOfWeek(anchor);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const keys = days.map(isoDate);
  const list = visibleSessions().filter((s) => keys.includes(s.date));
  const due = dueItems().filter((d) => keys.includes(d.date));
  let first = Math.min(7, Math.floor(toMinutes(WORK.office[0]) / 60)); let last = Math.max(19, Math.ceil(toMinutes(WORK.office[1]) / 60));
  for (const s of list) { first = Math.min(first, Math.floor(toMinutes(s.start) / 60)); last = Math.max(last, Math.ceil((toMinutes(s.start) + s.minutes) / 60)); }
  last = Math.min(Math.max(last, first + 1), 24);
  const todayKey = isoDate(new Date());

  const wrap = el('div', { class: 'cal-week' });
  wrap.append(el('div', { class: 'cal-corner' }), ...days.map((d, i) => el('div', { class: 'cal-dayhead' + (keys[i] === todayKey ? ' is-today' : '') },
    el('span', { class: 'cal-dow', text: d.toLocaleDateString('en-CA', { weekday: 'short' }) }),
    el('span', { class: 'cal-dnum', text: String(d.getDate()) }),
    el('button', { type: 'button', class: 'cal-shift btn-link small', text: 'Shift day', title: 'Move this day\u2019s blocks earlier or later', onclick: () => openShift(keys[i]) }))));
  wrap.append(el('div', { class: 'cal-allday-label', text: 'All day' }),
    ...keys.map((k) => el('div', { class: 'cal-allday' }, due.filter((d) => d.date === k).map(dueChip))));
  const hours = el('div', { class: 'cal-hours', style: `height:${(last - first) * HOUR_PX}px` },
    Array.from({ length: last - first }, (_, i) => el('div', { class: 'cal-hour', style: `top:${i * HOUR_PX}px`, text: timeLabel(`${pad(first + i)}:00`) })));
  wrap.append(hours);
  keys.forEach((k) => {
    const col = el('div', { class: 'cal-col' + (k === todayKey ? ' is-today' : ''), style: `height:${(last - first) * HOUR_PX}px`,
      title: 'Click an empty spot to schedule time',
      onclick: (e) => {
        const y = e.clientY - col.getBoundingClientRect().top;
        const mins = Math.max(0, Math.round((first * 60 + (y / HOUR_PX) * 60) / 30) * 30);
        openForm({ date: k, start: `${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}`, minutes: 120 });
      } });
    // Shading: outside office hours is greyed; bookable slots get a light tint.
    const px = (m) => ((m - first * 60) / 60) * HOUR_PX;
    const o1 = toMinutes(WORK.office[0]); const o2 = toMinutes(WORK.office[1]);
    if (o1 > first * 60) col.append(el('div', { class: 'cal-off', style: `top:0;height:${px(o1)}px` }));
    if (o2 < last * 60) col.append(el('div', { class: 'cal-off', style: `top:${px(o2)}px;height:${px(last * 60) - px(o2)}px` }));
    const dayDate = parseDate(k);
    if (WORK.days.includes(dayDate.getDay()) && !isHoliday(dayDate)) {
      for (const [a, b] of WORK.windows) col.append(el('div', { class: 'cal-bookable', title: 'Bookable time', style: `top:${px(toMinutes(a))}px;height:${px(toMinutes(b)) - px(toMinutes(a))}px` }));
    } else if (isHoliday(dayDate)) col.append(el('div', { class: 'cal-holiday small', text: 'Holiday' }));
    for (let i = 1; i < last - first; i++) col.append(el('div', { class: 'cal-line', style: `top:${i * HOUR_PX}px` }));
    if (k === todayKey) {
      const now = new Date(); const m = now.getHours() * 60 + now.getMinutes();
      if (m >= first * 60 && m <= last * 60) col.append(el('div', { class: 'cal-now', style: `top:${((m - first * 60) / 60) * HOUR_PX}px` }));
    }
    // Side-by-side placement for blocks that overlap.
    const day = list.filter((s) => s.date === k).sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
    let cluster = []; let clusterEnd = -1;
    const flush = () => {
      const cols = [];
      for (const s of cluster) {
        let c = cols.findIndex((endAt) => endAt <= toMinutes(s.start));
        if (c === -1) { c = cols.length; cols.push(0); }
        cols[c] = toMinutes(s.start) + s.minutes; s._col = c;
      }
      for (const s of cluster) {
        const top = ((toMinutes(s.start) - first * 60) / 60) * HOUR_PX;
        const height = Math.max((s.minutes / 60) * HOUR_PX - 2, 20);
        const block = sessionBlock(s, { compact: s.minutes < 60 });
        block.style.top = `${top}px`; block.style.height = `${height}px`;
        block.style.left = `calc(${(s._col / cols.length) * 100}% + 2px)`;
        block.style.width = `calc(${100 / cols.length}% - 4px)`;
        col.append(block);
      }
      cluster = []; clusterEnd = -1;
    };
    for (const s of day) {
      if (cluster.length && toMinutes(s.start) >= clusterEnd) flush();
      cluster.push(s); clusterEnd = Math.max(clusterEnd, toMinutes(s.start) + s.minutes);
    }
    if (cluster.length) flush();
    wrap.append(col);
  });
  return el('div', { class: 'cal-scroll' }, wrap);
}

// Month: a grid of days with short entries.
function monthView() {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const start = startOfWeek(first);
  const todayKey = isoDate(new Date());
  const grid = el('div', { class: 'cal-month' },
    ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => el('div', { class: 'cal-mhead', text: d })));
  const allSessions = visibleSessions(); const allDue = dueItems();
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i); const k = isoDate(d);
    if (i === 35 && d.getMonth() !== anchor.getMonth()) break;
    const items = [
      ...allDue.filter((x) => x.date === k).map((x) => ({ sort: '', node: dueChip(x) })),
      ...allSessions.filter((s) => s.date === k).sort((a, b) => a.start.localeCompare(b.start)).map((s) => ({ sort: s.start, node: sessionBlock(s, { compact: true }) }))
    ];
    const cell = el('div', { class: 'cal-mday' + (d.getMonth() !== anchor.getMonth() ? ' is-other' : '') + (k === todayKey ? ' is-today' : ''),
      onclick: () => openForm({ date: k, start: '09:00', minutes: 120 }), title: 'Click to schedule time on this day' },
      el('button', { type: 'button', class: 'cal-mnum', text: String(d.getDate()), title: 'Open this week',
        onclick: (e) => { e.stopPropagation(); anchor = d; view = 'week'; render(); } }),
      ...items.slice(0, 4).map((x) => x.node),
      items.length > 4 ? el('button', { type: 'button', class: 'btn-link small', text: `+${items.length - 4} more`,
        onclick: (e) => { e.stopPropagation(); anchor = d; view = 'week'; render(); } }) : null);
    grid.append(cell);
  }
  return grid;
}

// List: the next two weeks, day by day. Default on phones.
function agendaView() {
  const wrap = el('div', { class: 'cal-agenda' });
  const allSessions = visibleSessions(); const allDue = dueItems();
  const todayKey = isoDate(new Date());
  let any = false;
  for (let i = 0; i < 14; i++) {
    const d = addDays(anchor, i); const k = isoDate(d);
    const ss = allSessions.filter((s) => s.date === k).sort((a, b) => a.start.localeCompare(b.start));
    const dd = allDue.filter((x) => x.date === k);
    if (!ss.length && !dd.length) continue;
    any = true;
    wrap.append(el('section', { class: 'cal-aday' },
      el('div', { class: 'row-between' }, el('h3', { class: 'hub-title', text: `${k === todayKey ? 'Today \u00b7 ' : ''}${d.toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' })}` }),
        ss.some((s) => !s.done) ? el('button', { type: 'button', class: 'btn-link small', text: 'Shift day', onclick: () => openShift(k) }) : null),
      el('div', { class: 'stack', style: 'gap:6px' },
        dd.map(dueChip),
        ss.map((s) => {
          const b = sessionBlock(s); b.classList.add('is-row');
          b.querySelector('.cal-time').textContent = `${s.done ? '\u2713 ' : ''}${timeLabel(s.start)}\u2013${timeLabel(endTime(s))} \u00b7 ${durationLabel(s.minutes)}`;
          return b;
        }))));
  }
  if (!any) wrap.append(el('p', { class: 'muted', style: 'margin:0', text: 'Nothing scheduled or due in these two weeks.' }));
  return wrap;
}

// ---------- Add / edit ----------
function openForm(session = {}) {
  const area = document.getElementById('form-area');
  if (!projects.length) { showMessage(message, 'Create a job or brand project on the dashboard first.', 'error'); return; }
  const close = () => area.replaceChildren();
  const s = session.id ? session : { ...session };
  const doneBox = session.id ? el('label', { class: 'check small' },
    el('input', { type: 'checkbox', checked: !!session.done, onchange: async (e) => {
      try { Object.assign(session, await saveSession(session, { done: e.target.checked })); render(); } catch (err) { console.error(err); }
    } }), 'Done') : null;
  area.replaceChildren(el('section', { class: 'card stack', style: 'margin-bottom:18px;gap:10px' },
    el('div', { class: 'row-between' }, el('h2', { style: 'font-size:18px', text: session.id ? 'Scheduled time' : 'Schedule time' }), doneBox),
    session.id && !session.done ? quickAdjust(session) : null,
    sessionForm({
      projects, session: s,
      plan: (projectId, key, exceptId) => { const p = project(projectId); return p ? { ...planOf({ details, sessions }, p, key, exceptId), word: planWord(p) } : null; },
      onSaved: (saved) => {
        const i = sessions.findIndex((x) => x.id === saved.id);
        if (i >= 0) sessions[i] = saved; else sessions.push(saved);
        anchor = parseDate(saved.date); close(); render();
        showMessage(message, 'Saved.', 'success'); setTimeout(() => showMessage(message, ''), 2000);
      },
      onDeleted: (gone) => { sessions = sessions.filter((x) => x.id !== gone.id); close(); render(); },
      onCancel: close
    })));
  area.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------- Controls ----------
// ---------- Adjusting time ----------
// Replace a block in the local list after saving.
function keep(saved) { const i = sessions.findIndex((x) => x.id === saved.id); if (i >= 0) sessions[i] = saved; else sessions.push(saved); }

// One-click changes for a single block: move it, resize it, or send it to the next open slot.
function quickAdjust(s) {
  const nudge = async (startDelta, lenDelta) => {
    const start = toMinutes(s.start) + startDelta; const minutes = s.minutes + lenDelta;
    if (start < 0 || start + minutes > 24 * 60 || minutes < 15) return;
    try { const saved = await saveSession(s, { start: hhmm(start), minutes }); keep(saved); render(); openForm(saved); flash('Moved.'); }
    catch (err) { console.error(err); showMessage(message, 'That change didn\u2019t save. Please try again.', 'error'); }
  };
  const b = (text, fn, title) => el('button', { type: 'button', class: 'btn btn-outline btn-small', text, title, onclick: fn });
  return el('div', { class: 'quick-adjust' },
    el('span', { class: 'small muted', text: 'Quick changes' }),
    b('30 min earlier', () => nudge(-30, 0)), b('30 min later', () => nudge(30, 0)),
    b('1 h later', () => nudge(60, 0)),
    b('15 min shorter', () => nudge(0, -15)), b('15 min longer', () => nudge(0, 15)),
    b('Next open slot', () => toNextSlot(s), 'Move it to the next free bookable time from now'));
}
async function toNextSlot(s) {
  const others = sessions.filter((x) => x.id !== s.id);
  const blocks = findBlocks(others, s.minutes, { projectId: s.projectId, assetId: s.assetId || '', from: new Date(), maxBlock: s.minutes });
  if (!blocks.length) { showMessage(message, 'No open bookable time found.', 'error'); return; }
  try {
    const [firstB, ...rest] = blocks;
    const saved = await saveSession(s, firstB); keep(saved);
    for (const extra of rest) keep(await saveSession(null, { ...s, id: undefined, ...extra }));
    anchor = parseDate(saved.date); render(); document.getElementById('form-area').replaceChildren();
    flash(`Moved to ${parseDate(saved.date).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })}, ${timeLabel(saved.start)}${rest.length ? ` (split over ${blocks.length} days to fit)` : ''}`.replace(/\.?$/, '.'));
  } catch (err) { console.error(err); showMessage(message, 'That change didn\u2019t save. Please try again.', 'error'); }
}
let flashTimer = 0;
function flash(text) {
  const clean = text.replace(/\.\.$/, '.').replace(/\.\. \(/, '. (').replace(/m\.\./g, 'm.');
  showMessage(message, clean, 'success'); clearTimeout(flashTimer); flashTimer = setTimeout(() => showMessage(message, ''), 3500);
}

// Shift a day: move every unfinished block from a chosen time onward, earlier or later.
function openShift(date) {
  const day = sessions.filter((s) => s.date === date && !s.done).sort((a, b) => a.start.localeCompare(b.start));
  if (!day.length) { showMessage(message, 'Nothing to shift on that day.', 'error'); return; }
  const now = new Date(); const isToday = date === isoDate(now);
  const nowStart = hhmm(Math.ceil((now.getHours() * 60 + now.getMinutes()) / 15) * 15);
  const defaultFrom = isToday ? (day.find((s) => toMinutes(s.start) + s.minutes > toMinutes(nowStart)) || day[0]).start : day[0].start;
  const from = el('input', { type: 'time', value: defaultFrom, step: '900' });
  const by = el('select', {}, [[-120, '2 h earlier'], [-60, '1 h earlier'], [-30, '30 min earlier'], [-15, '15 min earlier'], [15, '15 min later'], [30, '30 min later'], [60, '1 h later'], [90, '1 h 30 min later'], [120, '2 h later']]
    .map(([v, t]) => el('option', { value: String(v), selected: v === 60, text: t })));
  const endLabel = timeLabel(hhmm(bookableEnd()));
  const spill = el('input', { type: 'checkbox', checked: true });
  const preview = el('p', { class: 'muted small', style: 'margin:0' });
  const affected = () => day.filter((s) => s.start >= from.value);
  const update = () => {
    const list = affected(); const delta = Number(by.value);
    const over = list.filter((s) => toMinutes(s.start) + delta + s.minutes > bookableEnd()).length;
    preview.textContent = list.length ? `Moves ${list.length} block${list.length === 1 ? '' : 's'}${delta > 0 && over ? `; ${over} would run past ${endLabel}` : ''}.` : 'No blocks start at or after that time.';
  };
  from.addEventListener('input', update); by.addEventListener('input', update); update();
  const label = parseDate(date).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' });
  modal({ title: `Shift ${label}`, submitText: 'Shift',
    body: [field('Blocks starting from', from), field('Move them', by),
      el('label', { class: 'check-line' }, spill, el('span', { text: `Anything pushed past ${endLabel} moves to the next open time` })), preview],
    onSubmit: async (fail) => {
      const list = affected(); const delta = Number(by.value);
      if (!list.length) return fail('No blocks start at or after that time.');
      if (list.some((s) => toMinutes(s.start) + delta < 0)) return fail('That would move a block before midnight.');
      let moved = 0; const overflow = [];
      try {
        for (const s of list) {
          const start = toMinutes(s.start) + delta;
          if (start + s.minutes > 24 * 60 || (spill.checked && delta > 0 && start + s.minutes > bookableEnd())) { overflow.push(s); continue; }
          keep(await saveSession(s, { start: hhmm(start) })); moved++;
        }
        // Re-book what no longer fits, from the next day on.
        let rebooked = 0;
        for (const s of overflow) {
          const others = sessions.filter((x) => x.id !== s.id);
          const next = parseDate(date); next.setDate(next.getDate() + 1);
          const blocks = findBlocks(others, s.minutes, { projectId: s.projectId, assetId: s.assetId || '', from: next, maxBlock: s.minutes });
          if (!blocks.length) { keep(await saveSession(s, { start: hhmm(Math.min(toMinutes(s.start) + delta, 24 * 60 - s.minutes)) })); moved++; continue; }
          const [b1, ...rest] = blocks;
          keep(await saveSession(s, b1));
          for (const extra of rest) keep(await saveSession(null, { ...s, id: undefined, ...extra }));
          rebooked++;
        }
        render();
        flash(`Shifted ${moved} block${moved === 1 ? '' : 's'}${rebooked ? `; ${rebooked} moved to the next open time` : ''}.`);
        return true;
      } catch (err) { console.error(err); render(); return fail('Some blocks didn\u2019t move. Please check the day and try again.'); }
    } });
}

// ---------- Hours (settings) ----------
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function openHours() {
  const t = (v) => el('input', { type: 'time', value: v, step: '900', required: true });
  const officeStart = t(WORK.office[0]); const officeEnd = t(WORK.office[1]);
  const days = DAY_NAMES.map((n, i) => el('label', { class: 'day-pick' }, el('input', { type: 'checkbox', value: String(i), checked: WORK.days.includes(i) }), el('span', { text: n })));
  const slotsBox = el('div', { class: 'slot-list' });
  const addSlot = (a = '13:00', b = '16:00') => {
    if (slotsBox.children.length >= 4) return;
    const row = el('div', { class: 'slot-row' }, t(a), el('span', { class: 'muted', text: 'to' }), t(b),
      el('button', { type: 'button', class: 'step-remove', 'aria-label': 'Remove slot', text: '\u00d7', onclick: () => row.remove() }));
    slotsBox.append(row);
  };
  WORK.windows.forEach(([a, b]) => addSlot(a, b));
  const maxBlock = el('select', {}, [[60, '1 h'], [90, '1 h 30 min'], [120, '2 h'], [180, '3 h'], [240, '4 h'], [720, 'No limit']].map(([v, l]) => el('option', { value: String(v), selected: v === WORK.maxBlock, text: l })));
  const defMin = el('select', {}, [[30, '30 min'], [60, '1 h'], [90, '1 h 30 min'], [120, '2 h']].map(([v, l]) => el('option', { value: String(v), selected: v === WORK.defaultMinutes, text: l })));
  const reset = el('button', { type: 'button', class: 'btn-link small', text: 'Reset to the defaults', onclick: () => {
    officeStart.value = DEFAULTS.office[0]; officeEnd.value = DEFAULTS.office[1];
    days.forEach((d) => { d.querySelector('input').checked = DEFAULTS.days.includes(Number(d.querySelector('input').value)); });
    slotsBox.replaceChildren(); DEFAULTS.windows.forEach(([a, b]) => addSlot(a, b));
    maxBlock.value = String(DEFAULTS.maxBlock); defMin.value = String(DEFAULTS.defaultMinutes);
  } });
  modal({ title: 'Hours', submitText: 'Save hours', secondary: reset,
    body: [
      el('p', { class: 'muted small', style: 'margin:0', text: 'Office hours are when you\u2019re around. Bookable slots are the focused blocks auto-scheduling fills with tasks. Changing these doesn\u2019t move anything already booked.' }),
      el('div', { class: 'dialog-field' }, el('span', { class: 'small', text: 'Office hours' }), el('div', { class: 'slot-row' }, officeStart, el('span', { class: 'muted', text: 'to' }), officeEnd)),
      el('div', { class: 'dialog-field' }, el('span', { class: 'small', text: 'Work days' }), el('div', { class: 'day-picks' }, days)),
      el('div', { class: 'dialog-field' }, el('span', { class: 'small', text: 'Bookable slots (up to 4)' }), slotsBox,
        el('button', { type: 'button', class: 'btn-link small', style: 'align-self:flex-start', text: 'Add a slot', onclick: () => addSlot() })),
      field('Longest block for one task in a day', maxBlock),
      field('Tasks with no hours get', defMin)],
    onSubmit: async (fail) => {
      const office = [officeStart.value, officeEnd.value];
      if (!office[0] || !office[1] || office[1] <= office[0]) return fail('Office hours need a start before the end.');
      const windows = [...slotsBox.children].map((r) => [...r.querySelectorAll('input')].map((i) => i.value)).sort((a, b) => a[0].localeCompare(b[0]));
      if (!windows.length) return fail('Add at least one bookable slot.');
      if (windows.some(([a, b]) => !a || !b || b <= a)) return fail('Each slot needs a start before its end.');
      if (windows.some((w, i) => i && w[0] < windows[i - 1][1])) return fail('Two slots overlap. Adjust them so they don\u2019t.');
      const dayList = days.map((d) => d.querySelector('input')).filter((i) => i.checked).map((i) => Number(i.value));
      if (!dayList.length) return fail('Pick at least one work day.');
      try {
        await saveWork({ days: dayList, windows, office, maxBlock: Number(maxBlock.value), defaultMinutes: Number(defMin.value) });
      } catch (err) { console.error(err); return fail('Couldn\u2019t save. Publish the latest database rules (see the README), then try again.'); }
      render(); flash('Hours saved.');
      return true;
    } });
}

function setUp() {
  document.getElementById('prev').addEventListener('click', () => move(-1));
  document.getElementById('next').addEventListener('click', () => move(1));
  document.getElementById('today').addEventListener('click', () => { anchor = new Date(); anchor.setHours(0, 0, 0, 0); render(); });
  document.querySelectorAll('.segmented button').forEach((b) => b.addEventListener('click', () => { view = b.dataset.view; render(); }));
  document.getElementById('cal-client').addEventListener('input', render);
  document.getElementById('show-due').addEventListener('input', render);
  document.getElementById('add').addEventListener('click', () => openForm({ date: isoDate(anchor < new Date() && view !== 'month' ? new Date() : anchor), start: '09:00', minutes: 120 }));
  document.getElementById('export').addEventListener('click', () => {
    const today = isoDate(new Date());
    const upcoming = visibleSessions().filter((s) => s.date >= today);
    if (!upcoming.length) { showMessage(message, 'No upcoming scheduled time to add.', 'error'); return; }
    downloadSchedule(upcoming, projects);
    showMessage(message, `Downloaded ${upcoming.length} block${upcoming.length === 1 ? '' : 's'} of scheduled time. Open the file to add them to your calendar app; importing again updates them.`, 'success');
  });
  document.getElementById('hours').addEventListener('click', openHours);
  document.getElementById('signout').addEventListener('click', signOutAndLeave);
}
