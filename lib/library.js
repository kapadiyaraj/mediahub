import { categoryName, readVideo, requireValue, videoInput } from './validation.js';
import { challenge, unlock, verifyReauth, checkSession, digest, IDLE_MS } from './vault.js';

const categoryKey = name => String(name || '').trim().toLowerCase();

export async function libraryAction(db, identity, action, input, vaultToken, now = Date.now) {
  const user = db.collection('users').doc(identity.uid);
  const reels = user.collection('reels');
  const categories = user.collection('mediahubCategories');
  const categoryRef = name => categories.doc(digest(categoryKey(name)));
  const security = user.collection('mediahubSecurity').doc('vault');
  const unprotectSecurity = user.collection('mediahubSecurity').doc('unprotect');
  const privateView = input.scope === 'vault';
  const replacement = action === 'video-save' ? await videoInput(input) : null;

  return db.runTransaction(async tx => {
    const time = now();
    if (action === 'vault-challenge') return challenge(security, tx, identity, time);
    if (action === 'vault-unlock') {
      const state = (await tx.get(security)).data() || {};
      return unlock(security, tx, state, identity, input.challenge, time);
    }
    const needsVault = privateView || action === 'vault-lock' || action === 'vault-touch' || action === 'category-unprotect-challenge';
    let vaultState = null;
    let unprotectState = null;
    if (needsVault) {
      vaultState = (await tx.get(security)).data() || {};
      if (action === 'category-protect' && input.locked === false) {
        unprotectState = (await tx.get(unprotectSecurity)).data() || {};
        checkSession(vaultState, vaultToken, identity, time, unprotectState.issued ?? null);
      } else {
        checkSession(vaultState, vaultToken, identity, time);
      }
      if (action === 'vault-lock') { tx.delete(security); tx.delete(unprotectSecurity); return {}; }
      if (action === 'vault-touch') { tx.update(security, { expires: time + IDLE_MS }); return {}; }
      if (action === 'category-unprotect-challenge') return challenge(unprotectSecurity, tx, identity, time);
    }
    // Reads and mutations use the same snapshot of category protection as the reel.
    // A category lock is one write, independent of the number of its members.
    if (action === 'library') {
      const [records, definitions] = await Promise.all([tx.get(reels), tx.get(categories)]);
      const locked = new Set();
      const catMap = new Map();
      for (const doc of definitions.docs) {
        const item = doc.data();
        const key = categoryKey(item.name);
        if (!key) continue;
        const isLocked = Boolean(item.locked);
        if (isLocked) locked.add(key);
        if (isLocked === privateView) catMap.set(key, { name: item.name, locked: isLocked, count: 0 });
      }
      const videos = [];
      for (const doc of records.docs) {
        const video = readVideo(doc.id, doc.data());
        const key = categoryKey(video.category);
        const isLocked = locked.has(key);
        if (isLocked !== privateView) continue;
        if (!catMap.has(key)) catMap.set(key, { name: video.category, locked: isLocked, count: 0 });
        catMap.get(key).count += 1;
        videos.push(video);
      }
      videos.sort((a, b) => b.ts - a.ts || a.id.localeCompare(b.id));
      const list = [...catMap.values()].sort((a, b) => a.name.localeCompare(b.name));
      return { videos, categories: list };
    }
    if (action === 'category-create' || action === 'category-protect') {
      const name = categoryName(input.name);
      const ref = categoryRef(name);
      const existing = (await tx.get(ref)).data();
      if (action === 'category-create') {
        const wantPrivate = typeof input.locked === 'boolean' ? input.locked : privateView;
        requireValue(!privateView || wantPrivate, 400, 'New collections inside Private Vault are private.');
        requireValue(!existing?.locked || privateView, 403, 'Unlock Private Vault to manage private categories.');
        if (!existing) tx.set(ref, { name, locked: wantPrivate });
        else if (wantPrivate && !existing.locked) tx.set(ref, { name: existing.name || name, locked: true }, { merge: true });
      } else {
        requireValue(typeof input.locked === 'boolean', 400, 'Choose collection privacy.');
        requireValue(input.locked || privateView, 403, 'Unlock the vault to remove protection.');
        if (!input.locked) {
          verifyReauth(unprotectState || {}, identity, input.challenge, time,
            'Verify your account password to make this category public.');
          tx.delete(unprotectSecurity);
          tx.update(security, { authTime: identity.auth_time, expires: time + IDLE_MS });
        }
        tx.set(ref, { name: existing?.name || name, locked: input.locked }, { merge: true });
      }
    } else if (['video-save', 'video-delete'].includes(action)) {
      const editing = input.id !== undefined;
      requireValue(editing || action === 'video-save', 400, 'Choose a video.');
      if (editing) {
        requireValue(typeof input.id === 'string' && input.id.length > 0 && input.id.length <= 1500 &&
          !input.id.includes('/') && !['.', '..'].includes(input.id), 400, 'Invalid video ID.');
      }
      const ref = editing ? reels.doc(input.id) : reels.doc();
      if (editing) {
        const record = await tx.get(ref);
        requireValue(record.exists, 404, 'Video unavailable.');
        const current = readVideo(ref.id, record.data());
        const currentCategory = (await tx.get(categoryRef(current.category))).data();
        requireValue(Boolean(currentCategory?.locked) === privateView, 404, 'Video unavailable.');
      }
      if (action === 'video-delete') {
        tx.delete(ref);
      } else {
        const target = categoryRef(replacement.category);
        const definition = (await tx.get(target)).data();
        requireValue(!definition?.locked || privateView, 403, 'This category is private. Unlock Private Vault to add videos to it.');
        requireValue(!definition || definition.locked || !privateView, 403, 'Inside Private Vault, choose or create a private category.');
        if (!definition) tx.set(target, { name: replacement.category, locked: privateView });
        const fields = { ...replacement };
        if (definition?.name) fields.category = definition.name;
        if (fields.platform === 'instagram') fields.reelId = fields.videoId;
        if (!editing) fields.ts = time;
        tx.set(ref, fields, { merge: true });
      }
    } else {
      requireValue(false, 404, 'Unknown operation.');
    }
    return {};
  });
}
