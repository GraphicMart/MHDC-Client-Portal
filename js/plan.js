// Quoted hours per asset, and how they compare with scheduled and tracked time.
// Quotes are studio-only: stored with the asset's notes in /jobDetails/{projectId}.specs[assetId].hours.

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

