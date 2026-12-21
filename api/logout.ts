import { clearSession } from './_session.js';

export function GET() {
  return new Response(null, { status: 302, headers: { location: '/', 'set-cookie': clearSession() } });
}
