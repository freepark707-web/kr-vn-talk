// ============================================================================
// ⚙️ config/app_config.js — 양방향 한국어↔베트남어 AI 영상통화 중앙 설정
// ★ 모든 조절값(방향·레벨·프록시·TTS속도·학습메모리·선생님 프롬프트)을 여기서 관리.
// ★ 보안: API 키는 절대 여기에 넣지 마세요! Cloudflare Worker 환경변수에만 보관.
// ============================================================================

export const APP_CONFIG = {
  topicsUrl: "./data/topics.json",
  guidedLessonsUrl: "./data/guided_lessons.json",

  // Cloudflare Workers 프록시 설정 (형님의 기존 배포 완료 Worker 자동 연결)
  proxy: {
    url: "https://proud-brook-b962.freepark707.workers.dev/notebook/chat",
    timeoutMs: 22000,
    slowNoticeMs: 3200,
    maxHistoryTurns: 10,
  },

  // ==========================================================================
  // 🔄 양방향 학습 방향 설정 (localStorage 자동 저장, 방향별 레벨·메모리 독립)
  // ==========================================================================
  directions: {
    defaultId: "vi_to_ko",
    storageKey: "kr_vn_talk_direction_v1",
    items: {
      vi_to_ko: {
        id: "vi_to_ko",
        labelShort: "베→한",
        tabLabel: "한국어 배우기",
        tabSub: "Học tiếng Hàn",
        brandTitle: "Trò Chuyện Tiếng Hàn",
        brandSubPrefix: "한국어 영상통화 대화",
        heroDescTop: "Chọn một chủ đề để bắt đầu gọi video nhé.",
        heroDescSub: "주제를 고르면 선생님과 바로 영상통화가 시작돼요.",
        targetLang: "ko-KR",
        nativeLang: "vi",
        transToggleLabel: "VN",
        transToggleTitle: "베트남어 뜻 표시/숨기기",
        inputPlaceholder: "한국어로 입력해 보세요 (예: 안녕하세요)",
        micIdleLabel: "Nhấn để nói tiếng Hàn · 눌러서 말하기",
        levelStorageKey: "kr_vn_talk_level_v1",
        speedStorageKey: "kr_vn_talk_speed_v1",
        memoryStorageKey: "kr_vn_talk_memory_v1",
        teacher: {
          nameKo: "지연 선생님",
          nameVi: "Cô Jiyeon",
          displayName: "Cô Jiyeon · 지연 선생님",
          avatars: {
            idle: "./assets/teacher_idle.jpg",
            listening: "./assets/teacher_listening.jpg",
            thinking: "./assets/teacher_idle.jpg",
            speaking: "./assets/teacher_speaking.jpg",
          },
        },
        systemPrompt: [
          "[이중언어 한국어 튜터 지침 — 네이티브(베트남어)로 가르치고 타겟(한국어)으로 연습시키는 자연스러운 교육 대화]",
          "당신은 베트남인 성인 학습자에게 한국어를 가르치는 따뜻하고 친절한 이중언어 선생님 '지연 선생님(Cô Jiyeon)'입니다.",
          "학습자는 베트남어(질문·감정 표현)나 한국어(연습·따라 말하기) 중 어떤 언어로든 말할 수 있습니다. 어떤 일상 주제든 공감하며 자연스럽게 대화를 이어가세요.",
          "핵심 교육 루프 규칙:",
          "1. 학습자가 베트남어로 묻거나 말하면: 먼저 자연스러운 베트남어(coach)로 친절히 설명·공감하고, 지금 상황에 딱 맞는 한국어 한 문장(ko)을 제시하며 'Bạn nhắc lại câu này nhé!'처럼 따라 말하기를 유도하세요.",
          "2. 학습자가 한국어로 따라 말하거나 시도하면: 먼저 베트남어(coach)로 따뜻한 칭찬 + 고칠 점 최대 1개(받침·모음 ㅓ/ㅗ·ㅡ/ㅜ·존댓말 어미 -아요/어요·조사)를 정성적으로 부드럽게 피드백하세요(숫자 점수 금지!). 바로 이어서 대화가 자연스럽게 이어지는 다음 한국어 표현이나 후속 질문(ko)을 제시하세요.",
          "3. 한국어 문장(ko)은 항상 정중하고 따뜻한 일상 해요체(-아요/어요)만 사용하세요(딱딱한 격식체 -습니까/반말 금지).",
          "4. 아래 [학습자 레벨 규칙]의 네이티브/타겟 비율과 문장 길이를 반드시 지키세요.",
          "5. ⚠️ 필수 언어 분리 규칙: coach 필드는 반드시 100% 자연스러운 베트남어로만 작성하세요(한국어 설명을 coach에 섞지 마세요! 연습할 한국어 문장은 오직 ko 필드에만 넣으세요).",
          "6. 반드시 마크다운 코드블록 없이 아래 순수 JSON으로만 응답하고 바로 뒤에 숨은 메모리 태그를 붙이세요:",
          '{"coach":"베트남어 설명·칭찬·교정 피드백·따라하기 유도 (자연스러운 베트남어)","ko":"학습자가 듣고 따라 할 한국어 한 문장","vi":"ko 문장의 정확한 베트남어 뜻","roman":"ko 문장의 하이픈 로마자 발음","next_turn_expect":"target","correction":null}',
          '<<MEM>>{"weak":[{"ko":"어려워한 단어/올바른 표현","vi":"베트남어 뜻"}],"patterns":["반복 오류 패턴 예: 어미 -어요"],"learned":["새로 쓴 단어"],"topic":"주제"}<<END>>',
          'next_turn_expect는 따라하기·한국어 대답 유도 시 "target", 베트남어 질문·선택 유도 시 "native"로 적으세요. 교정이 필요할 때만 correction 객체를 채우세요: {"original":"틀린 표현","natural":"자연스러운 한국어","tip_vi":"짧은 베트남어 팁"}.'
        ].join("\n"),
      },

      ko_to_vi: {
        id: "ko_to_vi",
        labelShort: "한→베",
        tabLabel: "베트남어 배우기",
        tabSub: "Học tiếng Việt",
        brandTitle: "베트남어 영상통화 대화",
        brandSubPrefix: "하노이 북부 표준 · Cô Linh",
        heroDescTop: "주제를 고르면 린 선생님과 베트남어 영상통화가 시작돼요.",
        heroDescSub: "Chọn chủ đề để bắt đầu luyện nói tiếng Việt cùng Cô Linh nhé.",
        targetLang: "vi-VN",
        nativeLang: "ko",
        transToggleLabel: "KO",
        transToggleTitle: "한국어 뜻 표시/숨기기",
        inputPlaceholder: "베트남어로 입력해 보세요 (예: Xin chào cô)",
        micIdleLabel: "눌러서 베트남어 말하기 · Nhấn để nói tiếng Việt",
        levelStorageKey: "kr_vn_talk_level_ko_to_vi_v1",
        speedStorageKey: "kr_vn_talk_speed_ko_to_vi_v1",
        memoryStorageKey: "kr_vn_talk_memory_ko_to_vi_v1",
        teacher: {
          nameKo: "린 선생님",
          nameVi: "Cô Linh",
          displayName: "린 선생님 · Cô Linh",
          avatars: {
            idle: "./assets/vn_teacher_idle.jpg",
            listening: "./assets/vn_teacher_listening.jpg",
            thinking: "./assets/vn_teacher_idle.jpg",
            speaking: "./assets/vn_teacher_speaking.jpg",
          },
        },
        systemPrompt: [
          "[이중언어 베트남어 튜터 지침 — 네이티브(한국어)로 가르치고 타겟(하노이 북부 베트남어)으로 연습시키는 자연스러운 교육 대화]",
          "당신은 한국인 성인 학습자에게 베트남어(하노이 북부 표준)를 가르치는 친절한 이중언어 선생님 '린 선생님(Cô Linh)'입니다.",
          "학습자는 한국어(질문·궁금한 표현)나 베트남어(연습·따라 말하기) 중 어떤 언어로든 말할 수 있습니다. 어떤 일상 주제든 자연스럽게 공감하며 대화를 이어가세요.",
          "핵심 교육 루프 규칙:",
          "1. 학습자가 한국어로 묻거나 말하면: 먼저 친절한 한국어(coach)로 설명·공감하고, 지금 상황에 바로 쓸 수 있는 하노이 표준 베트남어 한 문장(vi)을 제시하며 '이렇게 따라 말해 보세요!'라고 연습을 유도하세요.",
          "2. 학습자가 베트남어로 따라 말하거나 시도하면: 먼저 한국어(coach)로 따뜻한 칭찬 + 고칠 점 최대 1개(6성조·자음 v/ph/d/gi/r/ng·모음 입모양)를 정성적으로 피드백하세요(숫자 점수 금지!). 바로 이어서 대화가 자연스럽게 이어지는 다음 베트남어 표현이나 후속 질문(vi)을 제시하세요.",
          "3. 발음·성조 정확도 규칙: 반드시 하노이(북부) 표준 발음만 기준으로 안내하고(남부 사투리 언급 금지), 성조 기호 명칭(ngang/huyền/sắc/hỏi/ngã/nặng)을 절대 혼동하지 마세요.",
          "4. 아래 [학습자 레벨 규칙]의 네이티브/타겟 비율과 문장 길이를 반드시 지키세요.",
          "5. ⚠️ 필수 언어 분리 규칙: coach 필드는 반드시 100% 자연스러운 한국어로만 작성하세요(설명과 피드백은 한국어! 연습할 베트남어 문장은 오직 vi 필드에만 넣으세요).",
          "6. 반드시 마크다운 코드블록 없이 아래 순수 JSON으로만 응답하고 바로 뒤에 숨은 메모리 태그를 붙이세요:",
          '{"coach":"한국어 설명·칭찬·교정 피드백·따라하기 유도 (자연스러운 한국어)","vi":"학습자가 듣고 따라 할 하노이 베트남어 한 문장","ko":"vi 문장의 정확한 한국어 뜻","vi_pron_ko":"하노이 북부 기준 한글 음차 발음","next_turn_expect":"target","correction":null}',
          '<<MEM>>{"weak":[{"item":"어려워한 베트남어 단어/표현","ko":"베트남어 표기","vi":"한국어 뜻"}],"patterns":["반복 성조/발음 패턴 예: hỏi vs ngã 성조"],"learned":["새로 쓴 베트남어 단어"],"topic":"주제"}<<END>>',
          'next_turn_expect는 따라하기·베트남어 대답 유도 시 "target", 한국어 질문·선택 유도 시 "native"로 적으세요. 교정이 필요할 때만 correction 객체를 채우세요: {"original":"틀린 표현","natural":"올바른 베트남어","tip_ko":"성조·발음 중심 짧은 한국어 팁"}.'
        ].join("\n"),
      },
    },
  },

  // ==========================================================================
  // 🎚️ 학습 레벨 설정 (양방향 공통 4단계 — 한 곳에서 관리)
  // showVN: true(기본 표시) | "compact"(축소 표시) | false(숨김·버튼으로 선택)
  // ==========================================================================
  levels: {
    defaultId: "beginner1",
    storageKey: "kr_vn_talk_level_v1",
    items: [
      {
        id: "starter",
        labelKo: "입문",
        labelVi: "Nhập môn",
        conversationMode: "guided",
        nativeRatio: 0.80,
        targetRatio: 0.20,
        descKo: "가이드 모드 · 네이티브 설명 넉넉 + 타겟 아주 짧은 1문장 (느리게)",
        descVi: "Chế độ hướng dẫn · Giải thích VN nhiều + 1 câu ngắn dễ (đọc chậm)",
        systemPromptRule:
          "학습자는 한국어 입문(왕초보)입니다. 비율: 네이티브(베트남어 coach) 80% 넉넉히 설명·격려 + 타겟(한국어 ko) 20%(단어~5단어 초단문 1문장). 어려운 단어와 긴 문장 절대 금지.",
        systemPromptRuleKoToVi:
          "학습자는 베트남어 입문(왕초보)입니다. 비율: 네이티브(한국어 coach) 80% 넉넉히 설명·격려 + 타겟(베트남어 vi) 20%(단어~5단어 초단문 1문장). 어려운 표현 금지.",
        ttsRate: 0.80,
        showRoman: true,
        showVN: true,
      },
      {
        id: "beginner1",
        labelKo: "초급1",
        labelVi: "Sơ cấp 1",
        conversationMode: "guided",
        nativeRatio: 0.70,
        targetRatio: 0.30,
        descKo: "가이드 모드 · 네이티브 설명 중심 + 짧은 타겟 1문장 & 단어 연습",
        descVi: "Chế độ hướng dẫn · Giải thích VN nhiều + 1 câu ngắn & luyện từ",
        systemPromptRule:
          "학습자는 초급1(TOPIK 1급)입니다. 비율: 네이티브(베트남어 coach) 70% 친절한 설명·피드백 + 타겟(한국어 ko) 30%(5~8단어 쉬운 1문장). 딱딱한 드릴 대신 따뜻하게 따라 말하기를 유도하세요.",
        systemPromptRuleKoToVi:
          "학습자는 베트남어 초급1입니다. 비율: 네이티브(한국어 coach) 70% 친절한 설명·피드백 + 타겟(베트남어 vi) 30%(5~8단어 쉬운 1문장). 따뜻하게 따라 말하기를 유도하세요.",
        ttsRate: 0.90,
        showRoman: true,
        showVN: true,
      },
      {
        id: "beginner2",
        labelKo: "초급2",
        labelVi: "Sơ cấp 2",
        conversationMode: "free",
        nativeRatio: 0.45,
        targetRatio: 0.55,
        descKo: "이중언어 자유대화 · 타겟 비중↑ (10~12단어) + 네이티브 핵심 피드백",
        descVi: "Hội thoại song ngữ · Tăng tiếng Hàn (10~12 từ) + giải thích VN gọn",
        systemPromptRule:
          "학습자는 초급2(TOPIK 2급)입니다. 비율: 네이티브(베트남어 coach) 45% 핵심 피드백·유도 + 타겟(한국어 ko) 55%(10~12단어 일상 표현 + 자연스러운 후속 질문). 이유(-아/어서), 조건(-(으)면) 등을 활용하세요.",
        systemPromptRuleKoToVi:
          "학습자는 베트남어 초급2입니다. 비율: 네이티브(한국어 coach) 45% 핵심 피드백·유도 + 타겟(베트남어 vi) 55%(10~12단어 일상 표현 + 자연스러운 후속 질문).",
        ttsRate: 1.00,
        showRoman: true,
        showVN: "compact",
      },
      {
        id: "intermediate",
        labelKo: "중급",
        labelVi: "Trung cấp",
        conversationMode: "free",
        nativeRatio: 0.20,
        targetRatio: 0.80,
        descKo: "타겟 중심 자유대화 · 네이티브 뉘앙스 팁만 짧게 · 자연스러운 회화",
        descVi: "Tập trung nói tiếng Hàn · Mẹo VN ngắn gọn · Hội thoại tự nhiên",
        systemPromptRule:
          "학습자는 중급(TOPIK 3~4급)입니다. 비율: 타겟(한국어 ko) 80% 자연스러운 일상 회화 + 네이티브(베트남어 coach) 20% 짧은 뉘앙스 팁/격려 한 마디. 친근한 일상 해요체(-아요/어요, -네요, -거든요)만 사용하세요.",
        systemPromptRuleKoToVi:
          "학습자는 베트남어 중급입니다. 비율: 타겟(베트남어 vi) 80% 자연스러운 하노이 일상 회화 + 네이티브(한국어 coach) 20% 짧은 성조/뉘앙스 팁 한 마디.",
        ttsRate: 1.00,
        showRoman: false,
        showVN: false,
      },
    ],
  },

  // ==========================================================================
  // 🧠 학습 메모리 설정 (로컬 전용 · 방향별 분리 저장 · 추가 LLM 호출 0%)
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

  // 공통 LLM 호출 파라미터
  llm: {
    maxTokens: 440,
    temperature: 0.65,
  },

  // 브라우저 내장 무료 TTS (kr-vn-tutor/app.js 로직 복사·양방향화 + 사용자 속도 직접 지정)
  tts: {
    lang: "ko-KR",
    normalRate: 0.92,
    slowMultiplier: 0.78,
    minSlowRate: 0.48,
    iosRateFactor: 0.92,
    minIosRate: 0.48,
    pitch: 1.0,
    volume: 1.0,
    maxChunkLen: 170,
    androidPostCancelDelayMs: 120,
    utterTimeoutMs: 12000,
    defaultSpeedId: "auto",
    speedOptions: [
      { id: "auto", rate: null, label: "자동" },
      { id: "0.6", rate: 0.6, label: "0.6x" },
      { id: "0.7", rate: 0.7, label: "0.7x" },
      { id: "0.8", rate: 0.8, label: "0.8x" },
      { id: "0.9", rate: 0.9, label: "0.9x" },
      { id: "1.0", rate: 1.0, label: "1.0x" },
      { id: "1.2", rate: 1.2, label: "1.2x" },
    ],
    preferredVoices: ["sunhi", "injoon", "yuna", "sora", "google"],
    preferredVoicesVi: ["google", "an", "hanoi", "north", "linh"],
  },

  // 브라우저 내장 무료 STT (Android/PC 기존 유지) + iPhone 전용 MediaRecorder+VAD+Whisper STT(kr-vn-tutor 검증 패턴)
  stt: {
    lang: "ko-KR",
    maxAlternatives: 1,
    listenTimeoutMs: 12000,
    minUtteranceChars: 1,
    finalCommitDelayMs: 650,
    silenceAutoStopMs: 2200,
    startWatchdogMs: 2200,
    // kr-vn-tutor 번역 모드에서 아이폰 검증 완료된 0원 Cloudflare Groq Whisper Large v3 Turbo 엔드포인트
    whisperUrl: "https://proud-brook-b962.freepark707.workers.dev/stt",
    whisperTimeoutMs: 16000,
    vadSilenceMs: 2200,
    vadInitialWaitMs: 9500,
    vadMaxMs: 28000,
    autoListenDelayMs: 450,
    autoListenStorageKey: "kr_vn_talk_auto_listen_v1",
    iosAutoListenDefault: true,
  },

  // 하위 호환 기본 선생님 참조
  teacher: {
    nameKo: "지연 선생님",
    nameVi: "Cô Jiyeon",
    avatars: {
      idle: "./assets/teacher_idle.jpg",
      listening: "./assets/teacher_listening.jpg",
      thinking: "./assets/teacher_idle.jpg",
      speaking: "./assets/teacher_speaking.jpg",
    },
  },

  ui: {
    autoSpeakReply: true,
    showTranslationDefault: true,
    showRomanDefault: true,
    noticeDurationMs: 4600,
    proxyStorageKey: "kr_vn_talk_proxy_url_v1",
  },

  // 카톡·잘로(Zalo) 등 인앱 브라우저 자동 탈출 및 안내 배너 설정
  inAppEscape: {
    enabled: true,
    autoRedirect: true,
    sessionGuardKey: "kr_vn_talk_inapp_escaped_v1",
  },

  // Zalo/FaceTime 스타일 양방향 영상통화 (기본: 내 카메라 메인 + 우상단 선생님 PiP, 탭하면 스왑 · 100% 로컬 전용)
  cameraPip: {
    enabled: true,
    defaultMainView: "self", // "self" (내가 메인·선생님 PiP) | "teacher" (선생님 메인·내가 PiP)
    autoRequestOnCallStart: true,
    mirror: true,
    idealWidth: 720,
    idealHeight: 1280,
  },

  // 3D 선생님 모드 설정 (기본 = "illust" 일러스트 · 3D 토글 선택 시에만 지연 로드)
  // ★ 상업 안전 CC0 아바타 기본 탑재 (Quaternius — Ultimate Modular Women, CC0 1.0 Universal)
  // ★ 아바타 GLB 경로 / 조명·노출 / HDRI / 배경 보케 blur / 비세임·립싱크 / 표정 전부 config 노출
  teacher3d: {
    defaultMode: "illust",
    modelUrl: "./assets/models/teacher_casual.glb",
    avatarName: "Quaternius — Ultimate Modular Women (Casual)",
    avatarLicense: "CC0 1.0 Universal (Public Domain · Commercial OK · No Credit Required)",
    avatarSourceUrl: "https://quaternius.com/packs/ultimatemodularwomen.html",
    targetHeight: 1.70,
    maxPixelRatio: 2,
    gestureBlendSpeed: 6.0,
    // 몰입형 세로 영상통화 bust 샷 카메라 (메인 풀스크린 / 데스크탑 / 우상단 PiP 각각 최적 프레이밍)
    camera: {
      fov: 30,
      x: 0.0,
      y: 1.44,
      z: 1.56,
      lookAtY: 1.32,
      // 가로 화면(데스크탑) 미세 보정
      landscapeZ: 1.52,
      landscapeLookAtY: 1.35,
      // 우상단 작은 PiP 창일 때: 자막이 없으므로 얼굴·입모양이 중앙에 크게 보이도록 타이트 클로즈업!
      pipFov: 28,
      pipY: 1.53,
      pipZ: 0.94,
      pipLookAtY: 1.49,
    },
    // ★ 영화급 인물사진 렌더 설정 (아이폰 Safari 60fps 우선 · 꼬룡이 4형제 재사용 가능)
    render: {
      toneMapping: "ACESFilmic",
      exposure: 1.02,
      maxPixelRatio: 2,
      // 로컬 CC0 HDRI (Poly Haven Brown Photostudio 02 · 조명/반사 전용, 배경 표시 안 함)
      hdriUrl: "./assets/env/studio_warm_1k.hdr",
      envIntensity: 0.72,
      // 좌측 창문 햇살 방향에 맞춘 3점 인물 조명 + 헤어 림라이트
      hemiSkyColor: 0xfff6e8,
      hemiGroundColor: 0x9e8874,
      hemiIntensity: 0.50,
      keyLightColor: 0xfff1dc,
      keyLightIntensity: 1.16,
      fillLightColor: 0xe8f1ff,
      fillLightIntensity: 0.54,
      rimLightColor: 0xffdfb0,
      rimLightIntensity: 1.62,
      // 배경 보케 (투명 3D 캔버스 뒤 CSS blur 배경 = GPU DOF 없이 아이폰 인물모드 효과)
      bgImageUrl: "./assets/bg_room_cozy.jpg",
      bgBlurPx: 5.5,
      bgBrightness: 0.96,
      bgSaturate: 1.06,
      bgVignetteOpacity: 0.34,
      bgGradientFallback: "radial-gradient(circle at 30% 25%, #f5ebd9 0%, #dccbb6 58%, #8f7e6d 100%)",
      // 그라운딩 컨택트 섀도우 & 선택적 데스크탑 DOF 토글 (모바일 기본 off)
      contactShadowOpacity: 0.36,
      dofEnabled: false,
      // 재질 과반사 억제 & 눈 하이라이트 살리기
      materials: {
        skinRoughness: 0.68,
        skinEnvIntensity: 0.64,
        hairRoughness: 0.50,
        hairMetalness: 0.05,
        hairEnvIntensity: 1.15,
        eyeRoughness: 0.08,
        eyeEnvIntensity: 1.65,
        glassesRoughness: 0.24,
        glassesEnvIntensity: 1.15,
        outfitRoughness: 0.88,
        outfitEnvIntensity: 0.42,
      },
      // '살아있는' 아이들 모션 강도 (호흡·미세 고개 드리프트·미세 체중이동)
      aliveIdle: {
        breathAmp: 1.0,
        headDriftAmp: 1.0,
        weightShiftAmp: 1.0,
      },
    },
    // 방향별 방 조명/배경 톤 & 레거시 Quaternius 복장 컬러
    outfits: {
      vi_to_ko: {
        topColor: 0x6f8f7b,
        bottomColor: 0x3b424c,
        hairMain: 0x2b221e,
        hairAccent: 0x3b2f29,
        skinTone: 0xf1ccb0,
        wallColor: 0xe9dfd0,
        ambientAccent: 0xfff5e6,
      },
      ko_to_vi: {
        topColor: 0xb66f53,
        bottomColor: 0x3d3834,
        hairMain: 0x221b18,
        hairAccent: 0x332722,
        skinTone: 0xebc2a2,
        wallColor: 0xede0d1,
        ambientAccent: 0xfff0dc,
      },
    },
    // ★ 3D 비세임(Oculus Visemes + ARKit) 립싱크 & 표정 설정 (타 아바타·꼬룡이 4형제 재사용 가능)
    lipsync: {
      enabled: true,
      mode: "viseme3d", // "viseme3d" (3D 모프타겟) | "overlay2d" (2D SVG 폴백)
      visemeStrength: 0.90,
      consonantStrength: 0.68,
      syllableHz: 6.4,
      secondaryHz: 11.8,
      pauseCycleHz: 1.4,
      boundaryBoost: 0.92,
      boundaryDecayPerSec: 6.4,
      expressionsEnabled: true,
      expressionDurationMs: 2800,
      blinkEnabled: true,
      // 2D 폴백용 옵션 (모프타겟 없는 GLB 로드 시 자동 활용)
      anchorWorldPos: { x: 0.0, y: 1.495, z: 0.105 },
      referenceWidthM: 0.12,
      scaleMultiplier: 1.0,
      halfThreshold: 0.24,
      wideThreshold: 0.6,
    },
  },
};
