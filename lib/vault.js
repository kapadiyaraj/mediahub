import { randomBytes, createHash } from 'node:crypto';
import { requireValue } from './validation.js';

export const IDLE_MS = 5 * 60_000;
export const digest = value => createHash('sha256').update(value).digest('hex');
const nonce = () => randomBytes(32).toString('base64url');

export function challenge(ref, tx, identity, now) {
  const value = nonce();
  const issued = Math.max(Math.floor(now / 1000), identity.auth_time);
  tx.set(ref, { challenge: digest(value), issued, until: now + 120_000 });
  return { challenge: value, waitMs: Math.max(0, (issued + 1) * 1000 - now) + 150 };
}

export function verifyReauth(state, identity, provided, now, message = 'Start again and verify your account to open the vault.') {
  requireValue(typeof provided === 'string' && state.challenge === digest(provided) && state.until > now &&
    identity.auth_time > state.issued && identity.auth_time <= Math.floor(now / 1000) + 5 &&
    ['password', 'google.com'].includes(identity.firebase?.sign_in_provider),
    403, message);
}

export function unlock(ref, tx, state, identity, provided, now) {
  verifyReauth(state, identity, provided, now);
  const token = nonce();
  tx.set(ref, { session: digest(token), authTime: identity.auth_time, expires: now + IDLE_MS });
  return { token, expires: now + IDLE_MS };
}

export function checkSession(state, token, identity, now, allowNewerAuthAfter = null) {
  const authMatches = state.authTime === identity.auth_time ||
    (allowNewerAuthAfter !== null && identity.auth_time > allowNewerAuthAfter);
  requireValue(typeof token === 'string' && token.length === 43 && digest(token) === state.session &&
    authMatches && state.expires > now, 423, 'Your vault is locked.');
}
