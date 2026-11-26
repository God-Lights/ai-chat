// Anonymous identity: random 128-bit id in an HttpOnly cookie. Only runs for /api/* (see public/_routes.json).
const COOKIE_RE = /(?:^|;\s*)uid=([a-f0-9]{32})(?:;|$)/;

export async function onRequest({ request, next, data }) {
  const m = (request.headers.get('cookie') || '').match(COOKIE_RE);
  data.hadCookie = !!m;
  data.uid = m ? m[1] : [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

  const res = await next();
  if (res.status === 101) return res; // never re-wrap a WebSocket upgrade

  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'no-store');
  if (!m) {
    const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
    out.headers.append('Set-Cookie', `uid=${data.uid}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}`);
  }
  return out;
}
