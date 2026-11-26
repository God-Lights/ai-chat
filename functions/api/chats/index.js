import { callDO } from '../../_lib/stub.js';

export async function onRequestGet({ env, data }) {
  const { results } = await env.DB
    .prepare('SELECT id, title, updated_at FROM chats WHERE user_id = ? ORDER BY updated_at DESC LIMIT 200')
    .bind(data.uid)
    .all();
  return Response.json({ chats: results });
}

export function onRequestDelete({ env, data }) {
  return callDO(env, data.uid, '/delete-all', { method: 'POST' });
}
