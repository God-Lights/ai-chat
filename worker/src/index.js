import { DurableObject } from 'cloudflare:workers';

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const UID_RE = /^[a-f0-9]{32}$/;
const MAX_TEXT = 4000;
const MAX_CHATS = 200;
const MAX_MSGS = 400;
const HISTORY = 20;
const RATE = { n: 20, ms: 60_000 };

/* ---------- fake model (swap generateReply for a real LLM call) ---------- */
const replies = [
  { k: /안녕|hello|hi\b|하이/i, a: '안녕하세요! 😊 만나서 반갑습니다.\n\n오늘은 어떤 도움이 필요하신가요? 글쓰기, 코딩, 아이디어 정리 등 무엇이든 말씀해 주세요.' },
  { k: /코드|code|함수|python|javascript|js|파이썬/i, a: '간단한 예시를 만들어 봤어요.\n\n```python\ndef fibonacci(n):\n    a, b = 0, 1\n    for _ in range(n):\n        yield a\n        a, b = b, a + b\n\nprint(list(fibonacci(10)))\n```\n\n- `yield`를 써서 메모리를 아끼는 **제너레이터**입니다.\n- 출력: `[0, 1, 1, 2, 3, 5, 8, 13, 21, 34]`\n\n다른 언어로도 바꿔 드릴까요?' },
  { k: /요약|summar/i, a: '요약할 내용을 붙여 넣어 주세요. 아래 형식으로 정리해 드릴게요.\n\n1. **핵심 한 줄**\n2. **주요 포인트** 3가지\n3. **다음 할 일**' },
  { k: /메일|이메일|email/i, a: '이메일 초안입니다.\n\n> 안녕하세요, 지난 회의에서 논의한 내용을 정리해 공유드립니다. 확인 후 의견 주시면 감사하겠습니다.\n\n톤(공손하게/간결하게)이나 수신자를 알려 주시면 더 다듬어 드릴게요.' },
  { k: /아이디어|추천|idea/i, a: '몇 가지 아이디어를 드려요.\n\n- **작게 시작하기**: 이번 주말에 만들 수 있는 최소 버전부터\n- **주변 문제 찾기**: 내가 가장 자주 불편한 것\n- **기존 것 결합하기**: 두 서비스를 하나로 묶기\n\n관심 분야를 알려 주시면 더 구체적으로 제안할게요.' },
];
const fallbacks = [
  '좋은 질문이에요. 한 가지씩 같이 살펴볼게요.\n\n먼저 **무엇을 이루고 싶은지**를 정리하면 방향이 선명해집니다. 지금 상황과 원하는 결과를 조금 더 알려 주실 수 있나요?',
  '이해했어요. 정리하면 이렇습니다.\n\n1. 현재 상황을 확인하고\n2. 가능한 선택지를 나열한 뒤\n3. 가장 부담이 적은 것부터 시도해 보는 방식이 좋겠어요.\n\n원하시면 각 단계를 더 자세히 풀어 드릴게요.',
  '흥미로운 주제네요! 관련해서 몇 가지 관점이 있어요.\n\n- 장점과 단점을 먼저 나눠 보기\n- 작은 실험으로 검증하기\n- 결과를 기록하며 개선하기\n\n어느 부분이 가장 궁금하세요?',
];
function generateReply(history) {
  const last = [...history].reverse().find((m) => m.role === 'user');
  const t = last ? last.content : '';
  const hit = replies.find((r) => r.k.test(t));
  return hit ? hit.a : fallbacks[Math.floor(Math.random() * fallbacks.length)];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rid = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * One instance per user (idFromName(uid)).
 * - owns every WebSocket of that user (tabs / devices sharing the cookie)
 * - serialises replies: only one stream at a time, so state can't interleave
 * - is the single writer to D1 for messages
 */
export class ChatSession extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.stream = null; // { chatId, id, phase, text, abort, deleted }
    this.hits = [];
    // keep-alive pings are answered without waking the object
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    const uid = request.headers.get('x-uid');
    if (!uid || !UID_RE.test(uid)) return new Response('bad uid', { status: 400 });
    const url = new URL(request.url);

    if (url.pathname === '/ws') return this.connect(request, uid);
    if (request.method === 'POST' && url.pathname === '/delete') return this.remove(uid, url.searchParams.get('chat'));
    if (request.method === 'POST' && url.pathname === '/delete-all') return this.remove(uid, null);
    return new Response('not found', { status: 404 });
  }

  /* ----- websocket ----- */
  connect(request, uid) {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const sockets = this.ctx.getWebSockets();
    if (sockets.length >= 10) { try { sockets[0].close(1008, 'too many connections'); } catch {} }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ uid });
    const s = this.stream;
    server.send(JSON.stringify({ t: 'hello', live: s ? { chatId: s.chatId, id: s.id, phase: s.phase, text: s.text } : null }));
    return new Response(null, { status: 101, webSocket: client });
  }

  broadcast(msg) {
    const data = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) { try { ws.send(data); } catch {} }
  }
  reply_(ws, msg) { try { ws.send(JSON.stringify(msg)); } catch {} }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 16_384) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const att = ws.deserializeAttachment();
    if (!att || !m || typeof m !== 'object') return;
    try {
      if (m.t === 'send') await this.onSend(ws, att.uid, m);
      else if (m.t === 'retry') await this.onRetry(ws, att.uid, m);
      else if (m.t === 'stop') { if (this.stream) this.stream.abort = true; }
    } catch (e) {
      console.error('ws handler', e);
      this.stream = null;
      this.reply_(ws, { t: 'error', code: 'server' });
    }
  }
  webSocketClose(ws, code) { try { ws.close(code === 1005 ? 1000 : code); } catch {} }

  allow() {
    const now = Date.now();
    this.hits = this.hits.filter((t) => now - t < RATE.ms);
    if (this.hits.length >= RATE.n) return false;
    this.hits.push(now);
    return true;
  }

  /* ----- actions ----- */
  async onSend(ws, uid, m) {
    const { chatId, mid, text } = m;
    if (!ID_RE.test(chatId || '') || !ID_RE.test(mid || '') || typeof text !== 'string') return this.reply_(ws, { t: 'error', code: 'bad_request' });
    const body = text.trim();
    if (!body || body.length > MAX_TEXT) return this.reply_(ws, { t: 'error', code: 'bad_text' });
    if (this.stream) return this.reply_(ws, { t: 'error', code: 'busy' });
    if (!this.allow()) return this.reply_(ws, { t: 'error', code: 'rate' });

    // claim the slot synchronously, before any await
    const s = (this.stream = { chatId, id: rid(), phase: 'thinking', text: '', abort: false, deleted: false });
    const db = this.env.DB;
    const now = Date.now();
    try {
      const chat = await db.prepare('SELECT user_id, title FROM chats WHERE id = ?').bind(chatId).first();
      let title;
      if (chat) {
        if (chat.user_id !== uid) throw this.fail('forbidden');
        const n = await db.prepare('SELECT COUNT(*) AS c FROM messages WHERE chat_id = ?').bind(chatId).first('c');
        if (n >= MAX_MSGS) throw this.fail('limit');
        title = chat.title;
      } else {
        const n = await db.prepare('SELECT COUNT(*) AS c FROM chats WHERE user_id = ?').bind(uid).first('c');
        if (n >= MAX_CHATS) throw this.fail('limit');
        title = body.replace(/\s+/g, ' ').slice(0, 40);
        await db.prepare('INSERT INTO chats (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').bind(chatId, uid, title, now, now).run();
      }
      try {
        await db.batch([
          db.prepare('INSERT INTO messages (id, chat_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)').bind(mid, chatId, 'user', body, now),
          db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(now, chatId),
        ]);
      } catch { throw this.fail('bad_request'); }
      this.broadcast({ t: 'user', chatId, title, updated_at: now, msg: { id: mid, role: 'user', content: body } });
    } catch (e) {
      this.stream = null;
      if (e && e.code) return this.reply_(ws, { t: 'error', code: e.code });
      throw e;
    }
    await this.generate(s);
  }

  async onRetry(ws, uid, m) {
    const { chatId } = m;
    if (!ID_RE.test(chatId || '')) return this.reply_(ws, { t: 'error', code: 'bad_request' });
    if (this.stream) return this.reply_(ws, { t: 'error', code: 'busy' });
    if (!this.allow()) return this.reply_(ws, { t: 'error', code: 'rate' });
    const s = (this.stream = { chatId, id: rid(), phase: 'thinking', text: '', abort: false, deleted: false });
    const db = this.env.DB;
    try {
      const chat = await db.prepare('SELECT user_id FROM chats WHERE id = ?').bind(chatId).first();
      if (!chat || chat.user_id !== uid) throw this.fail('forbidden');
      const last = await db.prepare('SELECT id, role FROM messages WHERE chat_id = ? ORDER BY seq DESC LIMIT 1').bind(chatId).first();
      if (!last) throw this.fail('bad_request');
      if (last.role === 'assistant') {
        await db.prepare('DELETE FROM messages WHERE id = ?').bind(last.id).run();
        this.broadcast({ t: 'popped', chatId, id: last.id });
      }
    } catch (e) {
      this.stream = null;
      if (e && e.code) return this.reply_(ws, { t: 'error', code: e.code });
      throw e;
    }
    await this.generate(s);
  }

  fail(code) { return Object.assign(new Error(code), { code }); }

  /** Streams a reply to all sockets, then persists it. Always clears this.stream. */
  async generate(s) {
    const db = this.env.DB;
    try {
      this.broadcast({ t: 'thinking', chatId: s.chatId, id: s.id });
      const { results } = await db.prepare('SELECT role, content FROM messages WHERE chat_id = ? ORDER BY seq DESC LIMIT ?').bind(s.chatId, HISTORY).all();
      const chars = Array.from(generateReply(results.reverse())); // code points: never split emoji

      const until = Date.now() + 700 + Math.random() * 500;
      while (Date.now() < until && !s.abort) await sleep(50);

      if (!s.abort) {
        s.phase = 'streaming';
        this.broadcast({ t: 'start', chatId: s.chatId, id: s.id });
        for (let i = 0; i < chars.length && !s.abort; ) {
          const chunk = chars.slice(i, (i += 1 + Math.floor(Math.random() * 3))).join('');
          s.text += chunk;
          this.broadcast({ t: 'delta', chatId: s.chatId, id: s.id, text: chunk });
          await sleep(22);
        }
      }
      if (s.text && !s.deleted) {
        const now = Date.now();
        await db.batch([
          db.prepare('INSERT INTO messages (id, chat_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)').bind(s.id, s.chatId, 'assistant', s.text, now),
          db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').bind(now, s.chatId),
        ]);
      }
    } catch (e) {
      console.error('generate', e);
      this.broadcast({ t: 'error', code: 'server' });
    } finally {
      this.stream = null;
      this.broadcast({ t: 'done', chatId: s.chatId, id: s.id });
    }
  }

  /** chatId === null → delete everything the user owns. */
  async remove(uid, chatId) {
    const db = this.env.DB;
    if (chatId !== null && !ID_RE.test(chatId || '')) return new Response('bad id', { status: 400 });
    if (this.stream && (chatId === null || this.stream.chatId === chatId)) {
      this.stream.abort = true;
      this.stream.deleted = true;
    }
    if (chatId === null) {
      await db.batch([
        db.prepare('DELETE FROM messages WHERE chat_id IN (SELECT id FROM chats WHERE user_id = ?)').bind(uid),
        db.prepare('DELETE FROM chats WHERE user_id = ?').bind(uid),
      ]);
      this.broadcast({ t: 'deleted', all: true });
    } else {
      await db.batch([
        db.prepare('DELETE FROM messages WHERE chat_id IN (SELECT id FROM chats WHERE id = ? AND user_id = ?)').bind(chatId, uid),
        db.prepare('DELETE FROM chats WHERE id = ? AND user_id = ?').bind(chatId, uid),
      ]);
      this.broadcast({ t: 'deleted', chatId });
    }
    return new Response(null, { status: 204 });
  }
}

export default {
  fetch() { return new Response('ai-chat durable object worker', { status: 404 }); },
};
