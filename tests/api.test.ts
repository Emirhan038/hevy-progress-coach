import { beforeAll, describe, expect, it } from 'vitest';
import { seal, unseal } from '../api/_session';
import { GET as login } from '../api/login';
import { GET as proxy, PUT } from '../api/hevy';

beforeAll(() => {
  process.env.HEVY_CLIENT_ID = 'cid';
  process.env.HEVY_CLIENT_SECRET = 'secret';
  process.env.SESSION_SECRET = 'test-session-secret';
});

describe('api', () => {
  it('session cookie round-trips and rejects tampering', async () => {
    const s = { access_token: 'a', refresh_token: 'r', expires_at: 1, user_id: 'u', username: 'n' };
    const v = await seal(s);
    expect(await unseal(v)).toEqual(s);
    expect(await unseal(v.slice(0, -2) + 'xx')).toBeNull();
  });

  it('login redirects to Hevy with our callback and a state cookie', () => {
    const res = login(new Request('https://app.example/api/login'));
    const loc = new URL(res.headers.get('location')!);
    expect(loc.origin + loc.pathname).toBe('https://hevy.com/oauth/authorize');
    expect(loc.searchParams.get('redirect_uri')).toBe('https://app.example/api/callback');
    expect(res.headers.get('set-cookie')).toContain(`hpc_state=${loc.searchParams.get('state')}`);
  });

  it('proxy refuses without a session and refuses paths outside the allowlist', async () => {
    expect((await proxy(new Request('https://app.example/api/hevy?path=/v1/workouts'))).status).toBe(401);
    const cookie = `hpc_session=${encodeURIComponent(await seal({ access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 3600e3, user_id: 'u', username: 'n' }))}`;
    const bad = new Request('https://app.example/api/hevy?path=/v1/body_measurements', { headers: { cookie } });
    expect((await proxy(bad)).status).toBe(403);
  });

  it('proxy refuses a routine change sent from another site', async () => {
    const cookie = `hpc_session=${encodeURIComponent(await seal({ access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 3600e3, user_id: 'u', username: 'n' }))}`;
    const req = new Request('https://app.example/api/hevy?path=/v1/routines/r1', { method: 'PUT', body: '{}', headers: { cookie, origin: 'https://evil.example' } });
    expect((await PUT(req)).status).toBe(403);
  });
});
