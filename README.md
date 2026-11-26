# AI Chat

대화형 AI 채팅 UI (정적 사이트, 빌드 불필요). PC · iPad · iPhone · Android 대응, 설치형 PWA.

- 응답은 로컬에서 만든 가짜 응답(스트리밍 흉내)입니다. 백엔드/API 없음.
- 대화는 브라우저 `localStorage`에 저장됩니다.
- 라이트/다크/자동 테마, 코드블록 복사, 다시 생성, 스와이프로 사이드바 열기.

## 실행

```bash
python3 -m http.server 8000
```

`http://localhost:8000` 접속. 폰에서는 같은 네트워크의 PC IP로 접속 후 "홈 화면에 추가".

응답 문구는 `app.js`의 `replies` / `fallbacks`에서 수정합니다.
