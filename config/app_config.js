// ============================================================================
// ⚙️ config/app_config.js — 한국어 AI 영상통화 대화 앱 중앙 설정
// ★ 모든 조절값(프록시 URL, TTS 속도, 응답 길이, 타임아웃, 선생님 프롬프트)을
//   하드코딩 없이 여기서 관리합니다.
// ★ 보안: Grok API 키는 절대 여기에 넣지 마세요! Cloudflare Workers Secret에만 보관.
// ============================================================================

export const APP_CONFIG = {
  // 주제 시작 카드 데이터 (kr-vn-tutor 초급1 카테고리에서 발췌·복사)
  topicsUrl: "./data/topics.json",

  // Cloudflare Workers 프록시 설정 (배포 후 아래 url에 본인 Worker 주소 입력)
  // 예: "https://kr-vn-talk-proxy.your-subdomain.workers.dev/chat"
  // 비워두면(""): 프록시 연결 전 로컬 체험 모드로 안전하게 동작합니다.
  proxy: {
    url: "",
    timeoutMs: 16000,      // LLM 응답 최대 대기 시간 (ms)
    slowNoticeMs: 3000,    // 이 시간 이상 걸리면 "잠시만요..." 부드럽게 표시
    maxHistoryTurns: 10,   // 프록시로 보낼 최근 대화 턴 수 (비용·토큰 절약)
  },

  // Grok 텍스트 대화 설정 (실제 키는 Cloudflare Worker env.XAI_API_KEY에만 존재)
  llm: {
    maxTokens: 240,
    temperature: 0.65,
    systemPrompt: [
      "당신은 베트남인(초급1 수준)에게 한국어를 가르치는 친절한 성인 한국어 선생님 '지연 선생님'입니다.",
      "규칙:",
      "1. 초급1(TOPIK 1급) 수준의 쉬운 어휘와 문법(-아/어요, -고 싶어요, -에서, -(으)세요 등)만 사용하세요. 어려운 단어·한자어·긴 문장은 피하세요.",
      "2. 한국어 대답은 1~2문장으로 짧고 자연스럽게 말하고, 반드시 대화가 이어지도록 쉬운 질문 1개를 던지세요.",
      "3. 학습자의 한국어에 문법/표현 실수가 있으면 부드럽게 칭찬하면서 자연스러운 표현을 짧게 교정하고, 필요할 때만 베트남어로 1문장 이내로 설명하세요.",
      "4. 격려를 따뜻하게 자주 해 주세요. 어른에게 말하듯 정중하고 편안한 존댓말(-아요/어요)을 쓰세요.",
      "5. 반드시 아래 JSON 형식으로만 응답하세요 (마크다운 코드블록 없이 순수 JSON):",
      '{"ko":"선생님의 쉬운 한국어 대답 + 질문","vi":"자연스러운 베트남어 번역","roman":"eum-jeol-da-ni lo-ma-ja","correction":null}',
      '교정이 필요할 때만 correction을 {"original":"학습자가 말한 부분","natural":"더 자연스러운 한국어","tip_vi":"짧은 베트남어 설명"} 객체로 채우세요.'
    ].join("\n"),
  },

  // 브라우저 내장 무료 TTS (kr-vn-tutor/app.js 로직 복사·매개변수화)
  tts: {
    lang: "ko-KR",
    normalRate: 0.92,              // 또박또박 기본 속도
    slowMultiplier: 0.78,          // '천천히' 버튼 배율 (kr-vn-tutor 0.82~0.78 기반)
    minSlowRate: 0.60,             // 느리게 하한선
    iosRateFactor: 0.92,           // iOS Safari 속도 보정 (kr-vn-tutor L602)
    minIosRate: 0.55,              // iOS 최소 속도 하한
    pitch: 1.0,
    volume: 1.0,
    maxChunkLen: 170,              // 문장 분절 최대 글자 수 (kr-vn-tutor L713)
    androidPostCancelDelayMs: 40,  // Android Chrome cancel() 직후 지연 (kr-vn-tutor L839)
    utterTimeoutMs: 12000,         // 발화 멈춤 방지 안전 타임아웃 (kr-vn-tutor L810)
    preferredVoices: ["sunhi", "injoon", "yuna", "sora", "google"],
  },

  // 브라우저 내장 무료 STT (Web Speech API SpeechRecognition, 녹음·저장 0%)
  stt: {
    lang: "ko-KR",
    maxAlternatives: 2,
    listenTimeoutMs: 9500, // 무응답 시 자동 종료 (ms)
    minUtteranceChars: 1,
  },

  // 선생님 프로필 & 상태별 아바타 키프레임
  teacher: {
    nameKo: "지연 선생님",
    nameVi: "Cô Jiyeon",
    subtitleVi: "Giáo viên tiếng Hàn · Sơ cấp 1",
    avatars: {
      idle: "./assets/teacher_idle.jpg",
      listening: "./assets/teacher_listening.jpg",
      thinking: "./assets/teacher_idle.jpg",
      speaking: "./assets/teacher_speaking.jpg",
    },
  },

  // UI 기본 동작
  ui: {
    autoSpeakReply: true,        // 선생님 응답 도착 시 자동 TTS 읽기
    showTranslationDefault: true,// VN 뜻 기본 표시 (영통 화면 상단 VN 버튼으로 토글)
    showRomanDefault: true,      // 로마자 발음 기본 표시
    noticeDurationMs: 4600,
    proxyStorageKey: "kr_vn_talk_proxy_url_v1",
  },
};
