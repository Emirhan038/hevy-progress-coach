import { cookie, env } from './_session.js';

export function GET(req: Request) {
  const origin = new URL(req.url).origin;
  const state = crypto.randomUUID();
  const url = new URL('https://hevy.com/oauth/authorize');
  url.searchParams.set('client_id', env('HEVY_CLIENT_ID'));
  url.searchParams.set('redirect_uri', `${origin}/api/callback`);
  url.searchParams.set('state', state);
  return new Response(null, {
    status: 302,
    headers: { location: url.toString(), 'set-cookie': cookie('hpc_state', state, 600) },
  });
}
