import { cookie, getCookie, sessionCookie, tokenRequest } from './_session.js';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const home = (q: string) => new Response(null, { status: 302, headers: { location: `/?${q}` } });
  if (url.searchParams.get('error')) return home('connect=declined');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state || state !== getCookie(req, 'hpc_state')) return home('connect=failed');

  const t = await tokenRequest({ grant_type: 'authorization_code', code });
  const headers = new Headers({ location: '/?connect=ok' });
  headers.append(
    'set-cookie',
    await sessionCookie({
      access_token: t.access_token,
      refresh_token: t.refresh_token,
      expires_at: Date.now() + t.expires_in * 1000,
      user_id: t.user_id ?? '',
      username: t.username ?? '',
    }),
  );
  headers.append('set-cookie', cookie('hpc_state', '', 0));
  return new Response(null, { status: 302, headers });
}
