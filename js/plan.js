// Quoted hours per asset, and how they compare with scheduled and tracked time.
// Quotes are studio-only: stored with the asset's notes in /jobDetails/{projectId}.specs[assetId].hours.

// Hourly jobs get time "allotted" to each task; flat-rate jobs have hours "quoted".
export function planWord(project) { return project && project.billing === 'hourly' ? 'allotted' : 'quoted'; }

export function quoteOf(details, projectId, assetId) {
  const spec = ((details[projectId] || {}).specs || {})[assetId];
  const h = Number(spec && spec.hours);
  return h > 0 ? h : 0;
}

// Specs with one asset's hours or notes changed, dropping entries that end up empty.
export function withSpec(specs, assetId, changes) {
  const next = { ...(specs || {}) };
  const entry = { ...(next[assetId] || {}), ...changes };
  if (!entry.notes) delete entry.notes;
  if (!(Number(entry.hours) > 0)) delete entry.hours;
  if (Object.keys(entry).length) next[assetId] = entry; else delete next[assetId];
  return next;
}

export function scheduledMin(sessions, projectId, assetId, exceptId = '') {
  return sessions.filter((s) => s.projectId === projectId && (assetId === undefined || (s.assetId || '') === assetId) && s.id !== exceptId)
    .reduce((n, s) => n + (s.minutes || 0), 0);
}

export function hrs(hours) {
  const r = Math.round(hours * 100) / 100;
  return `${Number.isInteger(r) ? r : r.toFixed(2).replace(/0$/, '')} h`;
}

// "1.5 h quoted · 1 h scheduled · 0.5 h left to schedule"
export function scheduleHint(quoted, schedMin) {
  if (!quoted) return '';
  const left = quoted * 60 - schedMin;
  return [`${hrs(quoted)} quoted`, schedMin ? `${hrs(schedMin / 60)} scheduled` : 'nothing scheduled yet',
    left > 0 ? `${hrs(left / 60)} left to schedule` : left < 0 ? `${hrs(-left / 60)} more than quoted` : 'fully scheduled'].join(' \u00b7 ');
}

// The length to suggest for a new block: what's left, rounded to 15 minutes, at most 8 hours.
export function suggestedMinutes(quoted, schedMin) {
  const left = Math.round((quoted * 60 - schedMin) / 15) * 15;
  return left > 0 ? Math.min(left, 480) : 0;
}

// Assets that still have quoted hours to schedule, soonest due first.
export function toSchedule(projects, details, sessions) {
  const out = [];
  for (const p of projects) {
    for (const a of p.assets || []) {
      if (a.status === 'Done') continue;
      const quoted = quoteOf(details, p.id, a.id);
      if (!quoted) continue;
      const sched = scheduledMin(sessions, p.id, a.id);
      const left = quoted * 60 - sched;
      if (left >= 15) out.push({ p, a, quoted, sched, left });
    }
  }
  return out.sort((x, y) => (x.a.due || '9999').localeCompare(y.a.due || '9999'));
}


// ---------- Tasks ----------
// A job holds tasks (stored as project.groups: [{ id, name, done }]) and each task holds assets
// (asset.groupId). Allotted or quoted hours for a task live in /jobDetails/{projectId}.groups[taskId].hours.
// Assets with no task stand on their own and keep their own hours in specs.
export const tasksOf = (p) => (p && p.groups) || [];
export const assetsIn = (p, taskId) => ((p && p.assets) || []).filter((a) => (a.groupId || '') === taskId);

export function taskDone(p, t) {
  const list = assetsIn(p, t.id);
  return !!t.done || (list.length > 0 && list.every((a) => a.status === 'Done'));
}

// The task's own hours, or (for older jobs) the hours of its assets added up.
export function taskHours(details, p, taskId) {
  const own = Number((((details[p.id] || {}).groups || {})[taskId] || {}).hours);
  if (own > 0) return own;
  return assetsIn(p, taskId).reduce((n, a) => n + quoteOf(details, p.id, a.id), 0);
}

// Task entries in jobDetails.groups with hours or notes changed; empty entries removed.
// Both are studio-only: clients can't read /jobDetails.
export function withTaskHours(groups, taskId, hours) { return withTask(groups, taskId, { hours }); }
export function withTask(groups, taskId, changes) {
  const next = { ...(groups || {}) };
  const entry = { ...(next[taskId] || {}), ...changes };
  if (!(Number(entry.hours) > 0)) delete entry.hours;
  if (!entry.notes) delete entry.notes;
  if (Object.keys(entry).length) next[taskId] = entry; else delete next[taskId];
  return next;
}

// Which task a scheduled block or time entry belongs to: its own taskId, or the task of its asset.
export function taskIdOf(p, x) {
  if (x.taskId) return x.taskId;
  const a = ((p && p.assets) || []).find((y) => y.id === x.assetId);
  return a ? a.groupId || '' : '';
}

// Picker values: "t:<task id>", "a:<asset id>" or "" for the whole job.
export function itemKey(x) { return x && x.taskId ? `t:${x.taskId}` : x && x.assetId ? `a:${x.assetId}` : ''; }
export function fromKey(key) {
  const k = String(key || '');
  if (k.startsWith('t:')) return { taskId: k.slice(2), assetId: '' };
  if (k.startsWith('a:')) return { taskId: '', assetId: k.slice(2) };
  return { taskId: '', assetId: '' };
}

// Does this block/entry count toward the item? A task counts its own entries and its assets' entries.
export function belongsTo(p, x, key) {
  const { taskId, assetId } = fromKey(key);
  if (taskId) return taskIdOf(p, x) === taskId;
  // A task counts its own entries, including ones saved before it was converted from an old heading (same id).
  if (assetId) return x.assetId === assetId || (!x.assetId && x.taskId === assetId);
  return true;
}

// The name to show for a block or entry: "Task", "Asset", or "Task · Asset".
export function itemName(p, x) {
  if (!p || !x) return '';
  const t = x.taskId ? tasksOf(p).find((y) => y.id === x.taskId) : null;
  const a = (p.assets || []).find((y) => y.id === (x.assetId || (!t && x.taskId) || '\u0000'));
  return [t && t.name, a && a.name].filter(Boolean).join(' \u00b7 ');
}

// Options for "what is this time for": whole job, then each unfinished task, grouped by section.
// (Tasks are stored as asset documents; sections are project.groups.)
export function workOptions(el, p, selectedKey = '') {
  const opts = [el('option', { value: '', text: 'Whole project' })];
  const opt = (value, text) => el('option', { value, selected: value === selectedKey, text });
  const sections = tasksOf(p);
  const items = ((p && p.assets) || []).filter((a) => a.status !== 'Done' || `a:${a.id}` === selectedKey);
  const inSection = (a, sid) => (a.groupId || '') === sid;
  const loose = items.filter((a) => !sections.some((s) => inSection(a, s.id)));
  if (loose.length) opts.push(el('optgroup', { label: 'Tasks' }, loose.map((a) => opt(`a:${a.id}`, a.name))));
  for (const s of sections) {
    const list = items.filter((a) => inSection(a, s.id));
    if (list.length) opts.push(el('optgroup', { label: s.name }, list.map((a) => opt(`a:${a.id}`, a.name))));
  }
  // An entry saved against an older heading-style task keeps its label.
  if (selectedKey.startsWith('t:')) { const t = sections.find((x) => `t:${x.id}` === selectedKey); if (t) opts.push(opt(selectedKey, t.name)); }
  return opts;
}

// Everything in a job that carries hours: its tasks.
export function planItems(details, p) {
  return (p.assets || []).map((a) => ({ key: `a:${a.id}`, name: a.name, quoted: quoteOf(details, p.id, a.id), done: a.status === 'Done', due: dueOf(p, a) }));
}
// A task's job (its section), and the dates it inherits: the task's own due date, else its
// job's, else the project's. A job can also have a start date (from a confirmed request).
export function jobOf(p, a) { return (p.groups || []).find((g) => g.id === a.groupId && g.section) || null; }
export function dueOf(p, a) { const j = jobOf(p, a); return a.due || (j && j.due) || p.due || ''; }
export function startOf(p, a) { const j = jobOf(p, a); return (j && j.start) || ''; }

// ---------- Steps ----------
export const DEFAULT_STEPS = ['Research', 'Design', 'Proofing', 'Revisions', 'Finalize', 'Deliver'];

// A task's status after its steps change: all ticked is Done; starting moves To do to In progress.
// "Waiting on client" and "In progress" are left as you set them.
export function statusFromSteps(steps, current) {
  if (!steps || !steps.length) return current;
  const n = steps.filter((x) => x.done).length;
  if (n === steps.length) return 'Done';
  if (current === 'Done' || current === 'To do') return n ? 'In progress' : 'To do';
  return current;
}

// Quoted/allotted hours, scheduled minutes and seconds spent for one item.
export function planOf({ details, sessions, entries, elapsed }, p, key, exceptId = '') {
  const { taskId, assetId } = fromKey(key);
  const quoted = taskId ? taskHours(details, p, taskId) : quoteOf(details, p.id, assetId);
  const mineS = sessions.filter((s) => s.projectId === p.id && s.id !== exceptId && belongsTo(p, s, key));
  const mineE = (entries || []).filter((e) => e.projectId === p.id && belongsTo(p, e, key));
  return {
    quoted,
    scheduled: mineS.reduce((n, s) => n + (s.minutes || 0), 0),
    spent: elapsed ? mineE.reduce((n, e) => n + elapsed(e), 0) : 0,
    timing: mineE.some((e) => e.running)
  };
}

// Tasks and stand-alone assets that still have hours to put on the calendar, soonest due first.
export function toScheduleItems(projects, details, sessions) {
  const out = [];
  for (const p of projects) {
    for (const it of planItems(details, p)) {
      if (it.done) continue;
      // A task with no hours still needs a slot: count it as one hour.
      const quoted = it.quoted || 1;
      const sched = planOf({ details, sessions }, p, it.key).scheduled;
      const left = quoted * 60 - sched;
      if (left >= 15) out.push({ p, ...it, quoted, sched, left });
    }
  }
  return out.sort((x, y) => (x.due || '9999').localeCompare(y.due || '9999'));
}
