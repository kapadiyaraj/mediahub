import nodemailer from 'nodemailer';
import { digest } from './vault.js';
import { requireValue, HttpError } from './validation.js';

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = value => String(value ?? '').replace(/[&<>'"]/g, ch => entities[ch]);

export function smtpDelivery(local) {
  const env = process.env;
  if (!local && ![env.SMTP_HOST, env.SMTP_USER, env.SMTP_PASS, env.SMTP_FROM].every(Boolean)) {
    throw new HttpError(503, 'Login email is waiting for SMTP configuration.');
  }
  const port = Number(env.SMTP_PORT || 587);
  const transport = nodemailer.createTransport(local ? { streamTransport: true, buffer: true } : {
    host: env.SMTP_HOST, port, secure: port === 465, requireTLS: port !== 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    connectionTimeout: 6000, greetingTimeout: 6000, socketTimeout: 10000
  });
  return message => transport.sendMail({ ...message, from: local ? 'MediaHub <local@example.test>' : env.SMTP_FROM });
}

export async function notifyLogin(db, identity, ip, deliver, owner, now = Date.now(), fallbackEmail = '') {
  const authenticated = identity.auth_time * 1000;
  const email = String(identity.email || fallbackEmail || '').trim();
  const ownerEmail = String(owner || '').trim();
  requireValue((email || ownerEmail) && Number.isFinite(authenticated) && now - authenticated < 300000 &&
    authenticated <= now + 5000 && ['password', 'google.com'].includes(identity.firebase?.sign_in_provider),
    403, 'A recent sign-in is required.');

  const key = digest(identity.uid + '/' + identity.auth_time);
  const receipt = db.collection('mediahubLoginEvents').doc(key);
  const limits = db.collection('mediahubMailLimits');
  const hour = Math.floor(now / 3600000);
  const limitTarget = (email || ownerEmail).toLowerCase();
  const quotas = [
    [limits.doc(digest('address/' + limitTarget)), 6],
    [limits.doc(digest('source/' + ip)), 60]
  ];
  const accepted = await db.runTransaction(async tx => {
    if ((await tx.get(receipt)).exists) return false;
    const counters = await Promise.all(quotas.map(([ref]) => tx.get(ref)));
    const counts = counters.map(s => s.data()?.hour === hour ? s.data().count : 0);
    requireValue(counts.every((n, i) => n < quotas[i][1]), 429, 'Login notification rate limit reached.');
    quotas.forEach(([ref], i) => tx.set(ref, { hour, count: counts[i] + 1 }));
    tx.create(receipt, { status: 'reserved', timestamp: now });
    return true;
  });
  if (!accepted) return { status: 'already-processed' };

  const date = new Date(authenticated).toUTCString();
  const provider = identity.firebase?.sign_in_provider === 'google.com' ? 'Google' : 'Email/Password';
  const deliveries = [];

  if (email) {
    deliveries.push(deliver({
      to: { address: email, name: '' },
      subject: 'New sign-in to your MediaHub account',
      text: `You have signed in to your MediaHub account on ${date} via ${provider}. If this was unexpected, secure your sign-in account.`,
      html: `<div style="max-width:480px;padding:32px;font:16px Arial,sans-serif;color:#16161c;border:1px solid #e9e9ee;border-radius:18px"><b style="color:#fe2c55">MediaHub</b><h1 style="font-size:26px">You signed in</h1><p>Your MediaHub library was accessed on <b>${esc(date)}</b> (${esc(provider)}).</p><p>If you recognize this sign-in, no action is needed. If it was unexpected, secure your email or Google account and update your sign-in credentials.</p></div>`
    }));
  }

  if (ownerEmail && ownerEmail.toLowerCase() !== email.toLowerCase()) {
    const who = email || identity.name || identity.uid;
    deliveries.push(deliver({
      to: { address: ownerEmail, name: '' },
      subject: 'MediaHub: User signed in to your website',
      text: `User ${who} (${provider}) signed in to MediaHub on ${date}. UID: ${identity.uid}`,
      html: `<div style="max-width:480px;padding:32px;font:16px Arial,sans-serif;color:#16161c;border:1px solid #e9e9ee;border-radius:18px"><b style="color:#fe2c55">MediaHub Admin Alert</b><h1 style="font-size:24px">User signed in</h1><p>A user just signed in to your MediaHub website.</p><p><b>User:</b> ${esc(who)}<br><b>Method:</b> ${esc(provider)}<br><b>Time:</b> ${esc(date)}<br><b>UID:</b> ${esc(identity.uid)}</p></div>`
    }));
  }

  try {
    await Promise.all(deliveries);
    await receipt.update({ status: 'accepted' });
  } catch (err) {
    console.error('Login email delivery error:', err?.message || err);
    // A lost SMTP acknowledgement can follow successful delivery. Never resend it automatically.
    await receipt.update({ status: 'delivery-uncertain' });
    throw new HttpError(502, 'Signed in, but login email delivery could not be confirmed.');
  }
  return { status: 'accepted', recipient: email || null };
}
