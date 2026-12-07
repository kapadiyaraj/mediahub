import { platforms, filterVideos, embedUrl, detectVideo, normalizePlatformChoice } from './media.js';

export const $ = id => document.getElementById(id);

const entities = { '&': '&amp;', '"': '&quot;', "'": '&#39;', '<': '&lt;', '>': '&gt;' };
const esc = value => String(value ?? '').replace(/[&"'<>]/g, ch => entities[ch]);
const icon = name => '<i aria-hidden="true" class="' + name + '"></i>';

const platformTabsOrder = [
  ['all', 'All Videos', 'fa-solid fa-border-all'],
  ['instagram', 'Instagram Reels', 'fa-brands fa-instagram'],
  ['shorts', 'YouTube Shorts', 'fa-brands fa-youtube'],
  ['youtube', 'YouTube Videos', 'fa-brands fa-youtube'],
  ['tiktok', 'TikTok Videos', 'fa-brands fa-tiktok']
];

const defaultCategories = [
  'gaming', 'cricket', 'technology', 'motivation', 'music',
  'entertainment', 'travel', 'fitness', 'education', 'other'
];

const emptyPlayer = $('previewStage').innerHTML;

export function openModal(id) {
  $(id).classList.add('show');
}

export function closeModal(id) {
  $(id).classList.remove('show');
}

export function clearPlayer() {
  $('previewPanel').classList.remove('mobile-open');
  $('previewBackdrop').classList.remove('show');
  $('previewStage').classList.remove('wide');
  $('previewStage').innerHTML = emptyPlayer;
  $('previewInfo').hidden = true;
  $('previewLink').removeAttribute('href');
  document.querySelector('.poster.selected')?.classList.remove('selected');
}

function card(video, position, index) {
  const type = platforms[video.platform] || ['Video', 'fa-solid fa-film', 'Video'];
  const thumb = video.thumbnailUrl || (['youtube', 'shorts'].includes(video.platform) && video.videoId
    ? 'https://i.ytimg.com/vi/' + encodeURIComponent(video.videoId) + '/hqdefault.jpg' : '');
  const iframe = thumb ? '' : embedUrl(video);
  const title = esc(video.title || 'Untitled Video');

  return `
    <article class="video-card" data-position="${position}">
      <button type="button"
        class="poster ${thumb ? 'has-image' : ''}"
        data-platform="${esc(video.platform || 'unknown')}"
        data-tone="${index % 4}"
        data-action="play"
        aria-label="Watch ${title}">
        ${thumb
          ? `<img src="${esc(thumb)}" loading="lazy" referrerpolicy="no-referrer" alt="">`
          : iframe
            ? `<iframe loading="lazy" tabindex="-1" inert title="Video poster" src="${esc(iframe)}" referrerpolicy="strict-origin-when-cross-origin"></iframe>`
            : ''}
        <span class="poster-art">${icon(type[1])}</span>
        <span class="platform-icon">${icon(type[1])}</span>
        <span class="play-circle">${icon('fa-solid fa-play')}</span>
        <span class="poster-title">${title}</span>
      </button>
      <div class="card-body">
        <h3 class="card-title" title="${title}">${title}</h3>
        <div class="card-meta">
          <span class="category">${esc(video.category || 'Other')}</span>
          <div class="card-actions">
            <button class="mini" data-action="edit" title="Edit video" aria-label="Edit video" type="button">
              ${icon('fa-solid fa-pen')}
            </button>
            <button class="mini delete" data-action="delete" title="Delete video" aria-label="Delete video" type="button">
              ${icon('fa-regular fa-trash-can')}
            </button>
          </div>
        </div>
      </div>
    </article>
  `;
}

export function showPlayer(video, poster, openMobile = true) {
  if (!video) return;
  const type = platforms[video.platform] || ['Video', 'fa-solid fa-film', 'Video'];
  const url = embedUrl(video);
  const stage = $('previewStage');
  stage.classList.toggle('wide', video.platform === 'youtube');

  if (url) {
    const existing = stage.querySelector('iframe');
    if (!existing || existing.src !== url) {
      const frame = document.createElement('iframe');
      frame.src = url;
      frame.title = video.title || type[0];
      frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
      frame.allowFullscreen = true;
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      stage.replaceChildren(frame);
    }
  } else {
    stage.innerHTML = `
      <div class="preview-empty">
        ${icon(type[1])}
        <strong>Open on ${esc(type[2])}</strong>
        Embedded playback is unavailable for this link. Open the original video below.
      </div>
    `;
  }

  $('previewTitle').textContent = video.title || 'Untitled Video';
  $('previewMeta').textContent = [type[0], video.category, video.desc].filter(Boolean).join(' · ');

  if (video.url) {
    $('previewLink').href = video.url;
    $('previewLink').innerHTML = `${icon(type[1])} Open on ${esc(type[2])} ${icon('fa-solid fa-arrow-up-right-from-square')}`;
    $('previewInfo').hidden = false;
  } else {
    $('previewInfo').hidden = true;
  }

  document.querySelector('.poster.selected')?.classList.remove('selected');
  poster?.classList.add('selected');

  if (openMobile && window.matchMedia('(max-width:800px)').matches) {
    $('previewPanel').classList.add('mobile-open');
    $('previewBackdrop').classList.add('show');
  }
}

export function renderGrid(state) {
  const matches = filterVideos(state.videos, state.platform, state.category, $('searchInput').value);
  $('showingCount').textContent = matches.length + (matches.length === 1 ? ' video' : ' videos');
  const activeTab = platformTabsOrder.find(([key]) => key === state.platform);
  $('platformSummary').textContent = activeTab ? activeTab[1] : 'All Videos';

  const indexes = new Map(state.videos.map((v, i) => [v.id, i]));
  if (matches.length) {
    $('videoGrid').innerHTML = matches.map((v, i) => card(v, indexes.get(v.id), i)).join('');
  } else {
    const hasAny = state.videos.length > 0;
    $('videoGrid').innerHTML = `
      <div class="empty">
        <i class="fa-regular fa-folder-open"></i>
        <h3>${hasAny ? 'No matching videos' : state.vault ? 'Your private vault is empty' : 'Your library is empty'}</h3>
        <p>${hasAny
          ? 'Try another search or filter.'
          : state.vault
            ? 'Create a private category or move an existing category to Private Vault.'
            : 'Save your first favourite video.'}</p>
        <button class="primary-btn" type="button" ${hasAny ? 'data-nav="library"' : 'data-nav="add"'}>
          ${hasAny ? 'Clear Filters' : 'Add Video'}
        </button>
      </div>
    `;
    clearPlayer();
  }

  document.querySelectorAll('.platform-tab[data-platform], .side-link[data-platform]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.platform === state.platform);
  });
  document.querySelectorAll('[data-cat-index]').forEach(btn => {
    const idx = Number(btn.dataset.catIndex);
    const targetName = idx < 0 ? '' : (state.categories[idx]?.name ?? '');
    btn.classList.toggle('active', targetName.toLowerCase() === state.category.toLowerCase());
  });
}

export function renderLibrary(state) {
  const isVault = Boolean(state.vault);
  $('totalCount').textContent = state.videos.length;
  $('categoryCount').textContent = state.categories.length;
  $('videoCountLabel').textContent = state.videos.length === 1 ? 'saved video' : 'saved videos';
  $('categoryCountLabel').textContent = state.categories.length === 1 ? 'collection' : 'collections';

  $('heroTitle').innerHTML = isVault ? 'Private <span>Vault</span>' : 'Your Video <span>Library</span>';
  $('heroDesc').textContent = isVault
    ? 'Your private categories and protected videos.'
    : 'Save, organize and enjoy your favourite content.';
  $('leaveVault').hidden = !isVault;

  const vaultBtn = $('vaultNavBtn');
  if (vaultBtn) {
    vaultBtn.classList.toggle('active', isVault);
    vaultBtn.querySelector('span').textContent = isVault ? 'Private Vault (Open)' : 'Private Vault';
    const lockIcon = vaultBtn.querySelector('.lock-icon');
    if (lockIcon) lockIcon.className = 'fa-solid ' + (isVault ? 'fa-lock-open' : 'fa-lock') + ' lock-icon';
  }

  $('platformTabs').innerHTML = platformTabsOrder.map(([key, label, glyph]) => {
    const count = key === 'all'
      ? state.videos.length
      : state.videos.filter(v => v.platform === key).length;
    return `
      <button type="button" class="platform-tab ${state.platform === key ? 'active' : ''}" data-platform="${key}">
        ${icon(glyph)} ${esc(label)} <small>${count}</small>
      </button>
    `;
  }).join('');

  $('sideCategories').innerHTML = state.categories.map((c, i) => `
    <button type="button" class="side-link" data-cat-index="${i}">
      <i class="fa-regular ${isVault ? 'fa-folder-closed' : 'fa-folder'}"></i>
      <span>${esc(c.name)}</span>
    </button>
  `).join('');

  $('categoryFilters').innerHTML = '<button type="button" class="pill" data-cat-index="-1">All Categories</button>' +
    state.categories.map((c, i) => `<button type="button" class="pill" data-cat-index="${i}">${esc(c.name)}</button>`).join('');

  $('newCategoryPrivate').checked = isVault;
  $('newCategoryPrivate').disabled = isVault;
  $('categoryPrivacyHint').textContent = isVault
    ? 'Categories created inside Private Vault are always private.'
    : 'Hide this category and all its videos inside Private Vault.';
  $('collectionsScopeHint').textContent = isVault
    ? 'Making a category public returns all its videos to your main library.'
    : 'Converting a public category to private moves all its existing and future videos to Private Vault.';

  if (state.categories.length) {
    $('collectionList').innerHTML = state.categories.map((c, i) => {
      const count = c.count ?? state.videos.filter(v => v.category.toLowerCase() === c.name.toLowerCase()).length;
      const countLabel = count + (count === 1 ? ' video' : ' videos');
      return `
        <div class="privacy-box collection-row">
          <i class="fa-regular fa-folder"></i>
          <div>
            <strong>${esc(c.name)}</strong>
            <small>${countLabel} · ${c.locked ? 'Private category' : 'Public collection'}</small>
          </div>
          <button type="button" class="collection-action" data-collection="${i}">
            ${icon('fa-solid ' + (c.locked ? 'fa-lock-open' : 'fa-lock'))}
            ${c.locked ? 'Make Public' : 'Make Private'}
          </button>
        </div>
      `;
    }).join('');
  } else {
    $('collectionList').innerHTML = `
      <p class="hint" style="text-align:center;padding:12px 0">
        ${isVault ? 'No private categories yet. Create one above or lock a public category from your main library.' : 'No collections yet. Create one above.'}
      </p>
    `;
  }

  renderGrid(state);
}

export function updatePlatformHint() {
  const url = $('videoUrl').value.trim();
  const choice = normalizePlatformChoice($('videoPlatform').value);
  const media = detectVideo(url, choice);
  $('platformHint').textContent = !url
    ? 'Instagram, YouTube and TikTok links are supported.'
    : media
      ? `${platforms[media.platform][0]} detected successfully.`
      : 'Invalid URL or selected platform mismatch.';
}

export function updateCategoryField() {
  const creating = $('videoCategory').value === '__new__';
  $('newCategoryWrap').hidden = !creating;
  $('newCategory').required = creating;
}

export function editForm(video, choices, isVault) {
  const form = $('videoForm');
  form.reset();
  $('videoFormError').hidden = true;
  $('videoFormError').textContent = '';

  $('editId').value = video?.id || '';
  $('modalTitle').textContent = video ? 'Edit Video' : 'Add Video';
  $('saveBtn').innerHTML = video
    ? '<i class="fa-regular fa-bookmark"></i> Update Video'
    : '<i class="fa-regular fa-bookmark"></i> Save Video';

  $('videoPlatform').value = video?.platform || 'auto';
  $('videoTitle').value = video?.title || '';
  $('videoUrl').value = video?.url || '';
  $('thumbnailUrl').value = video?.thumbnailUrl || '';

  const merged = new Map();
  for (const name of choices) {
    const key = String(name || '').trim().toLowerCase();
    if (key && !merged.has(key)) merged.set(key, name);
  }
  if (!isVault) {
    for (const name of defaultCategories) {
      if (!merged.has(name)) merged.set(name, name.charAt(0).toUpperCase() + name.slice(1));
    }
  }
  if (video?.category) {
    const key = video.category.trim().toLowerCase();
    if (key && !merged.has(key)) merged.set(key, video.category);
  }

  const options = [...merged.entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([key, label]) => new Option(label, key));

  $('videoCategory').replaceChildren(
    new Option('Select category', ''),
    ...options,
    new Option('+ Create New Category', '__new__')
  );

  if (video?.category) {
    $('videoCategory').value = video.category.trim().toLowerCase();
  } else if (isVault && options.length === 0) {
    $('videoCategory').value = '__new__';
  } else {
    $('videoCategory').value = '';
  }

  updateCategoryField();
  updatePlatformHint();
}
