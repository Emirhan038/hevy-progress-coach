// Narrow proxy to the Hevy API: the browser never sees the access token.
// /api/hevy?path=/v1/workouts&page=1&pageSize=10
import { clearSession, fresh, readSession, sessionCookie } from './_session.js';

const ALLOWED: [string, RegExp][] = [
  ['GET', /^\/v1\/workouts(\/[\w-]+)?$/],
  ['GET', /^\/v1\/exercise_history\/[\w-]+$/],
  ['GET', /^\/v1\/routines(\/[\w-]+)?$/],
  ['GET', /^\/v1\/user\/info$/],
  ['PUT', /^\/v1\/routines\/[\w-]+$/], // only when the user taps ✓
];

async function handle(req: Request) {
  const session = await readSession(req);
  if (!session) return Response.json({ error: 'not_connected' }, { status: 401 });

  const url = new URL(req.url);
  // Writes only from our own page (SameSite cookies already block other sites; this is belt and braces).
  const origin = req.headers.get('origin');
  if (req.method !== 'GET' && origin && origin !== url.origin) return Response.json({ error: 'bad_origin' }, { status: 403 });
  const path = url.searchParams.get('path') ?? '';
  if (!ALLOWED.some(([m, re]) => m === req.method && re.test(path)))
    return Response.json({ error: 'not_allowed' }, { status: 403 });
  url.searchParams.delete('path');

  let s = session;
  let changed = false;
  try {
    ({ s, changed } = await fresh(session));
  } catch {
    return Response.json({ error: 'expired' }, { status: 401, headers: { 'set-cookie': clearSession() } });
  }
  const upstream = await fetch(`https://api.hevyapp.com${path}?${url.searchParams}`, {
    method: req.method,
    headers: { authorization: `Bearer ${s.access_token}`, 'content-type': 'application/json' },
    body: req.method === 'PUT' ? await req.text() : undefined,
  });
  const headers = new Headers({
    'content-type': upstream.headers.get('content-type') ?? 'application/json',
    'cache-control': 'no-store',
  });
  if (changed) headers.append('set-cookie', await sessionCookie(s));
  return new Response(upstream.body, { status: upstream.status, headers });
}

export const GET = handle;
export const PUT = handle;
