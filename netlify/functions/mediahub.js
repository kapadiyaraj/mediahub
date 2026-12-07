import { firebase, clientConfig, localMode } from '../../lib/firebase.js';
import { libraryAction } from '../../lib/library.js';
import { smtpDelivery, notifyLogin } from '../../lib/mail.js';
import { HttpError, requireValue } from '../../lib/validation.js';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
export const config = { path: '/api/*' };
export default async function handle(request, context = {}) {
  try {
    const action = new URL(request.url).pathname.slice('/api/'.length);
    if (action === 'config' && request.method === 'GET') return Response.json(clientConfig(), { headers });
    requireValue(request.method === 'POST', 405, 'Use POST for this request.');
    const bearer = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/)?.[1];
    requireValue(bearer, 401, 'Sign in to continue.');
    const { auth, db } = firebase();
    let identity;
    try { identity = await auth.verifyIdToken(bearer, true); }
    catch { throw new HttpError(401, 'Sign in again to continue.'); }
    requireValue(request.headers.get('content-type')?.startsWith('application/json'), 415, 'Send a JSON request.');
    const raw = await request.text();
    requireValue(raw.length <= 24000, 413, 'The submitted form is too large.');
    let data;
    try { data = JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid form data.'); }
    requireValue(data && typeof data === 'object' && !Array.isArray(data), 400, 'Invalid form data.');
    let result;
    if (action === 'login-notify') {
      let fallbackEmail = identity.email || '';
      if (!fallbackEmail) {
        const record = await auth.getUser(identity.uid).catch(() => null);
        fallbackEmail = record?.email || record?.providerData?.find(p => p.email)?.email || '';
      }
      result = await notifyLogin(db, identity, context.ip || 'local', smtpDelivery(localMode()),
        process.env.OWNER_NOTIFICATION_EMAIL, Date.now(), fallbackEmail);
    } else {
      result = await libraryAction(db, identity, action, data, request.headers.get('x-mediahub-vault'));
    }
    return Response.json(result, { headers });
  } catch (error) {
    const known = error instanceof HttpError;
    return Response.json({ error: known ? error.message : 'MediaHub is unavailable. Check the server configuration and try again.' },
      { status: known ? error.status : 503, headers });
  }
}
