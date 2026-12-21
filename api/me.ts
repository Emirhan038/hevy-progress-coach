// Who is connected. Also the one place that refreshes an expiring token, so the page's
// parallel API calls that follow never race to use the same single-use refresh token.
import { clearSession, fresh, readSession, sessionCookie } from './_session.js';

export async function GET(req: Request) {
  const s = await readSession(req);
  if (!s) return Response.json({ connected: false });
  try {
    const { s: next, changed } = await fresh(s);
    const headers = new Headers({ 'cache-control': 'no-store' });
    if (changed) headers.append('set-cookie', await sessionCookie(next));
    return Response.json({ connected: true, username: next.username }, { headers });
  } catch {
    // Refresh token revoked or expired (for example the user disconnected the app in Hevy).
    return Response.json({ connected: false, expired: true }, { headers: { 'set-cookie': clearSession() } });
  }
}
