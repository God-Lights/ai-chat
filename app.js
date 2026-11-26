(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const app = $('#app'), thread = $('#thread'), scroller = $('#scroller'), input = $('#input');
  const form = $('#form'), sendBtn = $('#send'), historyEl = $('#history'), titleEl = $('#chatTitle');
  const toBottom = $('#toBottom'), scrim = $('#scrim');

  const KEY = 'aichat.v1', THEME_KEY = 'aichat.theme';
  const isDesktop = () => matchMedia('(min-width: 900px)').matches;
  const isTouch = () => matchMedia('(hover: none) and (pointer: coarse)').matches;
  const ic = (id) => `<svg viewBox="0 0 24 24"><use href="#${id}"/></svg>`;

  /* ---------- storage ---------- */
  let store = { chats: [], current: null };
  try { store = Object.assign(store, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {} };
  const cur = () => store.chats.find((c) => c.id === store.current);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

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
        const closed = i < lines.length; i++;
        out.push(`<div class="codeblock"><div class="ch"><span>${esc(fence[1] || 'text')}</span><button class="cp" type="button">${ic('copy')}<span>복사</span></button></div><pre><code>${esc(buf.join('\n'))}</code></pre></div>`);
        void closed; continue;
      }
      let m;
      if ((m = l.match(/^(#{1,3})\s+(.*)/))) { out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); i++; continue; }
      if (/^---+$/.test(l)) { out.push('<hr>'); i++; continue; }
      if (/^>\s?/.test(l)) { const b = []; while (i < lines.length && /^>\s?/.test(lines[i])) b.push(lines[i++].replace(/^>\s?/, '')); out.push(`<blockquote>${inline(b.join(' '))}</blockquote>`); continue; }
      if (/^\s*[-*]\s+/.test(l)) { const b = []; while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) b.push(`<li>${inline(lines[i++].replace(/^\s*[-*]\s+/, ''))}</li>`); out.push(`<ul>${b.join('')}</ul>`); continue; }
      if (/^\s*\d+\.\s+/.test(l)) { const b = []; while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) b.push(`<li>${inline(lines[i++].replace(/^\s*\d+\.\s+/, ''))}</li>`); out.push(`<ol>${b.join('')}</ol>`); continue; }
      if (!l.trim()) { i++; continue; }
      const p = []; while (i < lines.length && lines[i].trim() && !/^(```|#{1,3}\s|>|\s*[-*]\s|\s*\d+\.\s|---+$)/.test(lines[i])) p.push(lines[i++]);
      out.push(`<p>${inline(p.join('<br>').replace(/<br>/g, '\n')).replace(/\n/g, '<br>')}</p>`);
    }
    return out.join('');
  }

  /* ---------- fake AI ---------- */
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
  const pickReply = (t) => (replies.find((r) => r.k.test(t)) || {}).a || fallbacks[Math.floor(Math.random() * fallbacks.length)];

  /* ---------- rendering ---------- */
  let streaming = null; // {timer, el, chat, text}
  const atBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  const scrollDown = (smooth) => scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });

  function renderWelcome() {
    thread.innerHTML = `<div class="welcome"><svg class="logo" viewBox="0 0 24 24"><use href="#spark"/></svg><h1>${greeting()}</h1>
      <div class="chips">${['파이썬 코드 예시 보여줘', '이메일 초안 써줘', '아이디어 추천해줘', '긴 글 요약하는 법'].map((t) => `<button class="chip" type="button">${t}</button>`).join('')}</div></div>`;
  }
  function greeting() {
    const h = new Date().getHours();
    return h < 5 ? '늦은 밤이에요' : h < 12 ? '좋은 아침이에요' : h < 18 ? '안녕하세요' : '좋은 저녁이에요';
  }
  function userEl(text) { const d = document.createElement('div'); d.className = 'msg user'; d.innerHTML = `<div class="bubble"></div>`; d.firstChild.textContent = text; return d; }
  function aiEl(text, done = true) {
    const d = document.createElement('div'); d.className = 'msg ai';
    d.innerHTML = `<div class="body"></div><div class="actions" ${done ? '' : 'hidden'}><button type="button" data-a="copy" aria-label="복사">${ic('copy')}</button><button type="button" data-a="retry" aria-label="다시 생성">${ic('retry')}</button></div>`;
    d.querySelector('.body').innerHTML = md(text); return d;
  }
  function renderChat() {
    const c = cur();
    titleEl.textContent = c ? c.title : '새 채팅';
    thread.innerHTML = '';
    if (!c || !c.messages.length) renderWelcome();
    else c.messages.forEach((m) => thread.appendChild(m.role === 'user' ? userEl(m.content) : aiEl(m.content)));
    requestAnimationFrame(() => scrollDown());
  }
  function renderHistory() {
    historyEl.innerHTML = '';
    if (!store.chats.length) { historyEl.innerHTML = '<div class="empty-hist">대화가 없습니다</div>'; return; }
    [...store.chats].sort((a, b) => b.ts - a.ts).forEach((c) => {
      const d = document.createElement('div');
      d.className = 'h-item' + (c.id === store.current ? ' active' : ''); d.dataset.id = c.id; d.tabIndex = 0; d.setAttribute('role', 'button');
      d.innerHTML = `<span class="t"></span><button class="del" type="button" aria-label="삭제">${ic('trash')}</button>`;
      d.querySelector('.t').textContent = c.title; historyEl.appendChild(d);
    });
  }

  /* ---------- actions ---------- */
  function stopStream(commit = true) {
    if (!streaming) return;
    clearInterval(streaming.timer);
    const s = streaming; streaming = null;
    s.el.querySelector('.body').classList.remove('caret');
    s.el.querySelector('.actions').hidden = false;
    if (commit && s.text) { s.chat.messages.push({ role: 'assistant', content: s.text }); s.chat.ts = Date.now(); save(); }
    updateSend();
  }
  function respond(chat, userText) {
    const full = pickReply(userText);
    const el = aiEl('', false);
    el.querySelector('.body').innerHTML = `<span class="typing"><svg class="logo" viewBox="0 0 24 24"><use href="#spark"/></svg><span style="color:var(--muted);font-family:var(--sans);font-size:15px">생각하는 중…</span></span>`;
    thread.appendChild(el); scrollDown(true);
    streaming = { el, chat, text: '', timer: null };
    updateSend();
    const s = streaming; let pos = 0;
    setTimeout(() => {
      if (streaming !== s) return;
      s.el.querySelector('.body').classList.add('caret');
      s.timer = setInterval(() => {
        pos = Math.min(full.length, pos + 1 + Math.floor(Math.random() * 3));
        s.text = full.slice(0, pos);
        const stick = atBottom();
        s.el.querySelector('.body').innerHTML = md(s.text);
        s.el.querySelector('.body').classList.add('caret');
        if (stick) scrollDown();
        if (pos >= full.length) stopStream(true);
      }, 22);
    }, 700 + Math.random() * 500);
  }
  function send(text) {
    text = text.trim(); if (!text || streaming) return;
    let c = cur();
    if (!c) { c = { id: uid(), title: '새 채팅', messages: [], ts: Date.now() }; store.chats.push(c); store.current = c.id; }
    if (!c.messages.length) { c.title = text.replace(/\s+/g, ' ').slice(0, 40); titleEl.textContent = c.title; thread.innerHTML = ''; }
    c.messages.push({ role: 'user', content: text }); c.ts = Date.now(); save();
    thread.appendChild(userEl(text)); scrollDown(true);
    input.value = ''; autosize(); renderHistory();
    respond(c, text);
  }
  function newChat() {
    stopStream(true); store.current = null; save(); renderChat(); renderHistory(); closeDrawer(); if (!isTouch()) input.focus();
  }
  function openChat(id) { stopStream(true); store.current = id; save(); renderChat(); renderHistory(); closeDrawer(); }
  function delChat(id) {
    if (cur() && cur().id === id) stopStream(false);
    store.chats = store.chats.filter((c) => c.id !== id);
    if (store.current === id) store.current = null;
    save(); renderChat(); renderHistory();
  }
  function retry() {
    const c = cur(); if (!c || streaming) return;
    if (c.messages.length && c.messages[c.messages.length - 1].role === 'assistant') c.messages.pop();
    const last = c.messages[c.messages.length - 1]; if (!last) return;
    save(); renderChat(); respond(c, last.content);
  }

  /* ---------- UI wiring ---------- */
  function autosize() {
    input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 200) + 'px'; updateSend(); measure();
  }
  function updateSend() {
    const b = sendBtn;
    if (streaming) { b.disabled = false; b.dataset.mode = 'stop'; b.innerHTML = ic('stop'); b.setAttribute('aria-label', '중지'); }
    else { b.dataset.mode = 'send'; b.innerHTML = ic('up'); b.setAttribute('aria-label', '보내기'); b.disabled = !input.value.trim(); }
  }
  function measure() { document.documentElement.style.setProperty('--composer-h', document.querySelector('.composer-wrap').offsetHeight + 'px'); }

  form.addEventListener('submit', (e) => { e.preventDefault(); if (streaming) return stopStream(true); send(input.value); if (isTouch()) input.blur(); });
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
    else { const msg = a.closest('.msg'); copy(msg.querySelector('.body').innerText, null, a); }
  });
  async function copy(text, label, btn) {
    try { await navigator.clipboard.writeText(text); }
    catch { const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch {} t.remove(); }
    if (label) { const o = label.textContent; label.textContent = '복사됨'; setTimeout(() => (label.textContent = o), 1500); }
    if (btn) { btn.innerHTML = ic('check'); setTimeout(() => (btn.innerHTML = ic('copy')), 1500); }
  }
  historyEl.addEventListener('click', (e) => {
    const item = e.target.closest('.h-item'); if (!item) return;
    if (e.target.closest('.del')) delChat(item.dataset.id); else openChat(item.dataset.id);
  });
  historyEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const i = e.target.closest('.h-item'); if (i && e.target === i) openChat(i.dataset.id); } });
  $('#newChat').onclick = $('#newChatTop').onclick = newChat;
  $('#clearAll').onclick = () => { if (confirm('모든 대화를 삭제할까요?')) { stopStream(false); store = { chats: [], current: null }; save(); renderChat(); renderHistory(); closeDrawer(); } };

  function openDrawer() { if (isDesktop()) app.classList.remove('sb-collapsed'); else { app.classList.add('sb-open'); scrim.hidden = false; } }
  function closeDrawer() { app.classList.remove('sb-open'); scrim.hidden = true; }
  $('#menuBtn').onclick = () => {
    if (isDesktop()) app.classList.toggle('sb-collapsed'); else if (app.classList.contains('sb-open')) closeDrawer(); else openDrawer();
  };
  $('#sbClose').onclick = closeDrawer; scrim.onclick = closeDrawer;
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });
  matchMedia('(min-width: 900px)').addEventListener('change', closeDrawer);

  // swipe to open/close drawer on touch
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
  let theme = 'auto'; try { theme = localStorage.getItem(THEME_KEY) || 'auto'; } catch {}
  function applyTheme() {
    if (theme === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = theme;
    $('#themeLabel').textContent = '테마: ' + tLabel[theme];
    try { localStorage.setItem(THEME_KEY, theme); } catch {}
  }
  $('#themeBtn').onclick = () => { theme = themes[(themes.indexOf(theme) + 1) % 3]; applyTheme(); };

  // real viewport height (iOS keyboard / Android browser chrome)
  function fitViewport() {
    const vv = window.visualViewport;
    document.documentElement.style.setProperty('--app-h', (vv ? vv.height : innerHeight) + 'px');
    if (vv) scrollTo(0, 0);
    measure();
  }
  if (window.visualViewport) { visualViewport.addEventListener('resize', () => { const s = atBottom(); fitViewport(); if (s) scrollDown(); }); }
  addEventListener('resize', fitViewport); addEventListener('orientationchange', fitViewport);

  // init
  applyTheme(); fitViewport(); renderChat(); renderHistory(); updateSend(); autosize();
  if (!isDesktop()) closeDrawer();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
