# AI Chat

대화형 AI 채팅 UI. PC · iPad · iPhone · Android 대응, 설치형 PWA.
Cloudflare **Pages** (정적 + Functions) · **D1** (대화 저장) · **Durable Objects** (사용자별 WebSocket/스트리밍).

```
브라우저 ── GET/DELETE /api/chats… ──▶ Pages Functions ──▶ D1 (읽기)
   │                                        │ (삭제)
   └──── WebSocket /api/ws ─────────────────▼
                                  ChatSession DO  (사용자당 1개, Worker `ai-chat-do`)
                                  └─ 전송/재생성/중지, 스트리밍 브로드캐스트, D1 쓰기
```

- 사용자 식별: 첫 요청 때 발급하는 랜덤 128bit `uid` HttpOnly 쿠키 (로그인 없음). 같은 쿠키를 쓰는 탭끼리 실시간 동기화됩니다. 기기 간 동기화는 없습니다.
- 응답은 가짜 모델입니다. 실제 LLM으로 바꾸려면 `worker/src/index.js`의 `generateReply`를 교체하세요.
- DO가 사용자별로 응답 생성을 직렬화하고(동시 1개), 레이트리밋(분당 20회)과 D1 쓰기를 담당합니다.
- 한도: 메시지 4000자, 사용자당 대화 200개, 대화당 메시지 400개.

## 로컬 개발

```bash
npm install
npm run dev        # DO Worker(:8788) + Pages(:8787), 로컬 D1 마이그레이션 자동 적용
```

`http://localhost:8787` 접속.

## 배포

```bash
npx wrangler login
npm run setup      # D1 생성 → wrangler.toml 2곳에 id 기입 → 마이그레이션 → DO Worker 배포 → Pages 배포
```

이후 코드 변경은 `npm run deploy`, 스키마 변경은 `migrations/`에 파일을 추가하고 `npm run db:remote`.

Pages를 Git 연동으로 배포하는 경우: 빌드 출력 디렉터리 `public`, 빌드 명령 없음. DO Worker(`worker/`)는 `npx wrangler deploy -c worker/wrangler.toml`로 먼저 배포해야 하고, Pages 설정 > Bindings에서 D1(`DB`)과 Durable Object(`CHAT_SESSION` → `ai-chat-do` / `ChatSession`)가 `wrangler.toml`대로 연결됩니다.
