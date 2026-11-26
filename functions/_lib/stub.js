export const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

/** Call the per-user ChatSession Durable Object. */
export function callDO(env, uid, path, init = {}) {
  const stub = env.CHAT_SESSION.get(env.CHAT_SESSION.idFromName(uid));
  const headers = new Headers(init.headers || {});
  headers.set('x-uid', uid); // set last: a client-supplied value must never win
  return stub.fetch('https://do' + path, { ...init, headers });
}
