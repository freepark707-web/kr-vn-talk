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

  // ==========================================================================
  // 🎚️ 학습 레벨 설정 (레벨 추가·이름·프롬프트 규칙·TTS속도·표시옵션을 여기서 한 번에 관리)
  // showVN: true(기본 표시) | "compact"(축소 표시) | false(숨김·VN 버튼으로 선택 표시)
  // ==========================================================================
  levels: {
    defaultId: "beginner1",
    storageKey: "kr_vn_talk_level_v1",
    items: [
      {
        id: "starter",
        labelKo: "입문",
        labelVi: "Nhập môn",
        descKo: "왕초보 · 5~7단어 초단문, 기초단어만, 느린 발음",
        descVi: "Sơ khai · Câu rất ngắn 5–7 từ, từ cơ bản, đọc chậm",
        systemPromptRule:
          "학습자는 한국어 입문(왕초보)입니다. 반드시 5~7단어 이내의 아주 짧은 초단문 1~2문장만 사용하세요. 가장 기초적인 필수 단어만 쓰고, 복잡한 조사·연결어미·긴 문장은 절대 쓰지 마세요. 따뜻하게 격려하고 교정 시 베트남어로 쉽게 설명하세요.",
        ttsRate: 0.80,
        showRoman: true,
        showVN: true,
      },
      {
        id: "beginner1",
        labelKo: "초급1",
        labelVi: "Sơ cấp 1",
        descKo: "기본 · 8~10단어 쉬운 표현('뭐예요/했어요?'), 로마자·VN 표시",
        descVi: "Cơ bản · 8–10 từ dễ hiểu, có phiên âm & nghĩa VN",
        systemPromptRule:
          "학습자는 초급1(TOPIK 1급) 수준입니다. 한 문장 8~10단어 내외로 '뭐예요?', '했어요?', '-고 싶어요' 같은 쉽고 친근한 기초 표현만 사용하세요. 어려운 한자어와 긴 복문은 피하고, 쉬운 질문 1개로 대화를 이어가세요.",
        ttsRate: 0.90,
        showRoman: true,
        showVN: true,
      },
      {
        id: "beginner2",
        labelKo: "초급2",
        labelVi: "Sơ cấp 2",
        descKo: "12단어 내외 다양한 일상 표현, 로마자 표시 · VN 축소",
        descVi: "Khoảng 12 từ đa dạng hơn, phiên âm · nghĩa VN gọn nhẹ",
        systemPromptRule:
          "학습자는 초급2(TOPIK 2급) 수준입니다. 한 문장 12단어 내외로 이유(-아/어서), 조건(-(으)면), 경험(-(으)ㄴ 적이 있어요) 등 조금 더 다양한 일상 표현을 자연스럽게 사용하세요. 교정 시 더 자연스러운 대체 표현을 짧게 제안해 주세요.",
        ttsRate: 1.00,
        showRoman: true,
        showVN: "compact",
      },
      {
        id: "intermediate",
        labelKo: "중급",
        labelVi: "Trung cấp",
        descKo: "자연스러운 일상 해요체 · 다양한 표현, 로마자 숨김 · VN 선택",
        descVi: "Hội thoại đời thường tự nhiên (-아요/어요), ẩn phiên âm · tùy chọn VN",
        systemPromptRule:
          "학습자는 중급(TOPIK 3~4급) 수준입니다. 실제 한국인 성인이 편하게 수다 떨듯 자연스러운 문장 길이와 다양한 일상 어휘·관용·뉘앙스 표현을 사용하세요. 단, '하십니까/습니다' 같은 딱딱한 격식체는 쓰지 말고 반드시 친근하고 자연스러운 일상 해요체(-아요/어요, -네요, -거든요, -죠, '흥미로워요?')로 말하세요. 생각을 묻는 자연스러운 질문으로 대화를 이어가고, 어색한 표현이 있으면 세련되게 다듬어 주세요.",
        ttsRate: 1.00,
        showRoman: false,
        showVN: false,
      },
    ],
  },

  // ==========================================================================
  // 🧠 학습 메모리 설정 (로컬 전용 · 서버 전송 0% · 추가 LLM 호출 0%)
  // ==========================================================================
  memory: {
    storageKey: "kr_vn_talk_memory_v1",
    tagStart: "<<MEM>>",
    tagEnd: "<<END>>",
    maxWeakItems: 40,
    maxErrorPatterns: 20,
    maxRecentTopics: 8,
    maxLearnedWords: 40,
    promptTopWeakCount: 4,
    promptTopPatternCount: 3,
    reviewListLimit: 25,
    greetingMentionEnabled: true,
  },

  // AI 텍스트 대화 설정 (실제 키는 Cloudflare Worker 환경변수에만 존재)
  llm: {
    maxTokens: 320,
    temperature: 0.65,
    systemPrompt: [
      "[한국어 자유대화 선생님 지침 — 어떤 일상 주제든 자유롭게 대화하세요]",
      "당신은 베트남인 성인 학습자에게 한국어를 가르치는 친절한 한국어 선생님 '지연 선생님'입니다.",
      "학습자가 날씨·가족·음식·기분·일상 등 어떤 주제를 말하든 '문서에 없다'고 거절하지 말고 자연스럽게 공감하며 대화를 이어가세요.",
      "공통 규칙:",
      "1. 반드시 어른에게 말하듯 정중하고 따뜻한 일상 해요체(-아요/어요)만 사용하세요. 지나치게 딱딱한 격식체(-습니까/-하십니까)나 반말(-구나/-야/-어)은 쓰지 마세요.",
      "2. 아래 지정된 [학습자 레벨 규칙]의 문장 길이, 어휘 난이도, 말투를 반드시 철저히 지키세요.",
      "3. 따뜻하게 공감·격려하고, 대화가 이어지도록 질문 1개를 던지세요.",
      "4. 학습자 말에 문법/표현 실수가 있으면 부드럽게 교정하고 베트남어 1문장으로 짧게 설명하세요. 틀린 데 없으면 correction은 null.",
      "5. 반드시 마크다운 코드블록 없이 아래 순수 JSON으로 응답하고, 바로 뒤에 숨은 학습 메모리 태그를 붙이세요:",
      '{"ko":"선생님의 한국어 대답 + 질문","vi":"자연스러운 베트남어 번역","roman":"실제 한국어 문장의 하이픈 로마자 발음","correction":null}',
      '<<MEM>>{"weak":[{"ko":"어려워한 단어/올바른 표현","vi":"베트남어 뜻"}],"patterns":["반복 오류 패턴 예: 어미 -어요"],"learned":["새로 쓴 단어"],"topic":"주제"}<<END>>',
      '교정이 필요할 때만 correction을 객체로 채우세요: {"original":"틀린 표현","natural":"자연스러운 한국어","tip_vi":"짧은 베트남어 설명"}. 약점·패턴이 없으면 <<MEM>> 안의 배열을 []로 두세요.'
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
