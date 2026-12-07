import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync } from 'node:fs';

export function localMode() {
  return process.env.MEDIAHUB_LOCAL === '1' && !process.env.NETLIFY;
}
export function firebase() {
  const local = localMode();
  if (!local && (process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST)) {
    throw new Error('Unexpected emulator environment');
  }
  if (local && (process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
      process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080')) throw new Error('Local emulators required');
  let app = getApps()[0];
  if (!app) {
    const projectId = local ? 'demo-mediahub' : 'mediahub-35e06';
    const options = { projectId };
    if (!local) {
      const { FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY, GOOGLE_APPLICATION_CREDENTIALS } = process.env;
      if (FIREBASE_CLIENT_EMAIL || FIREBASE_PRIVATE_KEY || !GOOGLE_APPLICATION_CREDENTIALS) {
        options.credential = cert({ projectId, clientEmail: FIREBASE_CLIENT_EMAIL,
          privateKey: FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n') });
      } else {
        const account = JSON.parse(readFileSync(GOOGLE_APPLICATION_CREDENTIALS, 'utf8').replace(/^\uFEFF/, ''));
        if (account.type !== 'service_account' || account.project_id !== projectId) throw new Error('Incorrect service account project');
        options.credential = cert({ projectId, clientEmail: account.client_email, privateKey: account.private_key });
      }
    }
    app = initializeApp(options);
  }
  return { auth: getAuth(app), db: getFirestore(app) };
}
export function clientConfig() {
  if (localMode()) return { projectId: 'demo-mediahub', apiKey: 'demo-mediahub', authDomain: 'demo-mediahub.firebaseapp.com',
    emulator: 'http://127.0.0.1:9099' };
  const { FIREBASE_WEB_API_KEY: apiKey, FIREBASE_AUTH_DOMAIN: authDomain, FIREBASE_APP_ID: appId } = process.env;
  if (!apiKey || !authDomain || !appId) throw new Error('Missing Firebase web configuration');
  return { projectId: 'mediahub-35e06', apiKey, authDomain, appId };
}
