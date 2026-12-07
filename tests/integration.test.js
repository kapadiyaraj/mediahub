import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, reauthenticateWithCredential,
  EmailAuthProvider, signInWithCredential, GoogleAuthProvider, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator, getDoc, setDoc, doc } from 'firebase/firestore';
import { firebase } from '../lib/firebase.js';
import handle from '../netlify/functions/mediahub.js';
import { notifyLogin } from '../lib/mail.js';
import { libraryAction } from '../lib/library.js';

process.env.MEDIAHUB_LOCAL = '1';
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
const config = { projectId: 'demo-mediahub', apiKey: 'demo-mediahub' };

function client() {
  const app = initializeApp(config, randomUUID());
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  return { app, auth };
}

const password = 'Local-test-password!';
const email = () => 'test-' + randomUUID() + '@example.test';
const video = { url: 'https://youtu.be/ABCDEFGHIJK', title: 'New video', category: 'Cooking' };

async function call(action, user, data = {}, vaultToken) {
  const headers = { 'Content-Type': 'application/json' };
  if (user) headers.Authorization = 'Bearer ' + await user.getIdToken();
  if (vaultToken) headers['X-MediaHub-Vault'] = vaultToken;
  const response = await handle(new Request('http://localhost/api/' + action,
    { method: 'POST', headers, body: JSON.stringify(data) }));
  return { code: response.status, data: await response.json() };
}

async function ok(...args) {
  const result = await call(...args);
  assert.equal(result.code, 200, JSON.stringify(result.data));
  return result.data;
}

test('Returning email account opens its original reels directly without migrating or blocking', async t => {
  const { app, auth } = client();
  const { auth: admin, db } = firebase();
  const address = email();
  const account = await admin.createUser({ email: address, password });
  const owner = db.collection('users').doc(account.uid);
  t.after(async () => {
    await db.recursiveDelete(owner);
    await admin.deleteUser(account.uid);
    await deleteApp(app);
  });
  const reel = owner.collection('reels').doc('original-reel');
  const original = { title: 'Original video', reelId: 'Abc_12', category: 'Saved', desc: 'Original caption', ts: 123 };
  await reel.set(original);

  const { user } = await signInWithEmailAndPassword(auth, address, password);
  assert.equal(user.uid, account.uid);
  const { videos, categories } = await ok('library', user);
  assert.equal(videos.length, 1);
  assert.equal(videos[0].id, reel.id);
  assert.equal(videos[0].title, original.title);
  assert.equal(categories[0].name, 'Saved');
  assert.deepEqual((await reel.get()).data(), original);
});

test('Firebase and MediaHub integration', async t => {
  const primary = client(), secondary = client();
  const { auth: admin, db } = firebase();
  const mail = email();
  const { user } = await createUserWithEmailAndPassword(primary.auth, mail, password);
  const { user: other } = await createUserWithEmailAndPassword(secondary.auth, email(), password);
  const owner = db.collection('users').doc(user.uid), reels = owner.collection('reels');
  let token;
  t.after(async () => {
    await Promise.all([db.recursiveDelete(owner), db.recursiveDelete(db.collection('users').doc(other.uid)),
      admin.deleteUser(user.uid), admin.deleteUser(other.uid)]);
    await Promise.all([deleteApp(primary.app), deleteApp(secondary.app)]);
  });

  await t.test('Authentication and login email notification', async () => {
    assert.equal((await call('library')).code, 401);
    assert.equal((await ok('login-notify', other)).status, 'accepted');
    assert.equal((await ok('login-notify', other)).status, 'already-processed');
    await assert.rejects(signInWithEmailAndPassword(primary.auth, mail, 'incorrect'));
  });

  await t.test('CRUD, category creation and account isolation', async () => {
    await ok('category-create', user, { name: 'Travel', locked: false });
    await ok('video-save', user, video);
    const { videos } = await ok('library', user);
    assert.equal(videos.length, 1);
    const id = videos[0].id;
    await ok('video-save', user, { ...video, id, title: 'Updated' });
    assert.equal((await ok('library', user)).videos[0].title, 'Updated');
    assert.equal((await call('video-delete', other, { id })).code, 404);
    assert.deepEqual((await ok('library', other)).videos, []);
    await ok('video-delete', user, { id });
    assert.equal((await ok('library', user)).videos.length, 0);
  });

  await t.test('Category-only privacy protects 240 old records plus new private categories', async () => {
    const batch = db.batch();
    for (let i = 0; i < 240; i++) {
      batch.create(reels.doc('old-' + i), {
        title: 'Recipe ' + i, category: 'Legacy',
        reelId: 'Abc_12', desc: 'Original caption', extra: 'preserved'
      });
    }
    await batch.commit();
    await ok('category-protect', user, { name: 'Legacy', locked: true });
    await ok('category-create', user, { name: 'Secret', locked: true });
    // Single-video locking is not permitted.
    assert.equal((await call('video-protect', user, { id: 'old-2', locked: true })).code, 404);
    // Adding to a locked category from normal view is rejected.
    assert.equal((await call('video-save', user, { ...video, category: 'Legacy' })).code, 403);
    assert.equal((await call('video-save', user, { ...video, category: 'Secret' })).code, 403);
    const normal = await ok('library', user);
    assert.equal(normal.videos.length, 0);
    assert.ok(!normal.categories.some(c => c.name === 'Legacy' || c.name === 'Secret'));
    assert.equal((await call('video-delete', user, { id: 'old-2' })).code, 404);
    assert.equal((await call('category-protect', user, { name: 'Legacy', locked: false })).code, 403);
    assert.equal((await call('library', user, { scope: 'vault' })).code, 423);
    assert.equal((await reels.doc('old-2').get()).data().extra, 'preserved');
  });

  await t.test('Fresh reauthentication opens only the private categories', async () => {
    const proof = await ok('vault-challenge', user);
    assert.equal((await call('vault-unlock', user, proof)).code, 403);
    await new Promise(r => setTimeout(r, proof.waitMs + 100));
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(mail, password));
    await user.getIdToken(true);
    token = (await ok('vault-unlock', user, proof)).token;
    await ok('video-save', user, { ...video, scope: 'vault', category: 'Secret' }, token);
    const vaultData = await ok('library', user, { scope: 'vault' }, token);
    assert.equal(vaultData.videos.length, 241);
    assert.equal(vaultData.categories.length, 2);
    assert.equal((await ok('library', user, {}, token)).videos.length, 0);
    assert.equal((await call('library', other, { scope: 'vault' }, token)).code, 423);
    await ok('vault-touch', user, {}, token);
    const identity = await admin.verifyIdToken(await user.getIdToken());
    const expiry = (await owner.collection('mediahubSecurity').doc('vault').get()).data().expires;
    await assert.rejects(libraryAction(db, identity, 'library', { scope: 'vault' }, token, () => expiry),
      error => error.status === 423);
  });

  await t.test('Private category requires fresh reauthentication to convert back to public', async () => {
    assert.equal((await call('category-protect', user, { scope: 'vault', name: 'legacy', locked: false }, token)).code, 403);
    const unprotectProof = await ok('category-unprotect-challenge', user, { scope: 'vault' }, token);
    assert.equal((await call('category-protect', user, { scope: 'vault', name: 'legacy', locked: false, challenge: unprotectProof.challenge }, token)).code, 403);
    await new Promise(r => setTimeout(r, unprotectProof.waitMs + 100));
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(mail, password));
    await user.getIdToken(true);
    await ok('category-protect', user, { scope: 'vault', name: 'legacy', locked: false, challenge: unprotectProof.challenge }, token);
    // Single-use unprotect challenge cannot be reused.
    assert.equal((await call('category-protect', user, { scope: 'vault', name: 'Secret', locked: false, challenge: unprotectProof.challenge }, token)).code, 403);
    assert.equal((await ok('library', user)).videos.length, 240);
    assert.equal((await ok('library', user, { scope: 'vault' }, token)).videos.length, 1);
    await ok('vault-lock', user, {}, token);
    assert.equal((await call('library', user, { scope: 'vault' }, token)).code, 423);
  });

  await t.test('Firestore rules deny direct client reads and writes', async () => {
    const store = getFirestore(primary.app);
    connectFirestoreEmulator(store, '127.0.0.1', 8080);
    const ref = doc(store, 'users', user.uid, 'reels', 'old-2');
    await assert.rejects(getDoc(ref), { code: 'permission-denied' });
    await assert.rejects(setDoc(ref, { title: 'Updated' }, { merge: true }), { code: 'permission-denied' });
  });

  await t.test('Notification idempotency with concurrent calls and token refresh', async () => {
    const sent = [];
    const identity = await admin.verifyIdToken(await user.getIdToken());
    const deliver = async m => { sent.push(m.to.address); };
    const send = () => notifyLogin(db, identity, 'test-' + user.uid, deliver, 'owner@example.test');
    await Promise.all([send(), send()]);
    await user.getIdToken(true);
    assert.equal((await ok('login-notify', user)).status, 'already-processed');
    assert.deepEqual(sent.sort(), [mail, 'owner@example.test'].sort());
  });

  await t.test('Notification quota and ambiguous delivery prevent duplicate attempts', async () => {
    const start = Math.floor(Date.now() / 3600000) * 3600000 + 60000;
    const identity = {
      uid: 'quota-' + user.uid, email: 'quota-' + mail, auth_time: Math.floor(start / 1000) + 1,
      firebase: { sign_in_provider: 'password' }
    };
    const send = (i, deliver) => notifyLogin(db, { ...identity, auth_time: identity.auth_time + i },
      'quota-' + user.uid, deliver, null, start + (i + 1) * 1000);
    let attempts = 0;
    const uncertain = async () => { attempts++; throw new Error('uncertain acknowledgement'); };
    await assert.rejects(send(0, uncertain), err => err.status === 502);
    assert.equal((await send(0, uncertain)).status, 'already-processed');
    for (let i = 1; i < 6; i++) await send(i, async () => { attempts++; });
    await assert.rejects(send(6, async () => { attempts++; }), err => err.status === 429);
    assert.equal(attempts, 6);
  });
});

test('Emulated Google sign-in and Google reauthentication', async t => {
  const { app, auth } = client();
  const credential = GoogleAuthProvider.credential(JSON.stringify({ sub: randomUUID(), email: email(), email_verified: true }));
  const { user } = await signInWithCredential(auth, credential);
  const { db, auth: admin } = firebase();
  t.after(async () => {
    await db.recursiveDelete(db.collection('users').doc(user.uid));
    await admin.deleteUser(user.uid);
    await deleteApp(app);
  });
  assert.deepEqual((await ok('library', user)).videos, []);
  const proof = await ok('vault-challenge', user);
  await new Promise(r => setTimeout(r, proof.waitMs + 100));
  await reauthenticateWithCredential(user, credential);
  await user.getIdToken(true);
  const session = await ok('vault-unlock', user, proof);
  assert.equal((await ok('library', user, { scope: 'vault' }, session.token)).videos.length, 0);
  await signOut(auth);
  assert.equal(auth.currentUser, null);
});
