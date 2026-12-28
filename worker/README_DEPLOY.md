# Cloudflare Workers Grok 프록시 배포 가이드 (무료 티어)

> 🔒 **키 보안 원칙**: `XAI_API_KEY`는 오직 Cloudflare Secret 환경변수에만 저장됩니다. 프론트엔드(`config/app_config.js`)나 Git 저장소에는 절대 넣지 마세요.

## 3단계 배포 방법

```powershell
cd C:\Users\박영식\Claude_Workspace\Orca-Lab\kr-vn-talk\worker

# 1) Cloudflare 로그인 (최초 1회)
npx wrangler login

# 2) Grok API 키를 Worker 환경변수(Secret)로 안전하게 등록
npx wrangler secret put XAI_API_KEY

# 3) Worker 배포
npx wrangler deploy
```

배포가 끝나면 출력되는 주소(예: `https://kr-vn-talk-proxy.<계정>.workers.dev`) 뒤에 `/chat`을 붙여:
1. `config/app_config.js` 의 `proxy.url` 에 입력하거나,
2. 앱 시작화면 우측 상단 배지(`연습 데모 · 프록시 미연결`)를 눌러 바로 입력하면 즉시 Grok 실전 대화가 연결됩니다.

## 헬스 체크
브라우저에서 `https://kr-vn-talk-proxy.<계정>.workers.dev/health` 접속 → `{"ok":true,"service":"kr-vn-talk-proxy"}` 나오면 정상!
