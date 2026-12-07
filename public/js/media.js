export const platforms = {
  instagram: ['Instagram Reels', 'fa-brands fa-instagram', 'Instagram'],
  shorts: ['YouTube Shorts', 'fa-brands fa-youtube', 'YouTube'],
  youtube: ['YouTube Videos', 'fa-brands fa-youtube', 'YouTube'],
  tiktok: ['TikTok Videos', 'fa-brands fa-tiktok', 'TikTok']
};

export function httpsUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) return url;
  } catch { /* An incomplete URL is normal while typing. */ }
  return null;
}

export function normalizePlatformChoice(value) {
  if (value === 'youtube-shorts') return 'shorts';
  if (value === 'youtube-video') return 'youtube';
  if (['auto', 'instagram', 'shorts', 'youtube', 'tiktok'].includes(value)) return value;
  return 'auto';
}

export function detectVideo(value, preferred = 'auto') {
  const choice = normalizePlatformChoice(preferred);
  const url = httpsUrl(String(value ?? '').trim());
  if (!url) return null;
  const host = url.hostname.replace(/^(www\.|m\.)/, '');
  const path = url.pathname.replace(/\/$/, '');
  let match;
  let detected = null;
  if (host === 'instagram.com' && (match = path.match(/^\/(?:reels?|p|tv)\/([A-Za-z0-9_-]+)$/))) {
    detected = { platform: 'instagram', videoId: match[1], url: 'https://www.instagram.com' + path + '/' };
  } else if (host === 'youtu.be' || host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const id = host === 'youtu.be' ? path.slice(1) : path === '/watch' ? url.searchParams.get('v') :
      path.match(/^\/(?:shorts|embed|live)\/([^/]+)$/)?.[1];
    if (!/^[A-Za-z0-9_-]{11}$/.test(id ?? '')) return null;
    const shorts = path.startsWith('/shorts/') || (choice === 'shorts' && !path.startsWith('/embed/') && !path.startsWith('/live/'));
    detected = { platform: shorts ? 'shorts' : 'youtube', videoId: id,
      url: 'https://www.youtube.com/' + (shorts ? 'shorts/' : 'watch?v=') + id };
  } else if (host === 'tiktok.com' && (match = path.match(/^\/(?:@[\w.-]+\/video|player\/v1|embed\/v2)\/(\d{8,25})$/))) {
    detected = { platform: 'tiktok', videoId: match[1], url: 'https://www.tiktok.com' + path };
  } else if ((['vm.tiktok.com', 'vt.tiktok.com'].includes(host) && /^\/[\w-]+$/.test(path)) ||
      (host === 'tiktok.com' && /^\/t\/[\w-]+$/.test(path))) {
    detected = { platform: 'tiktok', videoId: '', url: url.origin + path + '/', shortLink: true };
  }
  if (!detected) return null;
  if (choice !== 'auto' && detected.platform !== choice) return null;
  return detected;
}

export function embedUrl(video) {
  const parsed = detectVideo(video.url);
  if (!parsed?.videoId) return '';
  if (parsed.platform === 'instagram') return parsed.url + 'embed/';
  if (parsed.platform === 'tiktok') return 'https://www.tiktok.com/player/v1/' + parsed.videoId;
  return 'https://www.youtube-nocookie.com/embed/' + parsed.videoId;
}

export function filterVideos(videos, platform, category, search) {
  const query = search.trim().toLowerCase();
  const wantedCategory = String(category || '').trim().toLowerCase();
  return videos.filter(v => (!platform || platform === 'all' || v.platform === platform) &&
    (!wantedCategory || String(v.category || '').trim().toLowerCase() === wantedCategory) &&
    [v.title, v.category, v.desc].some(text => String(text ?? '').toLowerCase().includes(query)));
}
