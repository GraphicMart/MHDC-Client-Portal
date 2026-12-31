/**
 * MH Design Co. client portal: feedback, request and confirmation emails.
 * Version 7 (emails the client when you send dates to confirm, approve a request, or decline
 * it; emails you when they send a request, accept dates or ask for a change).
 *
 * Paste this whole file into a new Google Apps Script project (script.google.com),
 * signed in with the studio's Google account, then deploy it as a web app
 * (Execute as: Me, Who has access: Anyone). See README, "Feedback email alerts".
 *
 * Alerts go to the Google account that owns the script. Nothing to fill in.
 *
 * How it stays safe even though the address is public:
 *  - it only acts on a real, current portal sign-in (checked with Google),
 *  - it reads the feedback from the database itself, using the client's own sign-in,
 *    so it can only see what the database rules let that client see,
 *  - the feedback or request must have been sent by that same client,
 *  - an email to a client can only be sent by a portal admin, only to the email already on
 *    that request, and only when the request really is in that state (sent for confirmation,
 *    approved, or declined), once per change,
 *  - each item alerts once, and each client at most 10 times an hour.
 *  - with App Check on, database reads also need the proof from the portal page.
 */

const FIREBASE_API_KEY = 'AIzaSyB_VoM8v4-yimJ0Xfo1927658LUKstFs4I'; // public web key, same as the portal's
const PROJECT_ID = 'mhdc-client-portal';
const PORTAL = 'https://portal.mhdesignco.ca';

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const idToken = String(body.idToken || '');
    const projectId = String(body.projectId || '');
    const feedbackId = String(body.feedbackId || '');
    const requestId = String(body.requestId || '');
    const appCheck = String(body.appCheck || '').slice(0, 4000);
    console.log(appCheck ? 'App Check proof: received' : 'App Check proof: MISSING (alerts will stop if App Check is enforced)');
    const isRequest = /^[A-Za-z0-9_-]{1,64}$/.test(requestId);
    const kind = String(body.kind || '');
    if (!idToken || (!isRequest && (!/^[A-Za-z0-9_-]{1,64}$/.test(projectId) || !/^[A-Za-z0-9_-]{1,64}$/.test(feedbackId)))) return reply('bad request');

    // 1. Who is this? Google confirms the sign-in token.
    const lookup = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FIREBASE_API_KEY, {
      method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: idToken }), muteHttpExceptions: true
    });
    if (lookup.getResponseCode() !== 200) return reply('not signed in');
    const account = (JSON.parse(lookup.getContentText()).users || [])[0];
    if (!account || !account.emailVerified || !account.email) return reply('not verified');
    const email = account.email.toLowerCase();

    // 2. Limit alerts.
    const cache = CacheService.getScriptCache();
    if (isRequest && (kind === 'proposal' || kind === 'approved' || kind === 'declined')) return clientEmail(kind, requestId, account.localId, email, idToken, appCheck, cache);
    if (isRequest && kind === 'response') return responseAlert(requestId, email, idToken, appCheck, cache);
    if (isRequest) return requestAlert(requestId, email, idToken, appCheck, cache);
    if (cache.get('fb:' + feedbackId)) return reply('already sent');
    const countKey = 'n:' + email;
    const count = Number(cache.get(countKey) || 0);
    if (count >= 10) return reply('too many');

    // 3. Read the feedback and project as that client (the database rules apply).
    const feedback = readDoc('projects/' + projectId + '/feedback/' + feedbackId, idToken, appCheck);
    if (!feedback || value(feedback.author) !== 'client' || value(feedback.authorEmail) !== email) return reply('not found');
    const project = readDoc('projects/' + projectId, idToken, appCheck);
    const title = project ? value(project.title) : 'a project';
    const client = project ? value(project.clientName) : '';
    let about = '';
    const assetId = value(feedback.assetId);
    if (assetId) {
      const asset = readDoc('projects/' + projectId + '/assets/' + assetId, idToken, appCheck);
      if (asset) about = value(asset.name);
    }

    cache.put('fb:' + feedbackId, '1', 21600);
    cache.put(countKey, String(count + 1), 3600);

    // 4. Email the studio (plain text only).
    const who = value(feedback.authorName) || email;
    MailApp.sendEmail({
      to: Session.getEffectiveUser().getEmail(),
      replyTo: email,
      name: 'MH Design Co. Portal',
      subject: 'New feedback: ' + title + (client ? ' (' + client + ')' : ''),
      body: who + ' sent feedback' + (about ? ' about "' + about + '"' : '') + ' on ' + title + ':\n\n'
        + value(feedback.text) + '\n\n'
        + 'Open the feedback log: ' + PORTAL + '/feedback.html?project=' + encodeURIComponent(projectId) + '\n'
        + 'Replying to this email goes straight to ' + email + '.'
        + (appCheck ? '' : '\n\n---\nNote for the studio: this alert arrived without App Check proof. '
          + 'If App Check is enforced on the database, alerts will stop. Ask Claude to check the portal.')
    });
    return reply('sent');
  } catch (err) {
    console.error(err);
    return reply('error');
  }
}

// A client's request: read it as that client, check it's theirs and new, then email the studio.
function requestAlert(requestId, email, idToken, appCheck, cache) {
  if (cache.get('rq:' + requestId)) return reply('already sent');
  const countKey = 'n:' + email;
  const count = Number(cache.get(countKey) || 0);
  if (count >= 10) return reply('too many');
  const request = readDoc('requests/' + requestId, idToken, appCheck);
  if (!request || value(request.clientEmail) !== email || value(request.status) !== 'new') return reply('not found');
  const projectId = value(request.projectId);
  const project = projectId ? readDoc('projects/' + projectId, idToken, appCheck) : null;
  const projectTitle = project ? value(project.title) : '';
  const client = readDoc('clients/' + value(request.clientId), idToken, appCheck);
  const clientName = client ? value(client.name) : '';
  cache.put('rq:' + requestId, '1', 21600);
  cache.put(countKey, String(count + 1), 3600);
  const what = projectId ? 'a new job' + (projectTitle ? ' for ' + projectTitle : '') : 'a new project';
  const who = value(request.authorName) || email;
  const neededBy = value(request.neededBy);
  MailApp.sendEmail({
    to: Session.getEffectiveUser().getEmail(),
    replyTo: email,
    name: 'MH Design Co. Portal',
    subject: 'New request: ' + value(request.title) + (clientName ? ' (' + clientName + ')' : ''),
    body: who + (clientName ? ' from ' + clientName : '') + ' is requesting ' + what + ':\n\n'
      + value(request.title) + '\n'
      + (neededBy ? 'Needed by: ' + neededBy + '\n' : '')
      + (value(request.details) ? '\n' + value(request.details) + '\n' : '')
      + '\nReview it (approve or decline) on your dashboard: ' + PORTAL + '/admin.html\n'
      + 'Nothing is scheduled until you approve it and add tasks.\n'
      + 'Replying to this email goes straight to ' + email + '.'
      + (appCheck ? '' : '\n\n---\nNote for the studio: this alert arrived without App Check proof. '
        + 'If App Check is enforced on the database, alerts will stop. Ask Claude to check the portal.')
  });
  return reply('sent');
}

// The studio sent dates to confirm, approved a request, or declined it: email the client.
function clientEmail(kind, requestId, uid, email, idToken, appCheck, cache) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(uid || ''))) return reply('bad request');
  // Only a portal admin (admins/{uid}, readable only by that user) can trigger this.
  if (!readDoc('admins/' + uid, idToken, appCheck)) return reply('not admin');
  const countKey = 'n:' + email;
  const count = Number(cache.get(countKey) || 0);
  if (count >= 30) return reply('too many');
  const request = readDoc('requests/' + requestId, idToken, appCheck);
  const need = { proposal: 'proposed', approved: 'accepted', declined: 'declined' }[kind];
  if (!request || value(request.status) !== need) return reply('not found');
  const onceKey = 'ce:' + kind + ':' + requestId + ':' + value(kind === 'proposal' ? request.proposedAt : request.updatedAt);
  if (cache.get(onceKey)) return reply('already sent');
  const to = value(request.clientEmail);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return reply('no client email');
  const title = value(request.title);
  const first = (value(request.authorName) || '').split(' ')[0];
  const hello = first ? 'Hi ' + first + ',\n\n' : 'Hi,\n\n';
  const sign = '\n\nThanks,\nMH Design Co.';
  const portal = PORTAL + '/client.html';
  let subject = ''; let body = '';
  if (kind === 'proposal') {
    const projectId = value(request.projectId);
    const project = projectId ? readDoc('projects/' + projectId, idToken, appCheck) : null;
    const what = projectId ? 'a new job for ' + (project ? value(project.title) : 'your project') : 'a new project';
    const start = value(request.proposedStart);
    const note = value(request.proposedNote);
    const asked = value(request.neededBy);
    const moved = asked && asked !== value(request.proposedDue);
    subject = 'Please confirm: ' + title;
    body = hello + 'Thanks for your request. Here\u2019s the plan for "' + title + '" (' + what + '):\n\n'
      + 'Due: ' + niceDate(value(request.proposedDue)) + (moved ? ' (you asked for ' + niceDate(asked) + ')' : '') + '\n'
      + (start ? 'Starting: ' + niceDate(start) + '\n' : '')
      + (note ? '\n' + note + '\n' : '')
      + '\nPlease accept it, or ask for a change, in your portal:\n' + portal + sign;
  } else if (kind === 'approved') {
    const projectId = value(request.resultProjectId);
    const project = projectId ? readDoc('projects/' + projectId, idToken, appCheck) : null;
    const jobId = value(request.resultJobId);
    const job = project && jobId ? groupOf(project, jobId) : null;
    const due = job ? job.due : project ? value(project.due) : '';
    const where = jobId ? 'It\u2019s now a job in ' + (project ? value(project.title) : 'your project') : 'It\u2019s now a project in your portal';
    subject = 'Approved: ' + title;
    body = hello + 'Good news: your request "' + title + '" is approved. ' + where + (due ? ', due ' + niceDate(due) : '') + '.\n\n'
      + 'You can follow its progress in your portal:\n' + portal + sign;
  } else {
    const note = value(request.reply);
    subject = 'About your request: ' + title;
    body = hello + 'Thanks for your request "' + title + '". We won\u2019t be going ahead with it right now.\n'
      + (note ? '\n' + note + '\n' : '')
      + '\nIf you\u2019d like to talk it over, just reply to this email.' + sign;
  }
  cache.put(onceKey, '1', 21600);
  cache.put(countKey, String(count + 1), 3600);
  MailApp.sendEmail({ to: to, replyTo: Session.getEffectiveUser().getEmail(), name: 'MH Design Co.', subject: subject, body: body });
  return reply('sent');
}

// A job (an entry of the project's groups list) by id, from the database's raw format.
function groupOf(project, id) {
  const list = (project.groups && project.groups.arrayValue && project.groups.arrayValue.values) || [];
  for (const item of list) {
    const f = (item.mapValue && item.mapValue.fields) || {};
    if (value(f.id) === id) return { name: value(f.name), due: value(f.due), start: value(f.start) };
  }
  return null;
}

// The client accepted a proposal or asked for a change: email the studio.
function responseAlert(requestId, email, idToken, appCheck, cache) {
  const countKey = 'n:' + email;
  const count = Number(cache.get(countKey) || 0);
  if (count >= 10) return reply('too many');
  const request = readDoc('requests/' + requestId, idToken, appCheck);
  const status = request ? value(request.status) : '';
  if (!request || value(request.clientEmail) !== email || (status !== 'agreed' && status !== 'changes')) return reply('not found');
  const onceKey = 'rs:' + requestId + ':' + value(request.respondedAt);
  if (cache.get(onceKey)) return reply('already sent');
  const client = readDoc('clients/' + value(request.clientId), idToken, appCheck);
  const clientName = client ? value(client.name) : '';
  const who = value(request.authorName) || email;
  cache.put(onceKey, '1', 21600);
  cache.put(countKey, String(count + 1), 3600);
  const agreed = status === 'agreed';
  MailApp.sendEmail({
    to: Session.getEffectiveUser().getEmail(),
    replyTo: email,
    name: 'MH Design Co. Portal',
    subject: (agreed ? 'Accepted: ' : 'Change asked: ') + value(request.title) + (clientName ? ' (' + clientName + ')' : ''),
    body: agreed
      ? who + ' accepted "' + value(request.title) + '", due ' + niceDate(value(request.proposedDue)) + '.\n\n'
        + 'It\u2019s set up automatically the next time you open your dashboard: ' + PORTAL + '/admin.html\n'
        + 'Add its tasks when you\u2019re ready.'
      : who + ' asked for a change to "' + value(request.title) + '" (you proposed due ' + niceDate(value(request.proposedDue)) + '):\n\n'
        + value(request.clientNote) + '\n\n'
        + 'Send new dates from your dashboard: ' + PORTAL + '/admin.html\n'
        + 'Replying to this email goes straight to ' + email + '.'
  });
  return reply('sent');
}

function niceDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return iso || '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return months[Number(m[2]) - 1] + ' ' + Number(m[3]) + ', ' + m[1];
}

function readDoc(path, idToken, appCheck) {
  // The App Check proof comes from the client's page, so reads still work once
  // App Check is enforced on the database.
  const headers = { Authorization: 'Bearer ' + idToken };
  if (appCheck) headers['X-Firebase-AppCheck'] = appCheck;
  const res = UrlFetchApp.fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT_ID + '/databases/(default)/documents/' + path, {
    headers: headers, muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) return null;
  return JSON.parse(res.getContentText()).fields || {};
}

function value(field) {
  if (!field) return '';
  return String(field.stringValue !== undefined ? field.stringValue : field.integerValue !== undefined ? field.integerValue
    : field.timestampValue !== undefined ? field.timestampValue : '');
}

function reply(text) {
  return ContentService.createTextOutput(text);
}

/** Run this once from the editor to give the script permission to send email. */
function authorize() {
  MailApp.getRemainingDailyQuota();
  UrlFetchApp.fetch('https://www.google.com', { muteHttpExceptions: true });
  CacheService.getScriptCache();
  console.log('Ready. Alerts will go to ' + Session.getEffectiveUser().getEmail());
}
