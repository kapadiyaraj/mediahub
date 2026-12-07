import test from 'node:test';
import assert from 'node:assert/strict';
import { detectVideo, embedUrl, filterVideos } from '../public/js/media.js';
import { readVideo, videoInput } from '../lib/validation.js';
import { challenge, unlock, checkSession, IDLE_MS } from '../lib/vault.js';

const links = [
  ['https://www.instagram.com/reel/Cab_12-/', 'instagram', 'Cab_12-'],
  ['https://www.instagram.com/reels/Cab_12-/?utm_source=share', 'instagram', 'Cab_12-'],
  ['https://www.youtube.com/shorts/ABCDEFGHIJK', 'shorts', 'ABCDEFGHIJK'],
  ['https://m.youtube.com/watch?v=ABCDEFGHIJK&t=32', 'youtube', 'ABCDEFGHIJK'],
  ['https://youtu.be/ABCDEFGHIJK?si=abc', 'youtube', 'ABCDEFGHIJK'],
  ['https://www.tiktok.com/@example/video/1234567890123456789', 'tiktok', '1234567890123456789']
];

for (const [url, platform, id] of links) {
  test('Detect and embed ' + url, () => {
    const media = detectVideo(url);
    assert.equal(media.platform, platform);
    assert.equal(media.videoId, id);
    assert.ok(embedUrl(media).includes(id));
  });
}

test('Platform preference validates mismatches and supports YouTube Shorts override', () => {
  assert.equal(detectVideo('https://www.youtube.com/watch?v=ABCDEFGHIJK', 'shorts')?.platform, 'shorts');
  assert.equal(detectVideo('https://www.youtube.com/watch?v=ABCDEFGHIJK', 'instagram'), null);
  assert.equal(detectVideo('https://www.instagram.com/reel/Cab_12-/', 'instagram')?.platform, 'instagram');
});

test('Unsupported, malformed and non-HTTPS media links are rejected', () => {
  for (const url of ['http://youtu.be/ABCDEFGHIJK', 'https://example.com/watch?v=ABCDEFGHIJK',
    'https://youtube.com/watch?v=x', 'https://name@instagram.com/reel/a/', '', 'relative']) {
    assert.equal(detectVideo(url), null);
  }
});

test('TikTok share URL resolves to a canonical video', async () => {
  const form = { url: 'https://vm.tiktok.com/Zexample/', category: 'Dance', title: 'Dance' };
  const data = await videoInput(form, async () => new Response(null, { status: 302, headers: { location: links.at(-1)[0] } }));
  assert.equal(data.videoId, links.at(-1)[2]);
  await assert.rejects(videoInput(form, async () => new Response(null, { status: 302, headers: { location: 'https://example.com' } })));
});

test('Legacy ID-only records, timestamps and descriptions remain readable', () => {
  const v = readVideo('old', { reelId: 'Cab_12-', ts: { toMillis: () => 42 }, desc: 'caption' });
  assert.equal(v.platform, 'instagram');
  assert.equal(v.ts, 42);
  assert.equal(v.desc, 'caption');
  assert.equal(readVideo('old', { platform: 'YouTube Shorts', videoId: 'ABCDEFGHIJK' }).platform, 'shorts');
  assert.equal(readVideo('old', { platform: 'youtube-shorts', url: 'https://www.youtube.com/watch?v=ABCDEFGHIJK' }).platform, 'shorts');
});

test('Search combines title, description, category and platform filters', () => {
  const v = { title: 'Trip', desc: 'Beach', category: 'Travel', platform: 'shorts' };
  assert.deepEqual(filterVideos([v], 'shorts', 'travel', ' bEacH '), [v]);
  assert.deepEqual(filterVideos([v], 'youtube', '', ''), []);
});

test('Vault proof requires fresh authorization and sessions expire at five minutes', () => {
  const initial = { auth_time: 100, firebase: { sign_in_provider: 'password' } };
  let state;
  const tx = { set: (_, data) => { state = data; } };
  const issued = challenge(null, tx, initial, 100000);
  assert.throws(() => unlock(null, tx, state, initial, issued.challenge, 102000));
  const fresh = { ...initial, auth_time: 102 };
  const result = unlock(null, tx, state, fresh, issued.challenge, 102000);
  assert.doesNotThrow(() => checkSession(state, result.token, fresh, 102000 + IDLE_MS - 1));
  assert.throws(() => checkSession(state, result.token, fresh, 102000 + IDLE_MS));
  assert.throws(() => checkSession(state, result.token, initial, 103000));
  assert.throws(() => unlock(null, tx, state, fresh, issued.challenge, 103000));
});
