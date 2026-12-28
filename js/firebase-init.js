// Connects the portal to the MH Design Co. Firebase project.
// These values are not secret: they only say which Firebase project to use.
// Who can read or change data is controlled by firestore.rules.
import { initializeApp, getAuth, getFirestore, initializeAppCheck, ReCaptchaEnterpriseProvider, getAppCheckToken } from './vendor/firebase.js';

const firebaseConfig = {
  apiKey: 'AIzaSyB_VoM8v4-yimJ0Xfo1927658LUKstFs4I',
  authDomain: 'mhdc-client-portal.firebaseapp.com',
  projectId: 'mhdc-client-portal',
  storageBucket: 'mhdc-client-portal.firebasestorage.app',
  messagingSenderId: '27549052763',
  appId: '1:27549052763:web:a837c22312380b319fb47e'
};

// App Check: proves requests come from this website, not from a script elsewhere.
// Paste the Fraud Defense (reCAPTCHA Enterprise) key ID between the quotes to switch it on (see README).
// This key is public by design; there is no secret key for this provider.
const RECAPTCHA_SITE_KEY = '6LeRWlMuAAAAANPXDF6ewkhi8r2LagPtTkYnjyF5';

// Feedback email alerts: paste the Google Apps Script web app address between the quotes
// to switch them on (see README, "Feedback email alerts"). Leave empty to turn them off.
export const FEEDBACK_ALERT_URL = 'https://script.google.com/macros/s/AKfycbzuVruytHs_5-FVZxCl5hPjql1kfkI978ZizLEWlVxP2v3GPQAlXLCv2BdAKMiDgJY/exec';

export const app = initializeApp(firebaseConfig);
const appCheck = RECAPTCHA_SITE_KEY
  ? initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY), isTokenAutoRefreshEnabled: true })
  : null;

// The App Check proof for this page, passed to the feedback alert script so it can
// read the database once App Check is enforced. Empty when App Check is off.
export async function appCheckToken() {
  if (!appCheck) return '';
  try { return (await getAppCheckToken(appCheck)).token; } catch (err) { return ''; }
}
export const auth = getAuth(app);
export const db = getFirestore(app);
