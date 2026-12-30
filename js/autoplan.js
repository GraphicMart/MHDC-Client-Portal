// Auto-scheduling: books a task's hours into open work time on the calendar.
// Runs in the browser when you add a task (no server needed on the free plan).
import { saveSession, isoDate, toMinutes, timeLabel, parseDate } from './schedule.js';
import { quoteOf, planOf } from './plan.js';
import { db } from './firebase-init.js';
import { doc, deleteDoc } from './vendor/firebase.js';

// Bookable time. Office hours are 9–5; 9–10 and 4–5 stay free for email, calls and admin.
export const WORK = {
  days: [1, 2, 3, 4, 5],                          // Monday to Friday
  windows: [['10:00', '12:00'], ['13:00', '16:00']], // lunch 12–1
  maxBlock: 120,   // longest block for one task on one day
  minBlock: 30,    // don't book slivers shorter than this (unless that's all that's left)
  defaultMinutes: 60, // a task with no hours gets one hour
  horizonDays: 365
};

const pad = (n) => String(n).padStart(2, '0');

// BC statutory holidays (plus Boxing Day), so nothing gets booked on a day off.
function nthMonday(y, m, n) { const d = new Date(y, m, 1); d.setDate(1 + ((8 - d.getDay()) % 7) + (n - 1) * 7); return d; }
function easter(y) { // Anonymous Gregorian algorithm
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return new Date(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1);
}
const holidayCache = {};
export function holidays(y) {
  if (holidayCache[y]) return holidayCache[y];
  const gf = easter(y); gf.setDate(gf.getDate() - 2);
  const may25 = new Date(y, 4, 25); const victoria = new Date(y, 4, 25 - (((may25.getDay() + 6) % 7) || 7));
  const list = [new Date(y, 0, 1), nthMonday(y, 1, 3), gf, victoria, new Date(y, 6, 1), nthMonday(y, 7, 1), nthMonday(y, 8, 1),
    new Date(y, 8, 30), nthMonday(y, 9, 2), new Date(y, 10, 11), new Date(y, 11, 25), new Date(y, 11, 26)];
  return (holidayCache[y] = new Set(list.map(isoDate)));
}
export const isHoliday = (d) => holidays(d.getFullYear()).has(isoDate(d));
const hhmm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

// Planned minutes for a task: its hours, or the default hour.
export function plannedMinutes(details, p, a) {
  const q = quoteOf(details, p.id, a.id);
  return q ? Math.round(q * 60) : WORK.defaultMinutes;
}

// Free intervals [start, end] (minutes from midnight) on one date, inside the work windows.
function freeOn(date, sessions, earliest = 0) {
  const busy = sessions.filter((s) => s.date === date).map((s) => [toMinutes(s.start), toMinutes(s.start) + s.minutes]).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const [ws, we] of WORK.windows) {
    let cur = Math.max(toMinutes(ws), earliest);
    const end = toMinutes(we);
    for (const [bs, be] of busy) {
      if (be <= cur || bs >= end) continue;
      if (bs > cur) out.push([cur, Math.min(bs, end)]);
      cur = Math.max(cur, be);
    }
    if (end > cur) out.push([cur, end]);
  }
  return out;
}

// Where `minutes` of work would go: one block per day, oldest free slot first.
// `sessions` is every booked block (any job) so nothing double-books; blocks for this task mark its days as taken.
export function findBlocks(sessions, minutes, { projectId, assetId, from = new Date() } = {}) {
  const blocks = [];
  let left = minutes;
  const day = new Date(from); day.setHours(0, 0, 0, 0);
  const todayIso = isoDate(new Date(from));
  const nowMin = Math.ceil((from.getHours() * 60 + from.getMinutes()) / 15) * 15;
  const taskDays = new Set(sessions.filter((s) => s.projectId === projectId && s.assetId === assetId).map((s) => s.date));
  for (let i = 0; i < WORK.horizonDays && left > 0; i++, day.setDate(day.getDate() + 1)) {
    if (!WORK.days.includes(day.getDay())) continue;
    const date = isoDate(day);
    if (taskDays.has(date)) continue;
    if (isHoliday(day)) continue;
    const want = Math.min(left, WORK.maxBlock);
    // Prefer the first slot that fits the whole block; otherwise the roomiest one that's worth booking.
    const free = freeOn(date, sessions, date === todayIso ? nowMin : 0);
    const slot = free.find(([s, e]) => e - s >= want)
      || free.filter(([s, e]) => e - s >= Math.min(want, WORK.minBlock)).sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]))[0];
    if (!slot) continue;
    const len = Math.floor(Math.min(want, slot[1] - slot[0]) / 15) * 15;
    if (len < 15) continue;
    blocks.push({ date, start: hhmm(slot[0]), minutes: len });
    left -= len;
  }
  return blocks;
}

// Book the unscheduled part of each task (soonest due first). Adds the new blocks to `sessions`.
// Returns [{ p, a, blocks, late }] where late = minutes landing after the task's due date.
export async function autoBook(items, { details, sessions, from = new Date() }) {
  const sorted = [...items].sort((x, y) => (x.a.due || x.p.due || '9999').localeCompare(y.a.due || y.p.due || '9999'));
  const results = [];
  for (const { p, a } of sorted) {
    const scheduled = planOf({ details, sessions }, p, `a:${a.id}`).scheduled;
    const need = plannedMinutes(details, p, a) - scheduled;
    if (need < 15) continue;
    const blocks = findBlocks(sessions, need, { projectId: p.id, assetId: a.id, from });
    const saved = [];
    for (const b of blocks) {
      const s = await saveSession(null, { projectId: p.id, assetId: a.id, date: b.date, start: b.start, minutes: b.minutes, note: '', auto: true });
      sessions.push(s); saved.push(s);
    }
    const due = a.due || p.due || '';
    const late = due ? saved.filter((s) => s.date > due).reduce((n, s) => n + s.minutes, 0) : 0;
    results.push({ p, a, blocks: saved, late, short: need - saved.reduce((n, s) => n + s.minutes, 0) });
  }
  return results;
}

// Free the future auto-booked time of a task that's done or deleted. Past blocks stay as a record.
export async function releaseFuture(sessions, projectId, assetId, now = new Date()) {
  const today = isoDate(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const future = sessions.filter((s) => s.auto && !s.done && s.projectId === projectId && s.assetId === assetId
    && (s.date > today || (s.date === today && toMinutes(s.start) >= nowMin)));
  for (const s of future) await deleteDoc(doc(db, 'schedule', s.id));
  const ids = new Set(future.map((s) => s.id));
  for (let i = sessions.length - 1; i >= 0; i--) if (ids.has(sessions[i].id)) sessions.splice(i, 1);
  return future.length;
}

// A block that ended in the past, isn't ticked done, and whose task isn't finished.
export function isMissed(s, projects, now = new Date()) {
  if (s.done) return false;
  const end = parseDate(s.date); end.setMinutes(toMinutes(s.start) + s.minutes);
  if (end > now) return false;
  const p = projects.find((x) => x.id === s.projectId);
  const a = p && s.assetId ? (p.assets || []).find((x) => x.id === s.assetId) : null;
  return !(a && a.status === 'Done');
}

// "Mon, Jan 4, 10 a.m." for messages.
export function blockLabel(b) {
  return `${parseDate(b.date).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })}, ${timeLabel(b.start)}`;
}
