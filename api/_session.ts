// Session = Hevy tokens in an AES-GCM encrypted, httpOnly cookie. No database needed.
// Env: HEVY_CLIENT_ID, HEVY_CLIENT_SECRET, optional SESSION_SECRET (defaults to a key derived from the client secret).

export type Session = {
  access_token: string;
  refresh_token: string;
  expires_at: number; // ms epoch
  user_id: string;
  username: string;
};

const COOKIE = 'hpc_session';
const enc = new TextEncoder();
const dec = new TextDecoder();

export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name}`);
  return v;
}

async function key() {
  const secret = process.env.SESSION_SECRET || 'hpc-session:' + env('HEVY_CLIENT_SECRET');
  const raw = await crypto.subtle.digest('SHA-256', enc.encode(secret));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));

export async function seal(s: Session): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(), enc.encode(JSON.stringify(s))));
  return b64(iv) + '.' + b64(ct);
}

export async function unseal(v: string): Promise<Session | null> {
  try {
    const [iv, ct] = v.split('.').map(unb64);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await key(), ct);
    return JSON.parse(dec.decode(pt));
  } catch {
    return null;
  }
}

export function getCookie(req: Request, name: string): string | null {
  const m = (req.headers.get('cookie') ?? '').match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : null;
}

export const cookie = (name: string, value: string, maxAge: number) =>
  `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

export const sessionCookie = async (s: Session) => cookie(COOKIE, await seal(s), 60 * 60 * 24 * 60);
export const clearSession = () => cookie(COOKIE, '', 0);

export async function readSession(req: Request) {
  const v = getCookie(req, COOKIE);
  return v ? unseal(v) : null;
}

/** Exchange a code or refresh token at Hevy. */
export async function tokenRequest(params: Record<string, string>) {
  const body = new URLSearchParams({ ...params, client_id: env('HEVY_CLIENT_ID'), client_secret: env('HEVY_CLIENT_SECRET') });
  const res = await fetch('https://hevy.com/api/token', { method: 'POST', body });
  if (!res.ok) throw new Error(`Hevy token request failed: ${res.status}`);
  return (await res.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
    user_id?: string;
    username?: string;
  };
}

/** Refresh when within 2 minutes of expiry. Returns the session and whether it changed. */
export async function fresh(s: Session): Promise<{ s: Session; changed: boolean }> {
  if (Date.now() < s.expires_at - 120_000) return { s, changed: false };
  const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: s.refresh_token });
  return {
    s: { ...s, access_token: t.access_token, refresh_token: t.refresh_token, expires_at: Date.now() + t.expires_in * 1000 },
    changed: true,
  };
}
