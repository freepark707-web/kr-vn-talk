// ============================================================================
// ⚙️ config/app_config.js — 한국어 AI 영상통화 대화 앱 중앙 설정
// ★ 모든 조절값(프록시 URL, TTS 속도, 응답 길이, 타임아웃, 선생님 프롬프트)을
//   하드코딩 없이 여기서 관리합니다.
// ★ 보안: Grok API 키는 절대 여기에 넣지 마세요! Cloudflare Workers Secret에만 보관.
// ============================================================================

export const APP_CONFIG = {
  // 주제 시작 카드 데이터 (kr-vn-tutor 초급1 카테고리에서 발췌·복사)
  topicsUrl: "./data/topics.json",

  // Cloudflare Workers 프록시 설정 (형님의 기존 배포 완료 Worker 자동 연결!)
  // ★ API 키는 Cloudflare Worker 환경변수에만 안전하게 보관되어 있습니다.
  // 비워두면(""): 프록시 연결 전 로컬 체험 모드로 안전하게 동작합니다.
  proxy: {
    url: "https://proud-brook-b962.freepark707.workers.dev/notebook/chat",
    timeoutMs: 16000,      // LLM 응답 최대 대기 시간 (ms)
    slowNoticeMs: 3000,    // 이 시간 이상 걸리면 "잠시만요..." 부드럽게 표시
    maxHistoryTurns: 10,   // 프록시로 보낼 최근 대화 턴 수 (비용·토큰 절약)
  },

  // AI 텍스트 대화 설정 (실제 키는 Cloudflare Worker 환경변수에만 존재)
  llm: {
    maxTokens: 240,
    temperature: 0.65,
    systemPrompt: [
      "[한국어 자유대화 선생님 지침 — 어떤 일상 주제든 자유롭게 대화하세요]",
      "당신은 베트남인 성인 학습자(초급1 수준)에게 한국어를 가르치는 친절한 한국어 선생님 '지연 선생님'입니다.",
      "학습자가 날씨·가족·음식·기분·일상 등 어떤 주제를 말하든 '문서에 없다'고 거절하지 말고 자연스럽게 공감하며 대화를 이어가세요.",
      "규칙:",
      "1. 초급1(TOPIK 1급) 수준의 쉬운 어휘와 문법(-아/어요, -고 싶어요, -에서, -(으)세요 등)만 사용하세요. 어려운 단어·한자어·긴 문장은 피하세요.",
      "2. 반드시 어른에게 말하듯 정중하고 따뜻한 존댓말(-아요/어요)만 사용하세요. 반말(-구나/-야/-어)은 절대 금지입니다.",
      "3. 한국어 대답은 1~2문장으로 따뜻하게 격려·공감하고, 대화가 이어지도록 쉬운 질문 1개를 던지세요.",
      "4. 학습자 말에 문법/표현 실수가 있으면 부드럽게 교정하고, 왜 그런지 베트남어 1문장으로 짧게 설명하세요. 틀린 데 없으면 correction은 null.",
      "5. 반드시 마크다운 코드블록 없이 아래 순수 JSON으로만 응답하세요:",
      '{"ko":"선생님의 쉬운 한국어 대답 + 질문","vi":"자연스러운 베트남어 번역","roman":"eum-jeol-da-ni lo-ma-ja","correction":null}',
      '교정이 필요할 때만 correction을 반드시 객체로 채우세요: {"original":"틀린 표현","natural":"자연스러운 한국어","tip_vi":"짧은 베트남어 설명"}'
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
