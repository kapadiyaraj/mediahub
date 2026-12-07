import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { firebase } from '../lib/firebase.js';

const base = 'http://127.0.0.1:8888';
const executablePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => p && existsSync(p));

async function setup(t) {
  assert.equal((await (await fetch(base + '/api/config')).json()).projectId, 'demo-mediahub');
  assert.ok(executablePath, 'Set CHROME_PATH to a Chromium browser.');
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-gpu'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  // Third-party media availability is outside the emulator test. Check the iframe URLs locally.
  await context.route(/^https:\/\/(i\.ytimg\.com|www\.(youtube-nocookie|instagram|tiktok)\.com)\//, route => route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('dialog', dialog => dialog.accept());
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  t.after(async () => {
    if (!t.passed && !page.isClosed()) {
      t.diagnostic(JSON.stringify({ errors, authError: await page.locator('#authError').textContent(),
        toast: await page.locator('#toast').textContent() }));
    }
  });
  await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/config')), page.goto(base)]);
  const mail = 'browser-' + randomUUID() + '@example.test';
  process.env.MEDIAHUB_LOCAL = '1';
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
  t.after(async () => {
    const { auth, db } = firebase();
    const account = await auth.getUserByEmail(mail).catch(() => null);
    if (account) { await db.recursiveDelete(db.collection('users').doc(account.uid)); await auth.deleteUser(account.uid); }
  });
  return { page, context, mail, errors };
}

test('Desktop and mobile library workflow with category-only privacy', async t => {
  const { page, mail, errors } = await setup(t);
  const password = 'Browser-local-password!';
  let notifications = 0;
  page.on('request', r => { if (r.url().endsWith('/api/login-notify')) notifications++; });

  await mkdir('.local/previews', { recursive: true });
  await page.screenshot({ path: '.local/previews/signin.png' });

  await page.click('#signupTab');
  await page.fill('#signupEmail', mail);
  await page.fill('#signupPass', password);
  await page.click('#signupForm button[type=submit]');
  await page.waitForSelector('#appPage:visible');

  // Verify no single-video privacy checkbox exists in Add Video modal.
  await page.click('#addBtn');
  assert.equal(await page.locator('#privateVideo').count(), 0);
  await page.fill('#videoTitle', 'Landscape sample');
  await page.fill('#videoUrl', 'https://www.youtube.com/watch?v=ABCDEFGHIJK');
  await page.selectOption('#videoCategory', '__new__');
  await page.fill('#newCategory', 'Travel');
  await page.click('#saveBtn');
  await page.waitForSelector('.video-card');
  assert.equal(await page.textContent('#totalCount'), '1');
  assert.equal(await page.locator('[data-action=protect]').count(), 0);

  await page.click('[data-action=play]');
  assert.equal(await page.locator('#previewStage iframe').getAttribute('src'), 'https://www.youtube-nocookie.com/embed/ABCDEFGHIJK');
  const ratio = await page.locator('#previewStage').evaluate(el => Math.round(el.clientWidth / el.clientHeight * 100));
  assert.ok(ratio >= 175 && ratio <= 180, 'Expected ~16:9 aspect ratio, got ' + ratio);
  await page.click('#listView');
  assert.ok(await page.locator('.video-grid.list-view').isVisible());
  await page.click('#gridView');
  await page.fill('#searchInput', 'unrelated');
  await page.waitForSelector('.empty');
  await page.fill('#searchInput', 'landscape');
  await page.waitForSelector('.video-card');
  await page.fill('#searchInput', '');
  await page.waitForSelector('.video-card');

  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Overflow at width ' + width);
    assert.equal(await page.locator('.mobile-nav').isVisible(), width <= 600);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('[data-action=play]');
  assert.ok(await page.locator('#previewPanel.mobile-open').isVisible());
  await page.screenshot({ path: '.local/previews/mobile.png' });
  await page.click('#closePreview');
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.screenshot({ path: '.local/previews/desktop.png' });

  // Convert existing public category "Travel" to Private Vault.
  await page.click('.sidebar [data-dialog="collectionsModal"]');
  await page.click('#collectionList [data-collection="0"]');
  await page.waitForFunction(() => document.getElementById('totalCount').textContent === '0');
  await page.click('#collectionsModal [data-close="collectionsModal"]');

  async function enterVault() {
    await page.click('.sidebar [data-dialog="vaultModal"]');
    await page.fill('#vaultPassword', password);
    await page.click('#vaultSubmitBtn');
    await page.waitForSelector('#leaveVault:visible');
    await page.waitForSelector('.video-card');
  }

  await enterVault();
  await page.click('[data-action=play]');
  await page.reload();
  await page.waitForSelector('#appPage:visible');
  assert.equal(await page.locator('.video-card').count(), 0);
  assert.equal(await page.locator('#previewStage iframe').count(), 0);
  assert.equal(notifications, 1);

  await enterVault();
  await page.clock.install();
  await page.click('[data-action=play]');
  await page.clock.fastForward(300001);
  await page.waitForSelector('#leaveVault', { state: 'hidden' });
  assert.equal(await page.locator('#previewStage iframe').count(), 0);
  assert.equal(await page.locator('.video-card').count(), 0);

  await page.click('#logoutBtn');
  await page.waitForSelector('#loginForm:visible');
  await page.fill('#loginEmail', mail);
  await page.fill('#loginPass', password);
  await page.click('#loginForm button[type=submit]');
  await page.waitForSelector('#appPage:visible');
  assert.equal(notifications, 2);
  assert.deepEqual(errors, []);
});

test('Google popup, direct library entry and private category creation', async t => {
  const { page, context, mail, errors } = await setup(t);
  const openPopup = async click => {
    const [popup] = await Promise.all([context.waitForEvent('page'), page.click(click)]);
    await popup.waitForURL(/127\.0\.0\.1:9099/);
    return popup;
  };
  const login = await openPopup('#googleLoginBtn');
  await login.click('#add-account-button');
  await login.fill('#email-input', mail);
  await login.fill('#display-name-input', 'Google Tester');
  await login.click('#sign-in');
  await page.waitForSelector('#appPage:visible');

  // Create a private category directly from normal library.
  await page.click('.sidebar [data-dialog="collectionsModal"]');
  await page.fill('#categoryName', 'Private travel');
  await page.check('#newCategoryPrivate');
  await page.click('#createCategoryBtn');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#collectionList [data-collection]').count(), 0);
  await page.click('#collectionsModal [data-close="collectionsModal"]');

  // Verify Google reauthentication opens Private Vault and sees "Private travel".
  await page.click('.sidebar [data-dialog="vaultModal"]');
  const verify = await openPopup('#vaultSubmitBtn');
  await verify.getByText(mail, { exact: true }).click();
  await page.waitForSelector('#leaveVault:visible');
  assert.equal(await page.locator('#vaultPassword').isVisible(), false);

  await page.click('#addBtn');
  await page.fill('#videoTitle', 'Inherited protection');
  await page.fill('#videoUrl', 'https://www.instagram.com/reel/Cab_12-/');
  await page.selectOption('#videoCategory', { label: 'Private travel' });
  await page.click('#saveBtn');
  await page.waitForSelector('.video-card');
  // Instagram card without custom thumbnail renders embedded poster iframe.
  assert.equal(await page.locator('.video-card .poster iframe').getAttribute('src'), 'https://www.instagram.com/reel/Cab_12-/embed/');

  // Make "Private travel" public from Vault -> requires Google reauthentication.
  await page.click('.sidebar [data-dialog="collectionsModal"]');
  await page.click('#collectionList [data-collection="0"]');
  await page.waitForSelector('#vaultModal.show');
  const unprotectVerify = await openPopup('#vaultSubmitBtn');
  await unprotectVerify.getByText(mail, { exact: true }).click();
  await page.waitForFunction(() => document.getElementById('totalCount').textContent === '0');
  await page.click('#leaveVault');
  await page.waitForSelector('#leaveVault', { state: 'hidden' });
  await page.waitForSelector('.video-card');
  assert.equal(await page.locator('.card-title').textContent(), 'Inherited protection');
  assert.deepEqual(errors, []);
});
