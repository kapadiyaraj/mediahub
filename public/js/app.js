import * as fb from '/assets/firebase.js';
import { platforms } from './media.js';
import {
  $, openModal, closeModal, renderLibrary, renderGrid, clearPlayer,
  showPlayer, editForm, updateCategoryField, updatePlatformHint
} from './view.js';

const state = { videos: [], categories: [], vault: '', platform: 'all', category: '' };
const updates = new BroadcastChannel('mediahub-library');
let auth, user, authBusy = false, loading = 0, generation = 0;
let editId, deleteId, proof, vaultIdentity = '', activityAt = 0, touchAt = 0, idleTimer, pendingTouch, toastTimer;
const idleMs = 300000;

const google = () => {
  const provider = new fb.GoogleAuthProvider();
  provider.addScope('email');
  provider.addScope('profile');
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
};

function toast(text) {
  if (!text) return;
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3200);
}

function showError(id, text) {
  const box = $(id);
  if (!box) return;
  box.textContent = text;
  box.hidden = !text;
}

function message(text) {
  if (!text) return;
  if ($('vaultModal').classList.contains('show')) showError('vaultError', text);
  else if ($('videoModal').classList.contains('show')) showError('videoFormError', text);
  else if ($('collectionsModal').classList.contains('show')) showError('collectionsError', text);
  else if (!$('authPage').hidden) showError('authError', text);
  else toast(text);
}

function errorText(error) {
  const messages = {
    'auth/invalid-credential': 'Incorrect email or password.',
    'auth/wrong-password': 'Incorrect password. Try again.',
    'auth/user-not-found': 'Incorrect email or password.',
    'auth/invalid-email': 'Invalid email address.',
    'auth/email-already-in-use': 'This email already has an account. Sign in to continue.',
    'auth/weak-password': 'Password must contain at least 6 characters.',
    'auth/popup-closed-by-user': 'Google sign-in was cancelled.',
    'auth/popup-blocked': 'Allow the Google sign-in popup and try again.',
    'auth/account-exists-with-different-credential': 'Sign in with the original method linked to this email.',
    'auth/network-request-failed': 'Check your internet connection and try again.',
    'auth/too-many-requests': 'Too many attempts. Try again later.',
    'auth/user-mismatch': 'Choose the Google account you used to sign in.'
  };
  return messages[error?.code] || (error?.code ? 'Authentication failed. Please try again.' : error?.message || 'Request failed.');
}

const run = fn => (...args) => Promise.resolve().then(() => fn(...args)).catch(e => message(errorText(e)));

async function api(action, data = {}, token = '') {
  const current = user;
  if (!current) throw new Error('Sign in to continue.');
  const idToken = await current.getIdToken();
  if (token && state.vault === token) vaultIdentity = idToken;
  const headers = { Authorization: 'Bearer ' + idToken, 'Content-Type': 'application/json' };
  if (token) headers['X-MediaHub-Vault'] = token;
  const result = await fetch('/api/' + action, { method: 'POST', headers, body: JSON.stringify(data), cache: 'no-store' });
  const body = await result.json();
  if (user !== current) throw new Error('Your account has changed.');
  if (!result.ok) {
    if (result.status === 423 && state.vault && state.vault === token) leaveVault(false);
    throw new Error(body.error || 'Request failed. Try again.');
  }
  return body;
}

function clearView() {
  generation++;
  loading++;
  state.vault = '';
  state.videos = [];
  state.categories = [];
  state.category = '';
  state.platform = 'all';
  editId = undefined;
  deleteId = undefined;
  proof = null;
  vaultIdentity = '';
  clearTimeout(idleTimer);
  clearTimeout(pendingTouch);
  pendingTouch = null;
  $('searchInput').value = '';
  for (const id of ['videoModal', 'deleteModal', 'collectionsModal', 'vaultModal']) closeModal(id);
  for (const errId of ['videoFormError', 'collectionsError', 'vaultError']) showError(errId, '');
  $('videoForm').reset();
  $('categoryForm').reset();
  $('vaultForm').reset();
  $('videoCategory').replaceChildren();
  clearPlayer();
  renderLibrary(state);
}

async function reload() {
  const version = ++loading;
  const token = state.vault;
  const result = await api('library', { scope: token ? 'vault' : 'library' }, token);
  if (loading !== version || state.vault !== token) return;
  state.videos = result.videos;
  state.categories = result.categories;
  if (!state.categories.some(c => c.name.toLowerCase() === state.category.toLowerCase())) state.category = '';
  clearPlayer();
  renderLibrary(state);
}

function revoke(token, idToken) {
  if (!token || !idToken) return;
  void fetch('/api/vault-lock', {
    method: 'POST',
    keepalive: true,
    headers: { Authorization: 'Bearer ' + idToken, 'X-MediaHub-Vault': token, 'Content-Type': 'application/json' },
    body: '{}'
  }).catch(() => {});
}

function leaveVault(remote = true) {
  if (remote) revoke(state.vault, vaultIdentity);
  clearView();
  if (user && $('authPage').hidden) void reload().catch(e => message(errorText(e)));
}

function lockIfIdle() {
  if (!state.vault) return;
  if (Date.now() - activityAt >= idleMs) leaveVault();
  else idleTimer = setTimeout(lockIfIdle, idleMs - (Date.now() - activityAt));
}

function activity() {
  if (!state.vault) return;
  const now = Date.now();
  if (now - activityAt >= idleMs) { leaveVault(); return; }
  activityAt = now;
  clearTimeout(idleTimer);
  lockIfIdle();
  if (!pendingTouch) {
    const token = state.vault;
    pendingTouch = setTimeout(async () => {
      pendingTouch = null;
      if (state.vault !== token) return;
      touchAt = Date.now();
      try { await api('vault-touch', {}, token); }
      catch { if (state.vault === token) leaveVault(); }
    }, Math.max(0, 12000 - (now - touchAt)));
  }
}

for (const name of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) {
  document.addEventListener(name, event => { if (event.isTrusted) activity(); }, { passive: true });
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.vault) { clearTimeout(idleTimer); lockIfIdle(); }
});
window.addEventListener('pagehide', () => { revoke(state.vault, vaultIdentity); clearView(); });
window.addEventListener('pageshow', event => { if (event.persisted && user) run(loadAccount)(); });

function authMode(mode) {
  const login = mode === 'login';
  $('loginForm').hidden = !login;
  $('signupForm').hidden = login;
  $('loginTab').classList.toggle('active', login);
  $('signupTab').classList.toggle('active', !login);
  showError('authError', '');
}

async function loadAccount() {
  if (!user) return;
  const version = generation;
  const label = user.displayName || user.email || 'U';
  $('userAvatar').textContent = label.charAt(0).toUpperCase();
  $('userAvatar').title = label;
  await reload();
  if (generation !== version) return;
  $('authPage').hidden = true;
  $('appPage').hidden = false;
}

async function changeAccount(next) {
  clearView();
  user = next;
  $('loginForm').reset();
  $('signupForm').reset();
  showError('authError', '');
  $('appPage').hidden = true;
  $('authPage').hidden = false;
  authMode('login');
  if (next) await loadAccount();
}

function notify() {
  const current = user;
  void api('login-notify').then(res => {
    if (user === current && res?.status === 'accepted') {
      toast('Sign-in notification email sent to ' + (current.email || 'your email') + '.');
    }
  }).catch(error => {
    if (user === current) toast(errorText(error));
  });
}

async function authenticate(method) {
  if (authBusy || !auth) return;
  authBusy = true;
  showError('authError', '');
  try {
    let result;
    if (method === 'signup') {
      result = await fb.createUserWithEmailAndPassword(auth, $('signupEmail').value.trim(), $('signupPass').value);
    } else if (method === 'google') {
      result = await fb.signInWithPopup(auth, google());
    } else {
      result = await fb.signInWithEmailAndPassword(auth, $('loginEmail').value.trim(), $('loginPass').value);
    }
    await changeAccount(result.user);
    notify();
  } finally {
    authBusy = false;
  }
}

async function logout() {
  revoke(state.vault, vaultIdentity);
  clearView();
  if (auth) await fb.signOut(auth);
  await changeAccount(null);
}

function onSubmit(id, action) {
  $(id).addEventListener('submit', event => {
    event.preventDefault();
    const button = event.submitter || $(id).querySelector('button[type="submit"], button:not([type])');
    if (button?.disabled) return;
    if (button) button.disabled = true;
    Promise.resolve(action()).catch(e => message(errorText(e))).finally(() => { if (button) button.disabled = false; });
  });
}

$('loginTab').onclick = () => authMode('login');
$('signupTab').onclick = () => authMode('signup');
onSubmit('loginForm', () => authenticate('login'));
onSubmit('signupForm', () => authenticate('signup'));
$('googleLoginBtn').onclick = run(() => authenticate('google'));
$('logoutBtn').onclick = run(logout);

async function openVaultPrompt(mode = 'unlock', categoryName = '') {
  if (mode === 'unlock' && state.vault) {
    toast('Private Vault is already unlocked.');
    return;
  }
  if (mode === 'unprotect') closeModal('collectionsModal');
  proof = null;
  showError('vaultError', '');
  $('vaultForm').reset();
  const methods = await user.getIdTokenResult();
  const useGoogle = methods.signInProvider === 'google.com';
  $('vaultPassword').closest('.field').hidden = useGoogle;
  $('vaultPassword').required = !useGoogle;
  $('vaultTitle').textContent = mode === 'unprotect'
    ? `Make "${categoryName}" Public?`
    : 'Unlock Private Vault';
  $('vaultSubtitle').textContent = mode === 'unprotect'
    ? (useGoogle
      ? `Verify with Google to move "${categoryName}" back to your regular library.`
      : `Enter your account password to move "${categoryName}" back to your regular library.`)
    : (useGoogle
      ? 'Verify with Google to view your private categories.'
      : 'Enter your account password to view your private categories.');
  const submit = $('vaultSubmitBtn');
  submit.innerHTML = useGoogle
    ? '<i class="fa-brands fa-google"></i> Verify with Google'
    : mode === 'unprotect'
      ? '<i class="fa-solid fa-lock-open"></i> Verify &amp; Make Public'
      : '<i class="fa-solid fa-lock"></i> Unlock Private Vault';
  submit.disabled = true;
  openModal('vaultModal');

  const version = generation;
  const challenge = mode === 'unprotect'
    ? await api('category-unprotect-challenge', { scope: 'vault' }, state.vault)
    : await api('vault-challenge');
  await new Promise(resolve => setTimeout(resolve, challenge.waitMs));
  if (!$('vaultModal').classList.contains('show') || version !== generation) return;
  proof = { ...challenge, useGoogle, mode, categoryName };
  submit.disabled = false;
}

onSubmit('vaultForm', async () => {
  if (!proof) return;
  showError('vaultError', '');
  const attempt = proof;
  const version = generation;
  if (attempt.useGoogle) {
    await fb.reauthenticateWithPopup(user, google());
  } else {
    await fb.reauthenticateWithCredential(user, fb.EmailAuthProvider.credential(user.email, $('vaultPassword').value));
  }
  $('vaultPassword').value = '';
  const idToken = await user.getIdToken(true);
  if (!$('vaultModal').classList.contains('show') || generation !== version || proof !== attempt) return;
  if (attempt.mode === 'unprotect') {
    await mutate('category-protect', {
      name: attempt.categoryName,
      locked: false,
      challenge: attempt.challenge
    }, 'vaultModal');
    toast(`"${attempt.categoryName}" moved back to your library.`);
    return;
  }
  const result = await api('vault-unlock', { challenge: attempt.challenge });
  if (!$('vaultModal').classList.contains('show') || generation !== version || proof !== attempt) {
    revoke(result.token, idToken);
    return;
  }
  clearView();
  state.vault = result.token;
  vaultIdentity = idToken;
  touchAt = activityAt = Date.now();
  lockIfIdle();
  await reload();
  toast('Private Vault unlocked.');
});

$('leaveVault').onclick = () => {
  leaveVault();
  toast('Private Vault locked.');
};

function openVideo(video) {
  editId = video?.id;
  editForm(video, state.categories.map(c => c.name), Boolean(state.vault));
  if (!video && !state.vault && state.platform !== 'all') {
    $('videoPlatform').value = state.platform;
  }
  if (!video && state.category) {
    $('videoCategory').value = state.category.toLowerCase();
    updateCategoryField();
  }
  updatePlatformHint();
  openModal('videoModal');
}

$('addBtn').onclick = () => openVideo();
$('videoUrl').addEventListener('input', updatePlatformHint);
$('videoPlatform').addEventListener('change', updatePlatformHint);
$('videoCategory').addEventListener('change', updateCategoryField);

async function mutate(action, input, closeId) {
  const version = generation;
  await api(action, { ...input, scope: state.vault ? 'vault' : 'library' }, state.vault);
  updates.postMessage({ uid: user.uid });
  if (generation !== version) return;
  if (closeId) closeModal(closeId);
  await reload();
}

onSubmit('videoForm', async () => {
  showError('videoFormError', '');
  const select = $('videoCategory');
  const category = select.value === '__new__'
    ? $('newCategory').value.trim()
    : select.selectedOptions[0]?.text || '';
  if (!category || select.value === '') {
    showError('videoFormError', 'Select or enter a category.');
    return;
  }
  const editing = Boolean($('editId').value);
  await mutate('video-save', {
    id: $('editId').value || undefined,
    platform: $('videoPlatform').value,
    title: $('videoTitle').value,
    url: $('videoUrl').value,
    category,
    thumbnailUrl: $('thumbnailUrl').value
  }, 'videoModal');
  toast(editing ? 'Video updated successfully.' : 'Video saved successfully.');
});

onSubmit('categoryForm', async () => {
  showError('collectionsError', '');
  const isPrivate = state.vault ? true : $('newCategoryPrivate').checked;
  const name = $('categoryName').value.trim();
  await mutate('category-create', { name, locked: isPrivate });
  $('categoryName').value = '';
  if (!state.vault) $('newCategoryPrivate').checked = false;
  toast(isPrivate && !state.vault
    ? 'Private category created. Unlock Private Vault to view it.'
    : 'Collection created.');
});

$('confirmDelete').onclick = run(async () => {
  if (!deleteId || $('confirmDelete').disabled) return;
  $('confirmDelete').disabled = true;
  try {
    const id = deleteId;
    await mutate('video-delete', { id }, 'deleteModal');
    deleteId = undefined;
    toast('Video deleted successfully.');
  } finally {
    $('confirmDelete').disabled = false;
  }
});

updates.onmessage = run(async event => {
  if (user && event.data?.uid === user.uid && $('authPage').hidden) {
    revoke(state.vault, vaultIdentity);
    clearView();
    await reload();
  }
});

$('closePreview').onclick = clearPlayer;
$('previewBackdrop').onclick = clearPlayer;
$('searchInput').addEventListener('input', () => { clearPlayer(); renderGrid(state); });

$('gridView').onclick = () => {
  $('videoGrid').classList.remove('list-view');
  $('gridView').classList.add('active');
  $('listView').classList.remove('active');
};
$('listView').onclick = () => {
  $('videoGrid').classList.add('list-view');
  $('listView').classList.add('active');
  $('gridView').classList.remove('active');
};

$('copyLink').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('previewLink').href);
    toast('Video link copied.');
  } catch {
    toast('Unable to copy the link.');
  }
};

window.matchMedia('(max-width:800px)').addEventListener('change', () => {
  $('previewPanel').classList.remove('mobile-open');
  $('previewBackdrop').classList.remove('show');
});

$('videoGrid').addEventListener('error', event => {
  if (event.target.tagName === 'IMG') {
    event.target.closest('.poster')?.classList.remove('has-image');
    event.target.remove();
  }
}, true);

document.querySelectorAll('.modal').forEach(modal => {
  modal.addEventListener('click', event => {
    if (event.target === modal) closeModal(modal.id);
  });
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    for (const id of ['videoModal', 'deleteModal', 'collectionsModal', 'vaultModal']) closeModal(id);
    clearPlayer();
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && user && $('authPage').hidden) {
    event.preventDefault();
    $('searchInput').focus();
  }
});

document.addEventListener('click', run(async event => {
  const closeBtn = event.target.closest('[data-close]');
  if (closeBtn) {
    closeModal(closeBtn.dataset.close);
    return;
  }
  if (!user) return;

  const button = event.target.closest('button');
  if (!button) return;

  const { dialog, platform, catIndex, collection, action, nav } = button.dataset;

  if (dialog === 'vaultModal') {
    await openVaultPrompt('unlock');
    return;
  }
  if (dialog === 'collectionsModal') {
    showError('collectionsError', '');
    openModal('collectionsModal');
    return;
  }
  if (action) {
    const card = button.closest('.video-card');
    const video = state.videos[Number(card?.dataset.position)];
    if (!video) return;
    if (action === 'play') showPlayer(video, card.querySelector('.poster'));
    if (action === 'edit') openVideo(video);
    if (action === 'delete') {
      deleteId = video.id;
      openModal('deleteModal');
    }
    return;
  }
  if (platform && button.matches('.platform-tab, .side-link') && (platform === 'all' || platforms[platform])) {
    state.platform = platform;
    state.category = '';
    clearPlayer();
    renderGrid(state);
    return;
  }
  if (catIndex !== undefined) {
    const idx = Number(catIndex);
    state.category = idx < 0 ? '' : (state.categories[idx]?.name || '');
    clearPlayer();
    renderGrid(state);
    return;
  }
  if (collection !== undefined) {
    const c = state.categories[Number(collection)];
    if (!c) return;
    if (c.locked) {
      await openVaultPrompt('unprotect', c.name);
      return;
    }
    if (confirm(`Make "${c.name}" a private category? All its current and future videos will move to Private Vault.`)) {
      await mutate('category-protect', { name: c.name, locked: true });
      toast(`"${c.name}" moved to Private Vault.`);
    }
    return;
  }
  if (nav) {
    if (nav === 'library') {
      state.platform = 'all';
      state.category = '';
      $('searchInput').value = '';
      clearPlayer();
      renderGrid(state);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (nav === 'add') {
      openVideo();
    } else if (nav === 'search') {
      $('searchInput').focus();
    } else if (nav === 'categories') {
      showError('collectionsError', '');
      openModal('collectionsModal');
    } else if (nav === 'logout') {
      await logout();
    }
  }
}));

try {
  const response = await fetch('/api/config', { cache: 'no-store' });
  if (!response.ok) throw new Error('Firebase configuration is unavailable. Check the server settings and reload.');
  const { emulator, ...config } = await response.json();
  auth = fb.getAuth(fb.initializeApp(config));
  if (emulator) fb.connectAuthEmulator(auth, emulator, { disableWarnings: true });
  fb.onAuthStateChanged(auth, next => {
    if (!authBusy && (!next || user?.uid !== next.uid)) run(() => changeAccount(next))();
  });
} catch (error) {
  message(errorText(error));
}
