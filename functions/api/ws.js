import { callDO } from '../_lib/stub.js';

export function onRequestGet({ request, env, data }) {
  if (request.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
  // Cross-site WebSocket hijacking guard: cookies are sent cross-origin, so check Origin.
  const origin = request.headers.get('Origin');
  if (!origin || new URL(origin).host !== new URL(request.url).host) return new Response('forbidden', { status: 403 });
  if (!data.hadCookie) return new Response('no session', { status: 401 });
  return callDO(env, data.uid, '/ws', { method: 'GET', headers: request.headers });
}
