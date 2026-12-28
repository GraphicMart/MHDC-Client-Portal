// Connects the portal to the MH Design Co. Firebase project.
// These values are not secret: they only say which Firebase project to use.
// Who can read or change data is controlled by firestore.rules.
import { initializeApp, getAuth, getFirestore } from './vendor/firebase.js';

const firebaseConfig = {
  apiKey: 'AIzaSyB_VoM8v4-yimJ0Xfo1927658LUKstFs4I',
  authDomain: 'mhdc-client-portal.firebaseapp.com',
  projectId: 'mhdc-client-portal',
  storageBucket: 'mhdc-client-portal.firebasestorage.app',
  messagingSenderId: '27549052763',
  appId: '1:27549052763:web:a837c22312380b319fb47e'
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
