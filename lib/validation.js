import { detectVideo, httpsUrl, normalizePlatformChoice } from '../public/js/media.js';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function requireValue(condition, status, message) {
  if (!condition) throw new HttpError(status, message);
}
export function textField(value, label, max, required = true) {
  const text = typeof value === 'string' ? value.trim() : '';
  requireValue((!required || text.length > 0) && text.length <= max, 400, 'Check ' + label + '.');
  return text;
}
export const categoryName = value => {
  const name = textField(value, 'the category name', 120);
  requireValue(!['all', '__new__', 'new'].includes(name.toLowerCase()), 400, 'Enter a valid category name.');
  return name;
};

export async function videoInput(data, request = fetch) {
  const preferred = normalizePlatformChoice(data.platform);
  let media = detectVideo(data.url, preferred);
  requireValue(media, 400, 'Enter a supported HTTPS Instagram, YouTube or TikTok video link.');
  // Follow only recognized TikTok share/video paths. Never fetch arbitrary user URLs.
  for (let hops = 0; media?.shortLink && hops < 4; hops++) {
    try {
      const response = await request(media.url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(4000) });
      const location = response.headers.get('location');
      media = response.status >= 300 && response.status < 400 && location
        ? detectVideo(new URL(location, media.url).href) : null;
      if (media?.platform !== 'tiktok') media = null;
    } catch { media = null; }
  }
  requireValue(media?.videoId, 400, 'Open the TikTok share link and paste the full video URL.');
  const thumbnailUrl = textField(data.thumbnailUrl, 'the thumbnail URL', 3000, false);
  requireValue(!thumbnailUrl || httpsUrl(thumbnailUrl), 400, 'Use an HTTPS thumbnail URL.');
  return {
    platform: media.platform,
    videoId: media.videoId,
    url: media.url,
    title: textField(data.title, 'the title', 300),
    category: categoryName(data.category),
    thumbnailUrl,
    desc: textField(data.desc, 'the description', 4000, false)
  };
}

export function readVideo(id, data) {
  const rawPlatform = String(data.platform ?? '').toLowerCase();
  const preferred = rawPlatform.includes('short') ? 'shorts' : 'auto';
  let media = detectVideo(data.url, preferred) || detectVideo(data.url);
  if (!media) {
    const type = rawPlatform || 'instagram';
    const videoId = data.videoId || data.reelId || '';
    let path;
    if (type.includes('short')) path = 'https://www.youtube.com/shorts/';
    else if (type.includes('youtube')) path = 'https://youtu.be/';
    else if (type.includes('tiktok')) path = 'https://www.tiktok.com/player/v1/';
    else path = 'https://www.instagram.com/reel/';
    if (/^[\w-]+$/.test(videoId) && videoId) media = detectVideo(path + videoId);
  }
  const ts = data.ts?.toMillis?.() ?? (typeof data.ts === 'number' ? data.ts : Date.parse(data.ts) || 0);
  return {
    id,
    title: String(data.title || 'Untitled video'),
    category: String(data.category || 'Uncategorized').trim() || 'Uncategorized',
    desc: String(data.desc || ''),
    thumbnailUrl: httpsUrl(data.thumbnailUrl)?.href || '',
    ts,
    platform: media?.platform || '',
    videoId: media?.videoId || '',
    url: media?.url || ''
  };
}
