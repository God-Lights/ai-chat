import { callDO, ID_RE } from '../../_lib/stub.js';

export async function onRequestGet({ env, data, params }) {
  if (!ID_RE.test(params.id)) return new Response('bad id', { status: 400 });
  const chat = await env.DB.prepare('SELECT id, title FROM chats WHERE id = ? AND user_id = ?').bind(params.id, data.uid).first();
  if (!chat) return new Response('not found', { status: 404 });
  const { results } = await env.DB.prepare('SELECT id, role, content FROM messages WHERE chat_id = ? ORDER BY seq').bind(params.id).all();
  return Response.json({ chat, messages: results });
}

export function onRequestDelete({ env, data, params }) {
  if (!ID_RE.test(params.id)) return new Response('bad id', { status: 400 });
  return callDO(env, data.uid, '/delete?chat=' + encodeURIComponent(params.id), { method: 'POST' });
}
