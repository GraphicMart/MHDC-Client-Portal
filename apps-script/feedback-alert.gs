/**
 * MH Design Co. client portal: feedback and request email alerts.
 * Version 5 (adds client requests: a new project, or a new job in a current project).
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
  return String(field.stringValue !== undefined ? field.stringValue : field.integerValue !== undefined ? field.integerValue : '');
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
