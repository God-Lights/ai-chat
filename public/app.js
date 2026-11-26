(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const app = $('#app'), thread = $('#thread'), scroller = $('#scroller'), input = $('#input');
  const form = $('#form'), sendBtn = $('#send'), historyEl = $('#history'), titleEl = $('#chatTitle');
  const toBottom = $('#toBottom'), scrim = $('#scrim'), toastEl = $('#toast');

  const THEME_KEY = 'aichat.theme', CUR_KEY = 'aichat.current';
  const PLACEHOLDER = '오늘 어떤 도움이 필요하신가요?';
  const isDesktop = () => matchMedia('(min-width: 900px)').matches;
  const isTouch = () => matchMedia('(hover: none) and (pointer: coarse)').matches;
  const ic = (id) => `<svg viewBox="0 0 24 24"><use href="#${id}"/></svg>`;
  const rid = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const ls = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
  };

  /* ---------- state ---------- */
  let chats = [];      // [{id,title,updated_at}]
  let current = null;  // open chat id (null = new chat)
  let msgs = [];       // messages of the open chat [{id,role,content}]
  let live = null;     // server-side stream in progress: {chatId,id,phase,text,el}
  let connected = false, pendingText = '', loadToken = 0;

  /* ---------- api ---------- */
  async function api(path, opts = {}) {
    const r = await fetch('/api' + path, { credentials: 'same-origin', ...opts });
    if (r.status === 204) return null;
    if (!r.ok) throw Object.assign(new Error('http ' + r.status), { status: r.status });
    return r.json();
  }
  const ERR = {
    busy: '이전 응답이 끝난 뒤에 보내주세요.', rate: '너무 빨라요. 잠시 후 다시 시도해 주세요.',
    bad_text: '메시지가 비었거나 너무 깁니다 (최대 4000자).', limit: '대화 한도에 도달했어요. 일부를 삭제해 주세요.',
    forbidden: '접근할 수 없는 대화입니다.', bad_request: '요청을 처리할 수 없어요.', server: '응답을 만드는 중 오류가 발생했어요.',
  };
  let toastTimer;
  function toast(text) {
    toastEl.textContent = text; toastEl.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (toastEl.hidden = true), 3500);
  }

  /* ---------- markdown ---------- */
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function inline(s) {
    s = esc(s);
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    return s;
  }
  function md(src) {
    const out = [], lines = src.split('\n');
    let i = 0;
    while (i < lines.length) {
      const l = lines[i];
      const fence = l.match(/^```(\w*)/);
      if (fence) {
        const buf = []; i++;
        while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
        i++;
        out.push(`<div class="codeblock"><div class="ch"><span>${esc(fence[1] || 'text')}</span><button class="cp" type="button">${ic('copy')}<span>복사</span></button></div><pre><code>${esc(buf.join('\n'))}</code></pre></div>`);
        continue;
      }
      let m;
      if ((m = l.match(/^(#{1,3})\s+(.*)/))) { out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); i++; continue; }
      if (/^---+$/.test(l)) { out.push('<hr>'); i++; continue; }
      if (/^>\s?/.test(l)) { const b = []; while (i < lines.length && /^>\s?/.test(lines[i])) b.push(lines[i++].replace(/^>\s?/, '')); out.push(`<blockquote>${inline(b.join(' '))}</blockquote>`); continue; }
      if (/^\s*[-*]\s+/.test(l)) { const b = []; while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) b.push(`<li>${inline(lines[i++].replace(/^\s*[-*]\s+/, ''))}</li>`); out.push(`<ul>${b.join('')}</ul>`); continue; }
      if (/^\s*\d+\.\s+/.test(l)) { const b = []; while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) b.push(`<li>${inline(lines[i++].replace(/^\s*\d+\.\s+/, ''))}</li>`); out.push(`<ol>${b.join('')}</ol>`); continue; }
      if (!l.trim()) { i++; continue; }
      const p = []; while (i < lines.length && lines[i].trim() && !/^(```|#{1,3}\s|>|\s*[-*]\s|\s*\d+\.\s|---+$)/.test(lines[i])) p.push(lines[i++]);
      out.push(`<p>${p.map(inline).join('<br>')}</p>`);
    }
    return out.join('');
  }

  /* ---------- rendering ---------- */
  const THINKING = `<span class="typing"><svg class="logo" viewBox="0 0 24 24"><use href="#spark"/></svg><span style="color:var(--muted);font-family:var(--sans);font-size:15px">생각하는 중…</span></span>`;
  const atBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  const scrollDown = (smooth) => scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  const greeting = () => { const h = new Date().getHours(); return h < 5 ? '늦은 밤이에요' : h < 12 ? '좋은 아침이에요' : h < 18 ? '안녕하세요' : '좋은 저녁이에요'; };

  function renderWelcome() {
    thread.innerHTML = `<div class="welcome"><svg class="logo" viewBox="0 0 24 24"><use href="#spark"/></svg><h1>${greeting()}</h1>
      <div class="chips">${['파이썬 코드 예시 보여줘', '이메일 초안 써줘', '아이디어 추천해줘', '긴 글 요약하는 법'].map((t) => `<button class="chip" type="button">${t}</button>`).join('')}</div></div>`;
  }
  function append(el) { const w = thread.querySelector('.welcome'); if (w) w.remove(); thread.appendChild(el); }
  function userEl(text) { const d = document.createElement('div'); d.className = 'msg user'; d.innerHTML = '<div class="bubble"></div>'; d.firstChild.textContent = text; return d; }
  function aiEl(text, done = true) {
    const d = document.createElement('div'); d.className = 'msg ai';
    d.innerHTML = `<div class="body"></div><div class="actions" ${done ? '' : 'hidden'}><button type="button" data-a="copy" aria-label="복사">${ic('copy')}</button><button type="button" data-a="retry" aria-label="다시 생성">${ic('retry')}</button></div>`;
    d.querySelector('.body').innerHTML = md(text); return d;
  }
  function chatTitle() { const c = chats.find((x) => x.id === current); return c ? c.title : '새 채팅'; }
  function renderChat() {
    titleEl.textContent = chatTitle();
    thread.innerHTML = '';
    if (live) live.el = null;
    if (!msgs.length && !(live && live.chatId === current)) renderWelcome();
    else msgs.forEach((m) => thread.appendChild(m.role === 'user' ? userEl(m.content) : aiEl(m.content)));
    mountLive();
    requestAnimationFrame(() => scrollDown());
  }
  function mountLive() {
    if (!live || live.chatId !== current || (live.el && live.el.isConnected)) return;
    live.el = aiEl('', false); paintLive(); append(live.el); scrollDown();
  }
  function paintLive() {
    if (!live || !live.el) return;
    const b = live.el.querySelector('.body');
    if (live.phase === 'thinking') { b.innerHTML = THINKING; b.classList.remove('caret'); }
    else { b.innerHTML = md(live.text); b.classList.add('caret'); }
  }
  function renderHistory() {
    historyEl.innerHTML = '';
    if (!chats.length) { historyEl.innerHTML = '<div class="empty-hist">대화가 없습니다</div>'; return; }
    chats.forEach((c) => {
      const d = document.createElement('div');
      d.className = 'h-item' + (c.id === current ? ' active' : ''); d.dataset.id = c.id; d.tabIndex = 0; d.setAttribute('role', 'button');
      d.innerHTML = `<span class="t"></span><button class="del" type="button" aria-label="삭제">${ic('trash')}</button>`;
      d.querySelector('.t').textContent = c.title; historyEl.appendChild(d);
    });
  }
  function bump(id, patch = {}) {
    let c = chats.find((x) => x.id === id);
    if (!c) { c = { id, title: '새 채팅', updated_at: 0 }; chats.push(c); }
    Object.assign(c, patch);
    chats.sort((a, b) => b.updated_at - a.updated_at);
    renderHistory();
  }

  /* ---------- data loading ---------- */
  async function loadChats() {
    try { chats = (await api('/chats')).chats; } catch { toast('대화 목록을 불러오지 못했어요.'); }
    renderHistory();
  }
  async function openChat(id, { quiet = false } = {}) {
    const tok = ++loadToken;
    current = id; ls.set(CUR_KEY, id);
    if (!id) { msgs = []; renderChat(); renderHistory(); return; }
    try {
      const r = await api('/chats/' + id);
      if (tok !== loadToken) return;
      msgs = r.messages;
    } catch (e) {
      if (tok !== loadToken) return;
      if (e.status === 404) { current = null; ls.set(CUR_KEY, null); msgs = []; }
      else if (!quiet) toast('대화를 불러오지 못했어요.');
    }
    renderChat(); renderHistory();
  }

  /* ---------- websocket ---------- */
  let ws = null, retries = 0, reconnectTimer = null, pingTimer = null, helloCount = 0;
  function connect() {
    clearTimeout(reconnectTimer);
    if (ws && ws.readyState <= 1) return;
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws`);
    const sock = ws;
    sock.onopen = () => {
      connected = true; retries = 0; setConn();
      clearInterval(pingTimer); pingTimer = setInterval(() => { if (sock.readyState === 1) sock.send('ping'); }, 30000);
    };
    sock.onmessage = (ev) => { if (ev.data !== 'pong') { try { onMsg(JSON.parse(ev.data)); } catch (e) { console.error(e); } } };
    sock.onclose = () => {
      if (sock !== ws) return;
      connected = false; clearInterval(pingTimer); setConn();
      reconnectTimer = setTimeout(connect, Math.min(1000 * 2 ** retries++, 15000));
    };
    sock.onerror = () => { try { sock.close(); } catch {} };
  }
  function setConn() { input.placeholder = connected ? PLACEHOLDER : '연결 중…'; updateSend(); }
  const wsSend = (o) => { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(o)); return true; } return false; };

  function onMsg(m) {
    switch (m.t) {
      case 'hello':
        live = m.live ? { ...m.live, el: null } : null;
        if (helloCount++ > 0) { loadChats(); if (current) openChat(current, { quiet: true }); } // catch up after a reconnect
        else mountLive();
        updateSend(); break;
      case 'user':
        bump(m.chatId, { title: m.title, updated_at: m.updated_at });
        if (m.chatId === current) {
          titleEl.textContent = m.title;
          if (!msgs.some((x) => x.id === m.msg.id)) { msgs.push(m.msg); append(userEl(m.msg.content)); scrollDown(true); }
        }
        pendingText = ''; break;
      case 'thinking':
        live = { chatId: m.chatId, id: m.id, phase: 'thinking', text: '', el: null };
        mountLive(); updateSend(); break;
      case 'start':
        if (live && live.id === m.id) { live.phase = 'streaming'; paintLive(); } break;
      case 'delta':
        if (live && live.id === m.id) {
          live.text += m.text;
          if (live.el) { const stick = atBottom(); paintLive(); if (stick) scrollDown(); }
        } break;
      case 'done': {
        if (!live) break;
        const l = live; live = null;
        if (l.text) bump(l.chatId, { updated_at: Date.now() });
        if (l.chatId === current) {
          if (l.text) msgs.push({ id: l.id, role: 'assistant', content: l.text });
          if (l.el) {
            if (l.text) { const b = l.el.querySelector('.body'); b.innerHTML = md(l.text); b.classList.remove('caret'); l.el.querySelector('.actions').hidden = false; }
            else l.el.remove();
          }
          if (!msgs.length) renderWelcome();
        }
        updateSend(); break;
      }
      case 'popped':
        if (m.chatId === current) { msgs = msgs.filter((x) => x.id !== m.id); renderChat(); } break;
      case 'deleted':
        if (m.all) { chats = []; live = null; if (current) { current = null; msgs = []; ls.set(CUR_KEY, null); renderChat(); } }
        else {
          chats = chats.filter((c) => c.id !== m.chatId);
          if (live && live.chatId === m.chatId) live = null;
          if (current === m.chatId) { current = null; msgs = []; ls.set(CUR_KEY, null); renderChat(); }
        }
        renderHistory(); updateSend(); break;
      case 'error':
        toast(ERR[m.code] || '오류가 발생했어요.');
        if (m.code !== 'server') {
          if (pendingText && !input.value) { input.value = pendingText; autosize(); }
          pendingText = '';
          if (current) openChat(current, { quiet: true }); // drop the optimistic bubble
        }
        break;
    }
  }

  /* ---------- actions ---------- */
  function send(text) {
    text = text.trim();
    if (!text || live || !connected) return;
    if (!current) { current = rid(); msgs = []; ls.set(CUR_KEY, current); renderHistory(); }
    const msg = { id: rid(), role: 'user', content: text };
    if (!wsSend({ t: 'send', chatId: current, mid: msg.id, text })) return toast('연결이 끊겼어요. 잠시 후 다시 시도해 주세요.');
    pendingText = text;
    msgs.push(msg); append(userEl(text)); scrollDown(true);
    input.value = ''; autosize();
  }
  function newChat() { openChat(null); closeDrawer(); if (!isTouch()) input.focus(); }
  function pick(id) { openChat(id); closeDrawer(); }
  async function delChat(id) {
    try { await api('/chats/' + id, { method: 'DELETE' }); } catch { return toast('삭제하지 못했어요.'); }
    onMsg({ t: 'deleted', chatId: id });
  }
  function retry() { if (current && !live) wsSend({ t: 'retry', chatId: current }); }

  /* ---------- UI wiring ---------- */
  function autosize() {
    input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 200) + 'px'; updateSend(); measure();
  }
  function updateSend() {
    const b = sendBtn;
    if (live) { b.disabled = false; b.dataset.mode = 'stop'; b.innerHTML = ic('stop'); b.setAttribute('aria-label', '중지'); }
    else { b.dataset.mode = 'send'; b.innerHTML = ic('up'); b.setAttribute('aria-label', '보내기'); b.disabled = !connected || !input.value.trim(); }
  }
  function measure() { document.documentElement.style.setProperty('--composer-h', document.querySelector('.composer-wrap').offsetHeight + 'px'); }

  form.addEventListener('submit', (e) => { e.preventDefault(); if (live) return wsSend({ t: 'stop' }); send(input.value); if (isTouch()) input.blur(); });
  input.addEventListener('input', autosize);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isTouch()) { e.preventDefault(); form.requestSubmit(); }
  });
  thread.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip'); if (chip) return send(chip.textContent);
    const cp = e.target.closest('.cp');
    if (cp) { copy(cp.closest('.codeblock').querySelector('code').textContent, cp.querySelector('span')); return; }
    const a = e.target.closest('.actions button'); if (!a) return;
    if (a.dataset.a === 'retry') retry();
    else copy(a.closest('.msg').querySelector('.body').innerText, null, a);
  });
  async function copy(text, label, btn) {
    try { await navigator.clipboard.writeText(text); }
    catch { const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch {} t.remove(); }
    if (label) { const o = label.textContent; label.textContent = '복사됨'; setTimeout(() => (label.textContent = o), 1500); }
    if (btn) { btn.innerHTML = ic('check'); setTimeout(() => (btn.innerHTML = ic('copy')), 1500); }
  }
  historyEl.addEventListener('click', (e) => {
    const item = e.target.closest('.h-item'); if (!item) return;
    if (e.target.closest('.del')) delChat(item.dataset.id); else pick(item.dataset.id);
  });
  historyEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const i = e.target.closest('.h-item'); if (i && e.target === i) pick(i.dataset.id); } });
  $('#newChat').onclick = $('#newChatTop').onclick = newChat;
  $('#clearAll').onclick = async () => {
    if (!confirm('모든 대화를 삭제할까요?')) return;
    try { await api('/chats', { method: 'DELETE' }); } catch { return toast('삭제하지 못했어요.'); }
    onMsg({ t: 'deleted', all: true }); closeDrawer();
  };

  function openDrawer() { if (isDesktop()) app.classList.remove('sb-collapsed'); else { app.classList.add('sb-open'); scrim.hidden = false; } }
  function closeDrawer() { app.classList.remove('sb-open'); scrim.hidden = true; }
  $('#menuBtn').onclick = () => {
    if (isDesktop()) app.classList.toggle('sb-collapsed'); else if (app.classList.contains('sb-open')) closeDrawer(); else openDrawer();
  };
  $('#sbClose').onclick = closeDrawer; scrim.onclick = closeDrawer;
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });
  matchMedia('(min-width: 900px)').addEventListener('change', closeDrawer);

  // swipe from the left edge to open the drawer on touch screens
  let sx = 0, sy = 0, tracking = false;
  addEventListener('touchstart', (e) => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; tracking = !isDesktop(); }, { passive: true });
  addEventListener('touchend', (e) => {
    if (!tracking) return; const t = e.changedTouches[0], dx = t.clientX - sx, dy = Math.abs(t.clientY - sy);
    if (dy > 60 || Math.abs(dx) < 70) return;
    if (dx > 0 && sx < 24 && !app.classList.contains('sb-open')) openDrawer();
    else if (dx < 0 && app.classList.contains('sb-open')) closeDrawer();
  }, { passive: true });

  scroller.addEventListener('scroll', () => { toBottom.hidden = atBottom(); }, { passive: true });
  toBottom.onclick = () => scrollDown(true);

  // theme
  const themes = ['auto', 'light', 'dark'], tLabel = { auto: '자동', light: '라이트', dark: '다크' };
  let theme = ls.get(THEME_KEY) || 'auto';
  function applyTheme() {
    if (theme === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = theme;
    $('#themeLabel').textContent = '테마: ' + tLabel[theme]; ls.set(THEME_KEY, theme);
  }
  $('#themeBtn').onclick = () => { theme = themes[(themes.indexOf(theme) + 1) % 3]; applyTheme(); };

  // real viewport height (iOS keyboard / Android browser chrome)
  function fitViewport() {
    const vv = window.visualViewport;
    document.documentElement.style.setProperty('--app-h', (vv ? vv.height : innerHeight) + 'px');
    if (vv) scrollTo(0, 0);
    measure();
  }
  if (window.visualViewport) visualViewport.addEventListener('resize', () => { const s = atBottom(); fitViewport(); if (s) scrollDown(); });
  addEventListener('resize', fitViewport); addEventListener('orientationchange', fitViewport);

  // phones suspend sockets in the background: reconnect as soon as the tab is visible again
  document.addEventListener('visibilitychange', () => { if (!document.hidden && (!ws || ws.readyState > 1)) { retries = 0; connect(); } });
  addEventListener('online', () => { if (!ws || ws.readyState > 1) { retries = 0; connect(); } });

  /* ---------- boot ---------- */
  applyTheme(); fitViewport(); setConn(); renderWelcome(); autosize();
  if (!isDesktop()) closeDrawer();
  (async () => {
    await loadChats(); // also issues the session cookie the websocket needs
    const last = ls.get(CUR_KEY);
    if (last && chats.some((c) => c.id === last)) await openChat(last, { quiet: true });
    connect();
  })();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
