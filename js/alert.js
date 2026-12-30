// Tells the studio's Google Apps Script that a client sent feedback. The script checks the
// sign-in token and reads the feedback itself, so this message can't be used to fake one.
import { FEEDBACK_ALERT_URL, appCheckToken } from './firebase-init.js';

export async function sendAlert(user, projectId, feedbackId) {
  if (!FEEDBACK_ALERT_URL) return;
  try {
    const [idToken, appCheck] = await Promise.all([user.getIdToken(), appCheckToken()]);
    await fetch(FEEDBACK_ALERT_URL, {
      method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ idToken, appCheck, projectId, feedbackId })
    });
  } catch (err) {
    console.warn('Feedback alert not sent', err); // the feedback itself is already saved
  }
}

// Same script, for a client's work request. The script reads the request itself, as that client.
export async function sendRequestAlert(user, requestId) {
  if (!FEEDBACK_ALERT_URL) return;
  try {
    const [idToken, appCheck] = await Promise.all([user.getIdToken(), appCheckToken()]);
    await fetch(FEEDBACK_ALERT_URL, {
      method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ idToken, appCheck, requestId })
    });
  } catch (err) {
    console.warn('Request alert not sent', err); // the request itself is already saved
  }
}
