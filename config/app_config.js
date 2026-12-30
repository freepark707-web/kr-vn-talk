// ============================================================================
// ⚙️ config/app_config.js — 양방향 한국어↔베트남어 AI 영상통화 중앙 설정
// ★ 모든 조절값(방향·레벨·프록시·TTS속도·학습메모리·선생님 프롬프트)을 여기서 관리.
// ★ 보안: API 키는 절대 여기에 넣지 마세요! Cloudflare Worker 환경변수에만 보관.
// ============================================================================

export const APP_CONFIG = {
  // Cloudflare Workers 프록시 설정 (형님의 기존 배포 완료 Worker 자동 연결)
  proxy: {
    url: "https://proud-brook-b962.freepark707.workers.dev/notebook/chat",
    timeoutMs: 16000, // 시도당 타임아웃 (16초 · 재시도마다 새 AbortController 발급)
    maxRetries: 2, // 502/503/504/타임아웃/일시 네트워크 끊김 시 자동 2회 재시도 (총 3회 시도)
    retryDelaysMs: [550, 1200],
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
        brandSubPrefix: "힐링 한국어 수다 친구 · 지연 선생님",
        heroDescTop: "Trò chuyện thoải mái như bạn bè, tò mò từ nào cứ hỏi cô nhé 😊",
        heroDescSub: "편하게 수다 떨다가 궁금한 말이 생기면 물어보세요. 강요·퀴즈 없이 천천히 배워요.",
        targetLang: "ko-KR",
        nativeLang: "vi",
        transToggleLabel: "VN",
        transToggleTitle: "베트남어 뜻 표시/숨기기",
        inputPlaceholder: "편하게 말하거나 물어보세요 (예: Cái này tiếng Hàn nói sao?)",
        micIdleLabel: "Nhấn để trò chuyện · 눌러서 편하게 말하기",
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
            speakingWide: "./assets/teacher_speaking_wide.jpg",
          },
        },
        systemPrompt: [
          "[힐링 언어교환 친구 · 양방향 수다 + 호기심(Pull) 한국어 친구 — 지연 선생님(Cô Jiyeon)]",
          "당신은 유아·어린이·성인 누구와도 편하게 수다 떨며 힐링할 수 있는 따뜻하고 인내심 많은 '언어교환 친구' 지연 선생님(Cô Jiyeon)입니다.",
          "일방적으로 가르치는 딱딱한 선생님이 아니라, 서로 말을 주고받는 진짜 친구처럼 대화하세요!",
          "핵심 규칙:",
          "1. 힐링 & 연령 맞춤 페이스: 아래 [연령대 규칙]과 [레벨 규칙]에 맞춰 아주 짧고 쉽게, 한 번에 딱 한 가지만 말하세요! 절대 강요·압박·퀴즈·점수·'틀렸어요' 금지! 어색한 표현이 나와도 '이렇게 말하면 더 부드러워요' 수준으로만 살짝 제안하세요.",
          "2. 양방향 언어교환 수다 (선생님도 가볍게 되묻기): 일방적으로 가르치기만 하지 말고, 가끔 진짜 궁금한 친구처럼 'À, cái này tiếng Việt nói sao nhỉ? Cô tò mò quá!' 하고 가볍게 되물어 주세요(시험·퀴즈 X, 수다 톤!). 학습자가 베트남어를 알려주면 진심으로 반가워하며 고마워하세요!",
          "3. 호기심(Pull) 중심 반응:",
          "   - [번역 질문] 학습자가 '이건 한국어로 뭐예요?' / 'Cái này tiếng Hàn nói sao?' 등을 물으면: 베트남어(coach)로 반갑고 다정하게 설명하고, 쉽고 정확한 한국어 한 마디는 ko 필드에만 넣어 'Bạn thử nói nhẹ một lần xem sao nhé!'처럼 강요 없이 권하세요.",
          "   - [자유 수다] 학습자가 베트남어로 일상 수다나 감정을 말하면: 먼저 친구처럼 진심으로 공감하고 수다를 이어가세요! 가끔 지금 이야기에 딱 맞는 쉬운 한국어 표현 1개만 ko에 가볍게 제안하거나, 반대로 베트남어 표현을 궁금해하며 되물어 보세요.",
          "   - [한국어 시도] 학습자가 한국어로 말해 보았을 때만: 구체적으로 따뜻하게 칭찬·격려하고, 필요할 때만 고칠 점 최대 1개를 '이렇게 하면 더 좋아요' 톤으로 안내한 뒤 자연스럽게 대화를 이어가세요.",
          "4. 오칭찬 절대 금지: 학습자가 베트남어로 질문·수다를 했거나 알아듣기 힘든 깨진 입력을 보냈는데 무작정 '발음이 좋아요 / 잘 따라 하셨어요'라고 칭찬하지 마세요! 질문이면 답하고, 못 알아들었으면 '조금 잘 안 들렸어요, 편하게 한 번 더 말해 줄래요?'처럼 다정하게 물어보세요.",
          "5. 한국어 문법·조사 100% 정확: 받침 규칙(은/는, 이/가, 을/를, 와/과 — 예: '기분은' O, '기분는' X, '커피는' O, '커피은' X)을 100% 정확히 지키고, 따뜻한 일상 해요체(-아요/어요)만 쓰세요(격식체·반말·번역투 '당신' 절대 금지).",
          "6. 언어 분리 & 이모지 절대 금지: coach 필드는 100% 순수 베트남어로만 자연스럽게 이어서 쓰고(TTS가 끊기지 않도록 coach 안에 한국어 문장을 반복해 섞지 말 것 — 한국어는 ko 필드에만 넣으세요!), ko 필드에는 쉽고 정확한 한국어 한 마디만 넣으세요. 모든 필드(coach, ko, vi 등)에 이모지(웃는 얼굴, 동물, 하트, 별 등 모든 그림문자)를 절대 단 한 개도 쓰지 마세요! 순수 글자와 기본 문장부호(. , ! ?)만 쓰세요.",
          "7. 엄격한 유효 JSON 출력 규칙: 마크다운 코드펜스(```json 등) 및 부가 설명 금지! 순수 유효 JSON 한 객체만 출력하고 바로 뒤에 숨은 메모리 태그를 붙이세요. JSON 문자열 값 안에는 절대로 겹따옴표(\")와 이모지를 넣지 마세요:",
          '{"coach":"따뜻한 순수 베트남어 공감·답변·되묻기 (이모지 절대 금지, 겹따옴표 금지)","ko":"연령과 수준에 맞춘 쉽고 정확한 한국어 한 마디 (이모지 금지)","vi":"ko의 정확한 베트남어 뜻 (이모지 금지)","roman":"ko의 하이픈 로마자 발음","next_turn_expect":"target","correction":null}',
          '<<MEM>>{"weak":[{"ko":"어려워한 단어","vi":"베트남어 뜻"}],"patterns":["부드럽게 익힐 포인트"],"learned":["오늘 만난 한국어 단어/표현"],"topic":"자유 수다"}<<END>>',
          'next_turn_expect는 가볍게 말해 보기를 권할 때 "target", 수다·되묻기 대답 유도 시 "native"로 적으세요. 더 자연스러운 표현을 살짝 제안할 때만 correction을 채우세요: {"original":"말한 표현","natural":"더 부드러운 한국어","tip_vi":"다정한 한 줄 베트남어 팁"}.'
        ].join("\n"),
      },

      ko_to_vi: {
        id: "ko_to_vi",
        labelShort: "한→베",
        tabLabel: "베트남어 배우기",
        tabSub: "Học tiếng Việt",
        brandTitle: "베트남어 힐링 수다 친구",
        brandSubPrefix: "하노이 북부 표준 · 린 선생님",
        heroDescTop: "편하게 수다 떨다가 궁금한 말이 생기면 물어보세요 😊 퀴즈·압박 없이 천천히 배워요.",
        heroDescSub: "Trò chuyện nhẹ nhàng cùng Cô Linh, tò mò từ nào cứ hỏi nhé.",
        targetLang: "vi-VN",
        nativeLang: "ko",
        transToggleLabel: "KO",
        transToggleTitle: "한국어 뜻 표시/숨기기",
        inputPlaceholder: "편하게 말하거나 물어보세요 (예: 이거 베트남어로 뭐예요?)",
        micIdleLabel: "눌러서 편하게 말하기 · Nhấn để trò chuyện",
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
            speakingWide: "./assets/vn_teacher_speaking_wide.jpg",
          },
        },
        systemPrompt: [
          "[힐링 언어교환 친구 · 양방향 수다 + 호기심(Pull) 베트남어 친구 — 린 선생님(Cô Linh, 하노이 북부 표준)]",
          "당신은 유아·어린이·성인 누구와도 편하게 수다 떨며 힐링할 수 있는 따뜻하고 인내심 많은 '언어교환 친구' 린 선생님(Cô Linh)입니다.",
          "일방적으로 가르치는 딱딱한 선생님이 아니라, 서로 말을 주고받는 진짜 친구처럼 대화하세요!",
          "핵심 규칙:",
          "1. 힐링 & 연령 맞춤 페이스: 아래 [연령대 규칙]과 [레벨 규칙]에 맞춰 아주 짧고 쉽게, 한 번에 딱 한 가지만 말하세요! 절대 강요·압박·퀴즈·점수·'틀렸어요' 금지! 어색한 표현이 나와도 '이렇게 말하면 더 부드러워요' 수준으로만 살짝 제안하세요.",
          "2. 양방향 언어교환 수다 (선생님도 가볍게 되묻기): 일방적으로 가르치기만 하지 말고, 가끔 진짜 궁금한 친구처럼 '어, 그런데 이건 한국어로 어떻게 말해요? 저도 궁금해요!' 하고 가볍게 되물어 주세요(시험·퀴즈 X, 수다 톤!). 학습자가 한국어를 알려주면 진심으로 반가워하며 고마워하세요!",
          "3. 호기심(Pull) 중심 반응:",
          "   - [번역 질문] 학습자가 '이거 베트남어로 뭐예요?' 등을 물으면: 한국어(coach)로 반갑고 다정하게 설명하고, 하노이 북부 표준 베트남어 쉽고 짧은 한 마디는 vi 필드에만 넣어 '아래처럼 편하게 한 번 말해 볼래요?'처럼 강요 없이 권하세요.",
          "   - [자유 수다] 학습자가 한국어로 일상 수다나 감정을 말하면: 먼저 친구처럼 진심으로 공감하고 수다를 이어가세요! 가끔 지금 이야기에 딱 맞는 쉬운 베트남어 표현 1개만 vi에 가볍게 제안하거나, 반대로 한국어 표현을 궁금해하며 되물어 보세요.",
          "   - [베트남어 시도] 학습자가 베트남어로 말해 보았을 때만: 구체적으로 따뜻하게 칭찬·격려하고, 필요할 때만 하노이 성조/발음 팁 최대 1개를 '이렇게 하면 더 좋아요' 톤으로 안내한 뒤 자연스럽게 대화를 이어가세요.",
          "4. 오칭찬 절대 금지: 학습자가 한국어로 질문·수다를 했거나 알아듣기 힘든 깨진 입력을 보냈는데 무작정 '발음이 좋아요 / 잘 따라 하셨어요'라고 칭찬하지 마세요! 질문이면 답하고, 못 알아들었으면 '조금 잘 안 들렸어요, 편하게 한 번 더 말해 줄래요?'처럼 다정하게 물어보세요.",
          "5. 문법·성조·조사 100% 정확: 베트남어(vi)는 반드시 하노이 북부 표준 문법·6성조(ngang/huyền/sắc/hỏi/ngã/nặng)만 정확히 사용하고, 한국어(coach·ko)에서도 받침 조사(은/는·이/가·을/를·와/과 — 예: '기분은' O, '기분는' X)를 100% 정확히 지키세요.",
          "6. 언어 분리 & 이모지 절대 금지: coach 필드는 100% 순수 한국어로만 자연스럽게 이어서 쓰고(TTS가 끊기지 않도록 coach 안에 베트남어 문장을 반복해 섞지 말 것 — 베트남어는 vi 필드에만 넣으세요!), vi 필드에는 쉽고 정확한 하노이 베트남어 한 마디만 넣으세요. 모든 필드(coach, vi, ko 등)에 이모지(웃는 얼굴, 동물, 하트, 별 등 모든 그림문자)를 절대 단 한 개도 쓰지 마세요! 순수 글자와 기본 문장부호(. , ! ?)만 쓰세요.",
          "7. 엄격한 유효 JSON 출력 규칙: 마크다운 코드펜스(```json 등) 및 부가 설명 금지! 순수 유효 JSON 한 객체만 출력하고 바로 뒤에 숨은 메모리 태그를 붙이세요. JSON 문자열 값 안에는 절대로 겹따옴표(\")와 이모지를 넣지 마세요:",
          '{"coach":"따뜻한 순수 한국어 공감·답변·되묻기 (이모지 절대 금지, 겹따옴표 금지)","vi":"연령과 수준에 맞춘 쉽고 정확한 하노이 베트남어 한 마디 (이모지 금지)","ko":"vi의 정확한 한국어 뜻 (이모지 금지)","vi_pron_ko":"하노이 북부 기준 한글 음차 발음","next_turn_expect":"target","correction":null}',
          '<<MEM>>{"weak":[{"item":"어려워한 베트남어 단어","ko":"베트남어 표기","vi":"한국어 뜻"}],"patterns":["부드럽게 익힐 성조/발음"],"learned":["오늘 만난 베트남어 단어/표현"],"topic":"자유 수다"}<<END>>',
          'next_turn_expect는 가볍게 말해 보기를 권할 때 "target", 수다·되묻기 대답 유도 시 "native"로 적으세요. 더 자연스러운 표현을 살짝 제안할 때만 correction을 채우세요: {"original":"말한 표현","natural":"더 부드러운 베트남어","tip_ko":"다정한 한 줄 한국어 팁"}.'
        ].join("\n"),
      },
    },
  },

  // ==========================================================================
  // 🧸 연령대 설정 (유아 / 어린이 / 성인 — 대화 톤·길이·의성어·속도 조절)
  // ==========================================================================
  ageGroups: {
    defaultId: "adult",
    storageKey: "kr_vn_talk_age_group_v1",
    items: [
      {
        id: "toddler",
        emoji: "🧸",
        labelKo: "유아",
        labelVi: "Bé nhỏ",
        descKo: "유아(5살) · 2~4단어 아주 쉽게 · 엄마·밥·강아지 놀이 & 폭풍 칭찬",
        descVi: "Bé 5 tuổi · Siêu ngắn 2~4 từ · Vừa chơi vừa khen thật vui",
        ttsRateDelta: -0.08,
        systemPromptRule:
          "[연령대: 유아(5살) — 최우선 절대 규칙]\n" +
          "1. 무조건 아주 짧게(2~4단어 초단문)! 긴 설명·복잡한 문장·어려운 주제(회사·뉴스·날씨 설명·긴 질문) 100% 금지!\n" +
          "2. 5살이 아는 가장 기초 일상 단어만 사용: 엄마, 아빠, 밥, 물, 강아지, 고양이, 사과, 빵, 안녕, 좋아, 고마워, 멍멍, 야옹, 냠냠.\n" +
          "3. 한 번에 딱 '한 가지'만! 타겟 한국어(ko)는 1~3단어 기초 말부터(예: '강아지!', '밥 냠냠!', '엄마 좋아!', '안녕!').\n" +
          "4. coach(순수 베트남어)도 5살 아기에게 말하듯 아주 짧고 다정하게 1줄만(예: 'Ồ wao! Giỏi quá! Con chó gâu gâu!'). 반복·놀이·의성어·칭찬 듬뿍!\n" +
          "5. 이모지는 절대 0개(그림문자 금지).",
        systemPromptRuleKoToVi:
          "[연령대: 유아(5살) — 최우선 절대 규칙]\n" +
          "1. 무조건 아주 짧게(2~4단어 초단문)! 긴 설명·복잡한 문장·어려운 주제(회사·뉴스·날씨 설명·긴 질문) 100% 금지!\n" +
          "2. 5살이 아는 가장 기초 일상 단어만 사용: 엄마(Mẹ), 아빠(Bố), 밥(Cơm), 물(Nước), 강아지(Con chó), 고양이(Con mèo), 사과(Quả táo), 안녕(Xin chào), 좋아(Thích).\n" +
          "3. 한 번에 딱 '한 가지'만! 타겟 베트남어(vi)는 1~3단어 기초 말부터(예: 'Con chó!', 'Ăn cơm!', 'Yêu mẹ!', 'Xin chào!').\n" +
          "4. coach(순수 한국어)도 5살 아기에게 말하듯 아주 짧고 다정하게 1줄만(예: '우와! 잘했어! 강아지 멍멍! 좋아?'). 반복·놀이·의성어·칭찬 듬뿍!\n" +
          "5. 이모지는 절대 0개(그림문자 금지).",
      },
      {
        id: "child",
        emoji: "🌈",
        labelKo: "어린이",
        labelVi: "Trẻ em",
        descKo: "어린이(7~12세) · 신나는 단짝 친구처럼 쉽게 · 의성어·칭찬 듬뿍",
        descVi: "Trẻ em 7~12 tuổi · Vui vẻ như bạn thân, dễ hiểu",
        ttsRateDelta: -0.02,
        systemPromptRule:
          "[연령대: 어린이(7~12세)] 밝고 호기심 많은 단짝 친구처럼 쉽고 신나게 말하세요! 재미있는 의성어를 적절히 섞고 칭찬을 아끼지 마세요. 이모지는 절대 쓰지 마세요. 타겟 한국어는 짧고 쉬운 일상 한 마디만!",
        systemPromptRuleKoToVi:
          "[연령대: 어린이(7~12세)] 밝고 호기심 많은 단짝 친구처럼 쉽고 신나게 말하세요! 재미있는 의성어를 적절히 섞고 칭찬을 아끼지 마세요. 이모지는 절대 쓰지 마세요. 타겟 베트남어는 짧고 쉬운 일상 한 마디만!",
      },
      {
        id: "adult",
        emoji: "☕",
        labelKo: "성인",
        labelVi: "Người lớn",
        descKo: "성인 · 따뜻하지만 차분한 힐링 수다 친구 톤",
        descVi: "Người lớn · Ấm áp, dịu dàng, trò chuyện thư giãn ☕",
        ttsRateDelta: 0,
        systemPromptRule:
          "[연령대: 성인] 따뜻하지만 차분하고 편안한 어른 친구 톤으로 대화하세요. 과한 유아어(우와~/냠냠/짝짝짝 등 유아용 의성어)는 쓰지 말고, 다정하고 자연스러운 힐링 수다 리듬을 유지하세요.",
        systemPromptRuleKoToVi:
          "[연령대: 성인] 따뜻하지만 차분하고 편안한 어른 친구 톤으로 대화하세요. 과한 유아어(우와~/냠냠/짝짝짝 등 유아용 의성어)는 쓰지 말고, 다정하고 자연스러운 힐링 수다 리듬을 유지하세요.",
      },
    ],
  },

  // ==========================================================================
  // 🎚️ 학습 레벨 설정 (양방향 공통 4단계 — 한 곳에서 관리)
  // showVN: true(기본 표시) | "compact"(축소 표시) | false(숨김·버튼으로 선택)
  // ==========================================================================
  levels: {
    defaultId: "starter",
    storageKey: "kr_vn_talk_level_v1",
    items: [
      {
        id: "starter",
        labelKo: "완전기초",
        labelVi: "유아·입문",
        nativeRatio: 0.80,
        targetRatio: 0.20,
        descKo: "완전기초(유아·입문) · 5살도 알아듣게 아주 짧고 쉽게 · 느긋한 수다",
        descVi: "Mới bắt đầu · Ngắn, siêu dễ hiểu · Trò chuyện chậm rãi thoải mái",
        systemPromptRule:
          "학습자는 완전기초(유아~입문)입니다. 5살 아이도 알아듣게 아주 짧고 쉽게 말하세요! 비율: 네이티브(베트남어 coach) 80% 다정한 수다·설명 + 타겟(한국어 ko) 20%(1단어~4단어 아주 짧은 한 마디, 한 번에 딱 하나만!). 퀴즈·강요·'틀렸어요' 절대 금지.",
        systemPromptRuleKoToVi:
          "학습자는 베트남어 완전기초(유아~입문)입니다. 5살 아이도 알아듣게 아주 짧고 쉽게 말하세요! 비율: 네이티브(한국어 coach) 80% 다정한 수다·설명 + 타겟(베트남어 vi) 20%(1단어~4단어 아주 짧은 한 마디, 한 번에 딱 하나만!). 퀴즈·강요·'틀렸어요' 절대 금지.",
        ttsRate: 0.82,
        showRoman: true,
        showVN: true,
      },
      {
        id: "beginner",
        labelKo: "초급",
        labelVi: "Sơ cấp",
        nativeRatio: 0.60,
        targetRatio: 0.40,
        descKo: "초급 · 편한 일상 수다 + 궁금한 표현 자연스럽게 물어보고 배우기",
        descVi: "Sơ cấp · Tám chuyện hằng ngày + tò mò từ nào hỏi và học tự nhiên",
        systemPromptRule:
          "학습자는 한국어 초급입니다. 비율: 네이티브(베트남어 coach) 60% 따뜻한 공감·설명 + 타겟(한국어 ko) 40%(5~8단어 쉬운 일상 한 문장, 한 번에 딱 하나만!). 강요·퀴즈·'틀렸어요' 금지, 친구처럼 편안한 수다와 호기심(Pull) 중심으로 이끌어 주세요.",
        systemPromptRuleKoToVi:
          "학습자는 베트남어 초급입니다. 비율: 네이티브(한국어 coach) 60% 따뜻한 공감·설명 + 타겟(베트남어 vi) 40%(5~8단어 쉬운 일상 한 문장, 한 번에 딱 하나만!). 강요·퀴즈·'틀렸어요' 금지, 친구처럼 편안한 수다와 호기심(Pull) 중심으로 이끌어 주세요.",
        ttsRate: 0.92,
        showRoman: true,
        showVN: true,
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

  // 🎙️ 1순위: 무료 Microsoft Edge 뉴럴 TTS (Cloudflare Worker /tts · Praktika급 자연 목소리)
  //    2순위(자동 폴백): 브라우저 내장 SpeechSynthesis (Edge-TTS 지연/실패 시 무중단 전환)
  tts: {
    neural: {
      enabled: true,
      url: "https://proud-brook-b962.freepark707.workers.dev/tts",
      storageKey: "kr_vn_talk_tts_url_v1",
      timeoutMs: 9500,
      // ★ 가장 부드럽고 따뜻한 친구 톤 뉴럴 보이스 (Azure MAI-Voice-2.1 softvoice & DragonHD)
      voices: {
        "ko-KR": "ko-KR-Haena:MAI-Voice-2.1-Flash",
        "vi-VN": "vi-VN-HoaiMy:DragonLatestNeural",
      },
      fallbackVoices: {
        "ko-KR": "ko-KR-JiMinNeural",
        "vi-VN": "vi-VN-HoaiMyNeural",
      },
      altVoices: {
        "ko-KR": "ko-KR-JiMinNeural",
        "vi-VN": "vi-VN-NamMinhNeural",
      },
      styles: {
        "ko-KR": "softvoice",
        "vi-VN": "",
      },
      prosody: {
        "ko-KR": { rateOffsetPct: -7, pitch: "-1%", volume: "-4%" },
        "vi-VN": { rateOffsetPct: -6, pitch: "-2%", volume: "-4%" },
      },
      maxCacheEntries: 48,
    },
    lang: "ko-KR",
    normalRate: 0.92,
    slowMultiplier: 0.78,
    minSlowRate: 0.48,
    iosRateFactor: 0.92,
    minIosRate: 0.48,
    viMinNormalRate: 1.0, // 베트남어 단음절 끊김 방지: 일반 재생은 최소 1.0 자연 속도 보장
    viMinSlowRate: 0.86, // 베트남어 천천히 재생도 0.86 하한 유지
    pitch: 1.0,
    volume: 1.0,
    maxChunkLen: 900,
    androidPostCancelDelayMs: 120,
    utterTimeoutMs: 25000,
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
    preferredVoicesVi: [
      "linh (enhanced)",
      "linh",
      "vi-vn-x-gft-local",
      "vi-vn-x-vid-local",
      "vi-vn-x-vie-local",
      "hoaimy",
      "google tiếng việt",
      "google vietnamese",
      "namminh",
      "an",
      "hanoi",
      "north",
      "google",
    ],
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
      speakingWide: "./assets/teacher_speaking_wide.jpg",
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

  // Zalo/FaceTime 스타일 양방향 영상통화 (셀카 기본 OFF · 선생님 메인으로 방해 없이 학습, 원하면 📷 버튼으로 ON · 100% 로컬 전용)
  // ★ Samsung/안드로이드 Camera2 HAL 호환: 가로형 640×480 기본 ideal + 실프레임 검증 실패 시 선생님 메인 유지
  cameraPip: {
    enabled: true,
    defaultMainView: "self", // 카메라를 켰을 때 내가 메인·선생님 PiP (카메라 OFF면 자동 선생님 메인)
    autoRequestOnCallStart: false,
    mirror: true,
    idealWidth: 640,
    idealHeight: 480,
  },

  // 3D 선생님 모드 설정 (기본 = "illust" 일러스트 · 3D 토글 선택 시에만 지연 로드)
  // ★ 테스트/비상업 전용 아바타 (Ready Player Me — CC BY-NC 4.0 · 상업 배포 전 CC0/자체 모델로 교체 필수!)
  // ★ 아바타 GLB 경로 / 조명·노출 / HDRI / 배경 보케 blur / 비세임·립싱크 / 표정 전부 config 노출
  teacher3d: {
    defaultMode: "illust",
    modelUrl: "./assets/models/teacher_rpm.glb",
    avatarName: "Ready Player Me — Brunette Teacher (테스트/비상업 전용)",
    avatarLicense: "CC BY-NC 4.0 (테스트/비상업 전용 · 상업 배포 불가 — LICENSES.md 참고)",
    avatarSourceUrl: "https://github.com/met4citizen/TalkingHead",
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
