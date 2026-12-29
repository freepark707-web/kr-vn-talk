// ============================================================================
// 📞 src/main.js — kr-vn-talk 양방향(베→한 / 한→베) AI 영상통화 컨트롤러
// ★ 무료 브라우저 STT(ko-KR / vi-VN) + 무료 브라우저 TTS(kr-vn-tutor 복사)
//   + 6성조·하노이 한글 음차(kr-vn-tutor 복사) + 방향별 레벨 & 로컬 학습 메모리
// ★ 음성 녹음/저장/전송 0% (실시간 인식만)
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js?v=20.0.0";
import {
  bindFirstGestureUnlock,
  hasVoiceForLang,
  isTtsSupported,
  primeTtsInGesture,
  speakMixedSegments,
  speakText,
  stopSpeech,
  stripAllEmojis,
} from "./tts.js?v=20.0.0";
import {
  createKoreanRecognizer,
  detectBrowserEnv,
  isAndroidDevice,
  isIosDevice,
  isIosNonSafari,
  isIosSafari,
  isIosStandalonePwa,
  isSttSupported,
  requestMicPermissionOnly,
  shouldUseWhisperStt,
} from "./stt.js?v=20.0.0";
import {
  assessLearnerUtterance,
  getActiveProxyUrl,
  requestTeacherReply,
  saveProxyUrl,
} from "./llm.js?v=20.0.0";
import { romanizeKorean } from "./romanize.js?v=20.0.0";
import { analyzeViSentence, viPhraseToHanoiHangul } from "./viet_tone.js?v=20.0.0";
import { attachKoParticle, fixKoreanParticles } from "./ko_grammar.js?v=20.0.0";
import {
  buildOpeningWithMemory,
  clearMemoryProfile,
  loadMemoryProfile,
  recordTopicVisit,
  recordTurnMemory,
} from "./memory.js?v=20.0.0";
import { initInAppEscape } from "./inapp_escape.js?v=20.0.0";
import { createSelfCameraPip } from "./camera_pip.js?v=20.0.0";

const $ = (id) => document.getElementById(id);

const STATE_LABELS = {
  idle: { ko: "대기 중", vi: "Sẵn sàng" },
  listening: { ko: "듣는 중...", vi: "Cô đang nghe..." },
  thinking: { ko: "잠시만요...", vi: "Chờ cô một chút..." },
  speaking: { ko: "말하는 중", vi: "Cô đang nói" },
};

const appState = {
  directionId: APP_CONFIG.directions.defaultId, // "vi_to_ko" | "ko_to_vi"
  topics: [],
  guidedBank: null,
  guidedDeck: [],
  guidedIndex: 0,
  guidedPhase: "repeat", // "repeat" | "word_quiz"
  activeTopic: null,
  activeAgeId: (APP_CONFIG.ageGroups && APP_CONFIG.ageGroups.defaultId) || "adult",
  activeLevelId: APP_CONFIG.levels.defaultId,
  activeSpeedId: APP_CONFIG.tts.defaultSpeedId || "auto",
  autoListenEnabled: false,
  memoryProfile: loadMemoryProfile(APP_CONFIG.directions.defaultId),
  teacherState: "idle",
  showTrans: APP_CONFIG.ui.showTranslationDefault,
  transCompact: false,
  showPron: APP_CONFIG.ui.showRomanDefault,
  messages: [],
  callSeconds: 0,
  callTimerId: null,
  busy: false,
  noticeTimerId: null,
  voiceFallbackNotified: false,
  lastTtsEndAt: 0,
  pendingMicStartTimer: null,
  consecutiveSttFails: 0,
  avatarMode: (APP_CONFIG.teacher3d && APP_CONFIG.teacher3d.defaultMode) || "illust",
  preferredMainView: (APP_CONFIG.cameraPip && APP_CONFIG.cameraPip.defaultMainView) || "self",
  mainView: "teacher", // "self" (내 카메라 메인·선생님 PiP) | "teacher" (선생님 메인·내 PiP)
  expectedTurnLang: "target", // "target" (가볍게 따라 말하기) | "native" (질문/자유 수다)
  webSpeechManualLang: null,  // Android/PC Web Speech 1-언어 제한 수동 전환용 ("target" | "native" | null)
  lastSpokenSegments: [],
  sessionLearned: [],         // 이번 통화에서 자연스럽게 만난 표현들 (세션 끝 힐링 마무리 인사 전용)
  sessionUserTurns: 0,
};

const CURIOSITY_PROMPTS = {
  vi_to_ko: {
    pillLabel: "💬 Cái này nói sao? · 뭐예요?",
    trayTitle: "💬 Tò mò từ nào cứ hỏi cô nhé · 궁금한 말을 물어보세요!",
    customLabel: "✍️ 직접 물어보기 (Tiếng Hàn nói sao...)",
    customPrefix: "Cái này tiếng Hàn nói sao ạ: ",
    chips: [
      { label: "😋 '맛있어요'는 한국어로 뭐예요?", text: "'Ngon quá' tiếng Hàn nói sao ạ?" },
      { label: "🙏 '고마워요'는 어떻게 말해요?", text: "'Cảm ơn' tiếng Hàn nói thế nào cho dễ thương ạ?" },
      { label: "☕ 커피 주문할 때 뭐라고 해요?", text: "Muốn gọi cà phê bằng tiếng Hàn thì nói sao cô?" },
      { label: "😮‍💨 오늘 좀 피곤해요...", text: "Hôm nay mình hơi mệt một chút cô ơi." },
    ],
  },
  ko_to_vi: {
    pillLabel: "💬 이건 뭐예요?",
    trayTitle: "💬 궁금한 말을 편하게 물어보세요! (강요·퀴즈 없어요)",
    customLabel: "✍️ 직접 물어보기 (이거 베트남어로 뭐예요?)",
    customPrefix: "베트남어로 뭐예요? ",
    chips: [
      { label: "😋 '맛있어요' 베트남어로 뭐예요?", text: "맛있어요는 베트남어로 뭐예요?" },
      { label: "🙏 '고마워요' 어떻게 말해요?", text: "고마워요는 베트남어로 어떻게 말해요?" },
      { label: "☕ 아이스 커피 주세요는 뭐예요?", text: "아이스 커피 한 잔 주세요는 베트남어로 뭐예요?" },
      { label: "😮‍💨 오늘 좀 피곤해요...", text: "선생님, 오늘 좀 피곤해요." },
    ],
  },
};

const FALLBACK_GUIDED_VI_TO_KO = [
  {
    ko: "오늘 기분이 좋아요.",
    roman: "o-neul gi-bu-ni jo-a-yo.",
    vi: "Hôm nay tâm trạng tôi rất vui.",
    word: { ko: "기분", roman: "gi-bun", vi: "tâm trạng" },
    choices: ["tâm trạng", "thời tiết", "gia đình"],
  },
  {
    ko: "커피 한 잔 주세요.",
    roman: "keo-pi han jan ju-se-yo.",
    vi: "Cho tôi một ly cà phê.",
    word: { ko: "주세요", roman: "ju-se-yo", vi: "cho tôi" },
    choices: ["cho tôi", "bao nhiêu", "ngon quá"],
  },
];

const FALLBACK_GUIDED_KO_TO_VI = [
  {
    vi: "Hôm nay tôi rất vui.",
    vi_pron_ko: "홈 나이 또이 젓 부이.",
    ko: "오늘 기분이 아주 좋아요.",
    word: { vi: "vui", pron: "부이", ko: "기쁘다 / 즐겁다" },
    choices: ["기쁘다 / 즐겁다", "피곤하다", "배고프다"],
  },
  {
    vi: "Cho tôi một cà phê đá.",
    vi_pron_ko: "쩌 또이 못 까 페 다.",
    ko: "아이스 커피 한 잔 주세요.",
    word: { vi: "đá", pron: "다", ko: "얼음 / 아이스" },
    choices: ["얼음 / 아이스", "우유", "설탕"],
  },
];

function isGuidedLevel(level = getLevelConfig()) {
  return Boolean(level && level.conversationMode === "guided");
}

function loadSavedAutoListen() {
  try {
    const raw = localStorage.getItem(APP_CONFIG.stt.autoListenStorageKey || "kr_vn_talk_auto_listen_v1");
    if (raw === "1" || raw === "true") return true;
    if (raw === "0" || raw === "false") return false;
  } catch (_e) { /* ignore */ }
  return Boolean(shouldUseWhisperStt() && APP_CONFIG.stt.iosAutoListenDefault !== false);
}

function saveAutoListen(val) {
  try {
    localStorage.setItem(APP_CONFIG.stt.autoListenStorageKey || "kr_vn_talk_auto_listen_v1", val ? "1" : "0");
  } catch (_e) { /* ignore */ }
}

function renderAutoListenUi() {
  const btn = $("btn-auto-listen");
  if (!btn) return;
  const on = Boolean(appState.autoListenEnabled);
  btn.classList.toggle("is-on", on);
  btn.setAttribute("aria-pressed", String(on));
  btn.textContent = on ? "🔄 자동듣기 ON" : "🔄 자동듣기 OFF";
}

function getActiveGuidedItem() {
  if (!appState.guidedDeck.length) return null;
  const idx = ((appState.guidedIndex % appState.guidedDeck.length) + appState.guidedDeck.length) % appState.guidedDeck.length;
  return appState.guidedDeck[idx] || null;
}

function loadGuidedDeckFor(topic, dirId = appState.directionId) {
  const bank = appState.guidedBank && appState.guidedBank[dirId];
  const topicId = (topic && topic.id) || "free";
  const list =
    (bank && Array.isArray(bank[topicId]) && bank[topicId].length && bank[topicId]) ||
    (bank && Array.isArray(bank.free) && bank.free.length && bank.free) ||
    (dirId === "ko_to_vi" ? FALLBACK_GUIDED_KO_TO_VI : FALLBACK_GUIDED_VI_TO_KO);
  appState.guidedDeck = list.slice();
  appState.guidedIndex = 0;
  appState.guidedPhase = "repeat";
}

function normalizeMatchText(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[.,!?'"()\-/\s]+/g, "")
    .trim();
}

function isGuidedQuizAnswerCorrect(spoken, item, dirId) {
  if (!item || !item.word) return true;
  const userNorm = normalizeMatchText(spoken);
  if (!userNorm) return false;
  const rawMeaning = dirId === "ko_to_vi" ? item.word.ko : item.word.vi;
  const rawTarget = dirId === "ko_to_vi" ? item.word.vi : item.word.ko;
  const candidates = String(rawMeaning || "")
    .split(/[/,()·]+/)
    .concat([rawMeaning, rawTarget])
    .map(normalizeMatchText)
    .filter((c) => c.length >= 1);
  return candidates.some((c) => userNorm.includes(c) || c.includes(userNorm));
}

function getNativeLangBcp47(dirId = appState.directionId) {
  return dirId === "ko_to_vi" ? "ko-KR" : "vi-VN";
}

function getSttStartSpec() {
  const dirCfg = getDirectionConfig();
  const nativeBcp = getNativeLangBcp47();
  const targetBcp = dirCfg.targetLang;
  const latest = getLatestTeacherMessage();
  const latestTarget = (latest && latest.target) || "";

  // 기대 언어 힌트: 가이드 단어퀴즈나 자유질문 턴="native", 따라 말하기/연습 턴="target"
  const turnExpect =
    isGuidedLevel() && appState.guidedPhase === "word_quiz"
      ? "native"
      : appState.expectedTurnLang || "target";

  // ★ iOS / Android / Zalo (Cloud Whisper): 언어 고정 금지! 멀티링궐 자동감지("bilingual") + 한·베 균형 힌트!
  //   (학습자가 한국어로 묻든 베트남어로 연습하든 자동 감지하여 오인식·오칭찬 원천 차단)
  const activeRole = appState.webSpeechManualLang || turnExpect;
  const fallbackLang = activeRole === "native" ? nativeBcp : targetBcp;
  if (recognizer && recognizer.engine === "whisper") {
    const hint = latestTarget
      ? `한국어, Tiếng Việt. ${latestTarget}`
      : "한국어, Tiếng Việt.";
    return { lang: "bilingual", expectedHint: hint, turnExpect, fallbackLang };
  }

  // ★ 데스크탑 PC 또는 Android Whisper 장애 폴백 (Web Speech — 1턴 1언어): 턴별 자동 전환 + 수동 1탭 전환 지원
  return {
    lang: fallbackLang,
    expectedHint: "",
    turnExpect: activeRole,
    fallbackLang,
  };
}

function getSttLangForCurrentTurn() {
  return getSttStartSpec().lang;
}

function renderSttLangPill() {
  const btn = $("btn-stt-lang");
  if (!btn) return;
  const isWebSpeech = Boolean(recognizer && recognizer.engine === "webspeech");
  btn.classList.toggle("hidden", !isWebSpeech);
  if (!isWebSpeech) return;
  const spec = getSttStartSpec();
  const isKo = spec.lang.toLowerCase().startsWith("ko");
  btn.textContent = isKo ? "🌐 인식: 한국어 ⇄ VN" : "🌐 인식: Tiếng Việt ⇄ 한";
  btn.title = "Android/PC Web Speech는 1턴에 1언어 인식 — 탭해서 질문(네이티브)/연습(타겟) 언어 전환";
}

function renderGuidedUi() {
  const bar = $("guided-bar");
  const area = $("guided-action-area");
  const stepBadge = $("guided-step-badge");
  const counter = $("guided-counter");
  const hintsEl = $("starter-hints");

  if (!isGuidedLevel()) {
    if (bar) bar.classList.add("hidden");
    if (area) {
      area.classList.add("hidden");
      area.innerHTML = "";
    }
    return;
  }

  const item = getActiveGuidedItem();
  if (!item) return;

  if (hintsEl) hintsEl.classList.add("hidden");
  if (bar) bar.classList.remove("hidden");

  const total = appState.guidedDeck.length || 1;
  const curNum = (appState.guidedIndex % total) + 1;
  const isKoToVi = appState.directionId === "ko_to_vi";

  if (counter) counter.textContent = `${curNum} / ${total}`;

  if (appState.guidedPhase === "repeat") {
    if (stepBadge) {
      stepBadge.textContent = isKoToVi
        ? "① 한 문장 따라 말하기 · Nghe & nhắc lại"
        : "① Nghe & nhắc lại · 한 문장 따라 말하기";
    }
    if (area) {
      const sentenceText = isKoToVi ? item.vi : item.ko;
      const tipTop = isKoToVi
        ? "👉 위 짧은 한 문장을 듣고 천천히 따라 말해 보세요!"
        : "👉 Nghe cô đọc rồi nhắc lại câu ngắn ở trên nhé!";
      const tipSub = isKoToVi
        ? "마이크를 눌러 말하거나, 아래 버튼을 눌러 바로 연습할 수 있어요."
        : "천천히 한 문장만 따라 말하면 바로 다음 단계로 넘어가요.";
      const btnLabel = isKoToVi ? `🗣️ 따라 말했어요: "${sentenceText}"` : `🗣️ Đã nhắc lại: "${sentenceText}"`;

      area.innerHTML = `
        <div class="guided-tip-box is-compact">
          <strong>${escapeHtml(tipTop)}</strong>
        </div>
        <div class="guided-choices">
          <button type="button" class="guided-choice-btn is-repeat" id="btn-guided-repeat-tap">${escapeHtml(btnLabel)}</button>
        </div>
      `;
      const tapBtn = $("btn-guided-repeat-tap");
      if (tapBtn) {
        tapBtn.addEventListener("click", () => {
          if (appState.busy) return;
          primeTtsInGesture();
    if (recognizer && typeof recognizer.warmAudioSession === "function") {
      recognizer.warmAudioSession();
    }
          handleUserUtterance(sentenceText);
        });
      }
      area.classList.remove("hidden");
    }
  } else {
    // Step 2: 대화 속 핵심 표현 자연스럽게 살펴보기 (기계적 객관식 퀴즈 톤 제거!)
    if (stepBadge) {
      stepBadge.textContent = isKoToVi
        ? "② 대화 속 표현 살펴보기 · Hiểu 1 từ tự nhiên"
        : "② Hiểu 1 từ trong câu · 대화 속 표현 살펴보기";
    }
    if (area) {
      const w = item.word || {};
      const wTarget = isKoToVi ? w.vi : w.ko;
      const wPron = isKoToVi ? w.pron : w.roman;
      const choices = Array.isArray(item.choices) && item.choices.length
        ? item.choices.slice()
        : [isKoToVi ? w.ko : w.vi].filter(Boolean);
      // 결정적 순서 섞기(항상 첫 번째가 정답이 되지 않도록 인덱스 기반 회전)
      const rot = (appState.guidedIndex + 1) % choices.length;
      const rotated = choices.slice(rot).concat(choices.slice(0, rot));

      area.innerHTML = `
        <div class="guided-quiz-head">
          <span class="guided-word-pill">💬 ${escapeHtml(wTarget || "")}${wPron ? ` (${escapeHtml(wPron)})` : ""}</span>
          <span class="guided-quiz-hint">${escapeHtml(isKoToVi ? "편하게 말하거나 힌트를 눌러 보세요" : "Nói tự nhiên hoặc chạm gợi ý nhé!")}</span>
        </div>
        <div class="guided-choices" id="guided-quiz-choices"></div>
      `;
      const wrap = $("guided-quiz-choices");
      rotated.forEach((choiceText) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "guided-choice-btn";
        b.textContent = choiceText;
        b.addEventListener("click", () => {
          if (appState.busy) return;
          primeTtsInGesture();
    if (recognizer && typeof recognizer.warmAudioSession === "function") {
      recognizer.warmAudioSession();
    }
          handleUserUtterance(choiceText);
        });
        wrap.appendChild(b);
      });
      area.classList.remove("hidden");
    }
  }
}

function presentCurrentGuidedSentence(autoSpeak = true, leadNote = null) {
  const item = getActiveGuidedItem();
  if (!item) return;
  const isKoToVi = appState.directionId === "ko_to_vi";
  appState.guidedPhase = "repeat";

  const target = isKoToVi ? item.vi : fixKoreanParticles(item.ko);
  const pron = isKoToVi ? (item.vi_pron_ko || viPhraseToHanoiHangul(target)) : (item.roman || romanizeKorean(target));
  const meaning = isKoToVi ? fixKoreanParticles(item.ko) : item.vi;
  const coachText = leadNote
    ? (isKoToVi ? fixKoreanParticles(leadNote) : leadNote)
    : (isKoToVi
        ? "편하게 시작해 볼까요? 일상에서 자주 쓰는 따뜻한 표현이에요. 듣고 천천히 따라 말해 보세요!"
        : "Mình cùng bắt đầu thật thoải mái nhé! Câu này người Hàn dùng rất nhiều hằng ngày, bạn nghe rồi nhắc lại theo cô nhé!");
  const nativeBcp = getNativeLangBcp47();
  const targetBcp = getDirectionConfig().targetLang;

  const msg = {
    role: "teacher",
    coach: coachText,
    coachLang: nativeBcp,
    targetLang: targetBcp,
    target,
    pron,
    translation: meaning,
    nextTurnExpect: "target",
    speechSegments: [
      ...(coachText ? [{ lang: nativeBcp, text: coachText, role: "coach" }] : []),
      { lang: targetBcp, text: target, role: "target" },
    ],
    correction: null,
  };
  appState.messages.push(msg);
  renderLatestTeacherCard(msg);
  renderGuidedUi();
  setTeacherState("idle");

  if (autoSpeak && APP_CONFIG.ui.autoSpeakReply) {
    speakTeacherReply(msg, false, { autoArmAfter: true });
  }
}

let recognizer = null;
let teacher3d = null;
let selfCam = null;

function getDirectionConfig(dirId = appState.directionId) {
  const map = APP_CONFIG.directions.items;
  return map[dirId] || map[APP_CONFIG.directions.defaultId];
}

function getAgeConfig(ageId = appState.activeAgeId) {
  const list = (APP_CONFIG.ageGroups && APP_CONFIG.ageGroups.items) || [];
  return (
    list.find((a) => a.id === ageId) ||
    list.find((a) => a.id === ((APP_CONFIG.ageGroups && APP_CONFIG.ageGroups.defaultId) || "adult")) ||
    list[0]
  );
}

function loadSavedAgeId() {
  const key = (APP_CONFIG.ageGroups && APP_CONFIG.ageGroups.storageKey) || "kr_vn_talk_age_group_v1";
  try {
    const saved = localStorage.getItem(key);
    if (saved && APP_CONFIG.ageGroups && APP_CONFIG.ageGroups.items.some((a) => a.id === saved)) {
      return saved;
    }
  } catch (_e) { /* ignore */ }
  return (APP_CONFIG.ageGroups && APP_CONFIG.ageGroups.defaultId) || "adult";
}

function saveAgeId(ageId) {
  const key = (APP_CONFIG.ageGroups && APP_CONFIG.ageGroups.storageKey) || "kr_vn_talk_age_group_v1";
  try {
    localStorage.setItem(key, ageId);
  } catch (_e) { /* ignore */ }
}

function getUnifiedFreeTopic() {
  const found = (appState.topics || []).find((t) => t && (t.id === "free" || t.featured));
  if (found) return found;
  return {
    id: "free",
    emoji: "💬",
    category_ko: "자유 수다",
    category_vi: "Trò chuyện tự do",
    contextKo: "일상 속 궁금한 말이나 오늘 있었던 일을 편하게 나누는 언어교환 수다",
    opening: {
      ko: "안녕하세요! 오늘 기분이 어때요?",
      roman: "an-nyeong-ha-se-yo! o-neul gi-bu-ni eo-ttae-yo?",
      vi: "Xin chào! Hôm nay bạn thấy thế nào?",
    },
    opening_ko_to_vi: {
      vi: "Xin chào! Hôm nay bạn có khỏe không?",
      vi_pron_ko: "신 짜오! 홈 나이 반 꼬 코에 콩?",
      ko: "안녕하세요! 오늘 잘 지내고 있나요?",
    },
    starterHints: [
      { ko: "오늘 기분이 좋아요!", vi: "Hôm nay tâm trạng mình vui lắm!" },
      { ko: "Cái này tiếng Hàn nói sao ạ?", vi: "이거 한국어로 뭐예요?" },
    ],
    starterHints_ko_to_vi: [
      { vi: "이거 베트남어로 뭐예요?", ko: "궁금한 말 물어보기" },
      { vi: "Hôm nay tôi vui!", ko: "오늘 기분이 좋아요!" },
    ],
  };
}

function getLevelConfig(levelId = appState.activeLevelId) {
  const list = (APP_CONFIG.levels && APP_CONFIG.levels.items) || [];
  return (
    list.find((lv) => lv.id === levelId) ||
    list.find((lv) => lv.id === APP_CONFIG.levels.defaultId) ||
    list[0]
  );
}

function loadSavedDirectionId() {
  try {
    const saved = localStorage.getItem(APP_CONFIG.directions.storageKey);
    if (saved && APP_CONFIG.directions.items[saved]) return saved;
  } catch (_e) { /* ignore */ }
  return APP_CONFIG.directions.defaultId;
}

function saveDirectionId(dirId) {
  try {
    localStorage.setItem(APP_CONFIG.directions.storageKey, dirId);
  } catch (_e) { /* ignore */ }
}

function loadSavedLevelId(dirId = appState.directionId) {
  const dirCfg = getDirectionConfig(dirId);
  try {
    const saved = localStorage.getItem(dirCfg.levelStorageKey);
    if (saved && APP_CONFIG.levels.items.some((lv) => lv.id === saved)) return saved;
    // ★ 구 4단계 레벨(beginner1/beginner2/intermediate) -> 새 2단계('beginner')로 안전 마이그레이션
    if (saved === "beginner1" || saved === "beginner2" || saved === "intermediate") return "beginner";
  } catch (_e) { /* ignore */ }
  return APP_CONFIG.levels.defaultId;
}

function saveLevelId(levelId, dirId = appState.directionId) {
  const dirCfg = getDirectionConfig(dirId);
  try {
    localStorage.setItem(dirCfg.levelStorageKey, levelId);
  } catch (_e) { /* ignore */ }
}

function getSpeedOption(speedId = appState.activeSpeedId) {
  const opts = (APP_CONFIG.tts && APP_CONFIG.tts.speedOptions) || [];
  return (
    opts.find((o) => o.id === speedId) ||
    opts.find((o) => o.id === (APP_CONFIG.tts.defaultSpeedId || "auto")) ||
    { id: "auto", rate: null, label: "자동" }
  );
}

function getEffectiveTtsRate() {
  const opt = getSpeedOption(appState.activeSpeedId);
  if (opt && typeof opt.rate === "number" && Number.isFinite(opt.rate) && opt.rate > 0) {
    return opt.rate;
  }
  const level = getLevelConfig();
  const base = level ? Number(level.ttsRate) : APP_CONFIG.tts.normalRate;
  const age = getAgeConfig();
  const delta = age && typeof age.ttsRateDelta === "number" ? age.ttsRateDelta : 0;
  return Math.max(0.72, Number((base + delta).toFixed(2)));
}

function loadSavedSpeedId(dirId = appState.directionId) {
  const dirCfg = getDirectionConfig(dirId);
  const opts = (APP_CONFIG.tts && APP_CONFIG.tts.speedOptions) || [];
  try {
    const saved = localStorage.getItem(dirCfg.speedStorageKey);
    if (saved && opts.some((o) => o.id === saved)) return saved;
  } catch (_e) { /* ignore */ }
  return APP_CONFIG.tts.defaultSpeedId || "auto";
}

function saveSpeedId(speedId, dirId = appState.directionId) {
  const dirCfg = getDirectionConfig(dirId);
  try {
    localStorage.setItem(dirCfg.speedStorageKey, speedId);
  } catch (_e) { /* ignore */ }
}

function preloadAvatars() {
  Object.values(APP_CONFIG.directions.items).forEach((dir) => {
    Object.values(dir.teacher.avatars).forEach((src) => {
      const img = new Image();
      img.src = src;
    });
  });
}

function formatTimer(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showNotice(viText, koText, tone = "info") {
  const el = $("call-notice");
  if (!el) return;
  clearTimeout(appState.noticeTimerId);
  el.className = `call-notice tone-${tone}`;
  el.innerHTML = `<strong>${escapeHtml(viText)}</strong><span>${escapeHtml(koText)}</span>`;
  el.classList.remove("hidden");
  appState.noticeTimerId = setTimeout(() => {
    el.classList.add("hidden");
  }, APP_CONFIG.ui.noticeDurationMs);
}

function syncTransToggleButton() {
  const btn = $("btn-toggle-vi");
  if (!btn) return;
  const dirCfg = getDirectionConfig();
  btn.textContent = dirCfg.transToggleLabel;
  btn.title = dirCfg.transToggleTitle;
  btn.classList.toggle("is-off", !appState.showTrans);
}

function setTeacherState(nextState) {
  appState.teacherState = nextState;
  const dirCfg = getDirectionConfig();
  const stage = $("video-stage");
  const img = $("teacher-avatar");
  const pill = $("state-pill");
  const pillText = $("state-pill-text");
  const micBtn = $("btn-mic");
  const micLabel = $("mic-label");

  if (stage) stage.dataset.state = nextState;
  const selfPip = $("self-mic-pip");
  if (selfPip) {
    const isListening = nextState === "listening";
    selfPip.dataset.active = isListening ? "1" : "0";
    if (!isListening) selfPip.style.setProperty("--pip-lvl", "0");
  }
  if (img) {
    const src = dirCfg.teacher.avatars[nextState] || dirCfg.teacher.avatars.idle;
    if (img.getAttribute("src") !== src) img.setAttribute("src", src);
  }
  if (teacher3d) {
    teacher3d.setState(nextState);
  }
  if (pill && pillText) {
    pill.dataset.state = nextState;
    const lbl = STATE_LABELS[nextState] || STATE_LABELS.idle;
    pillText.textContent =
      appState.directionId === "ko_to_vi"
        ? `${lbl.ko} · ${lbl.vi}`
        : `${lbl.vi} · ${lbl.ko}`;
  }
  const ios = isIosDevice();
  if (micBtn) {
    const listening = nextState === "listening";
    const readyTapOnIos = ios && nextState === "idle" && !appState.busy;
    micBtn.classList.toggle("is-listening", listening);
    micBtn.classList.remove("is-waiting-tts");
    micBtn.classList.toggle("is-ready-tap", readyTapOnIos);
    micBtn.setAttribute("aria-pressed", String(listening));
    // ★ 마이크 버튼은 speaking 중에도 절대 잠그지 않음 (iOS에서 TTS onend 누락 시 버튼 먹통 방지!)
    micBtn.disabled = nextState === "thinking";
  }
  if (micLabel) {
    const whisperMode = recognizer && recognizer.engine === "whisper";
    if (nextState === "listening") {
      micLabel.textContent = whisperMode
        ? (appState.directionId === "ko_to_vi"
            ? "🎙️ 듣는 중 · 말 끝나면 자동 전송 (탭하면 즉시 전송)"
            : "🎙️ Đang nghe · 말 끝나면 자동 전송 (탭하면 즉시 전송)")
        : (appState.directionId === "ko_to_vi"
            ? "듣는 중 · 베트남어로 말하세요 (탭하면 종료)"
            : "Đang nghe · 말하는 중 (탭하면 종료)");
    } else if (nextState === "thinking") {
      micLabel.textContent = "잠시만요... · Chờ cô một chút...";
    } else if (nextState === "speaking") {
      micLabel.textContent =
        whisperMode && appState.autoListenEnabled && recognizer.hasLiveSession()
          ? (appState.directionId === "ko_to_vi"
              ? "선생님 말 끝나면 자동 듣기 시작 · 탭하면 바로 말하기"
              : "Cô nói xong sẽ tự nghe · 끝나면 자동 듣기")
          : (appState.directionId === "ko_to_vi"
              ? "탭해서 바로 말하기 · Nhấn để nói"
              : "Chạm để trả lời · 탭해서 말하기");
    } else if (ios || whisperMode) {
      if (whisperMode && appState.autoListenEnabled && recognizer.hasLiveSession()) {
        micLabel.textContent =
          appState.directionId === "ko_to_vi"
            ? "자동듣기 준비됨 (한·베 자동감지) · 탭하면 바로 말하기"
            : "Tự động nghe sẵn sàng (Hàn·Việt) · 탭하면 바로 말하기";
      } else if (whisperMode && !appState.autoListenEnabled) {
        micLabel.textContent =
          appState.directionId === "ko_to_vi"
            ? "말할 때 마이크 버튼을 눌러주세요 (한국어·베트남어 자동감지)"
            : "Bấm nút micro khi muốn nói (tự nhận diện Hàn·Việt)";
      } else {
        micLabel.textContent =
          appState.directionId === "ko_to_vi"
            ? "탭해서 말하기 (한국어 질문·베트남어 연습 모두 가능)"
            : "Chạm 1 lần để nói · 한국어·베트남어 자동감지";
      }
    } else {
      micLabel.textContent = dirCfg.micIdleLabel;
    }
  }
}

function updateProxyBadge() {
  const hasProxy = Boolean(getActiveProxyUrl());
  const homeBadge = $("home-mode-badge");
  const callBadge = $("call-mode-badge");
  const label = hasProxy ? "AI 연결" : "Demo";
  if (homeBadge) {
    homeBadge.textContent = label;
    homeBadge.classList.toggle("is-live", hasProxy);
  }
  if (callBadge) {
    callBadge.textContent = hasProxy ? "🔴 Live" : "Demo";
    callBadge.classList.toggle("is-live", hasProxy);
  }
}

function updateReviewBadge() {
  const badge = $("review-count-badge");
  if (!badge) return;
  const count = (appState.memoryProfile && appState.memoryProfile.weakItems)
    ? appState.memoryProfile.weakItems.length
    : 0;
  badge.textContent = String(count);
  badge.classList.toggle("hidden", count === 0);
}

function renderCuriosityUi() {
  const cfg = CURIOSITY_PROMPTS[appState.directionId] || CURIOSITY_PROMPTS.vi_to_ko;
  const pill = $("btn-curiosity-ask");
  const title = $("curiosity-tray-title");
  const wrap = $("curiosity-chips");
  if (pill) pill.textContent = cfg.pillLabel;
  if (title) title.textContent = cfg.trayTitle;
  if (!wrap) return;
  wrap.innerHTML = "";
  cfg.chips.forEach((item) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "curiosity-chip";
    b.textContent = item.label;
    b.addEventListener("click", () => {
      if (appState.busy) return;
      hideCuriosityTray();
      primeTtsInGesture();
      if (recognizer && typeof recognizer.warmAudioSession === "function") {
        recognizer.warmAudioSession();
      }
      handleUserUtterance(item.text);
    });
    wrap.appendChild(b);
  });
  const customBtn = document.createElement("button");
  customBtn.type = "button";
  customBtn.className = "curiosity-chip is-custom";
  customBtn.textContent = cfg.customLabel;
  customBtn.addEventListener("click", () => {
    hideCuriosityTray();
    const bar = $("text-input-bar");
    const inp = $("text-input");
    if (bar) bar.classList.remove("hidden");
    if (inp) {
      inp.value = cfg.customPrefix;
      inp.focus();
      try {
        inp.setSelectionRange(inp.value.length, inp.value.length);
      } catch (_e) { /* ignore */ }
    }
  });
  wrap.appendChild(customBtn);
}

function hideCuriosityTray() {
  const tray = $("curiosity-tray");
  const pill = $("btn-curiosity-ask");
  if (tray) tray.classList.add("hidden");
  if (pill) pill.classList.remove("is-open");
}

function toggleCuriosityTray() {
  const tray = $("curiosity-tray");
  const pill = $("btn-curiosity-ask");
  if (!tray) return;
  const willOpen = tray.classList.contains("hidden");
  if (willOpen) {
    renderCuriosityUi();
    tray.classList.remove("hidden");
    if (pill) pill.classList.add("is-open");
  } else {
    hideCuriosityTray();
  }
}

function recordSessionLearned(reply, memPayload) {
  const addItem = (txt) => {
    const clean = String(txt || "").trim();
    if (!clean || clean.length < 2) return;
    if (!appState.sessionLearned.includes(clean)) {
      appState.sessionLearned.push(clean);
    }
  };
  if (memPayload && Array.isArray(memPayload.learned)) {
    memPayload.learned.forEach(addItem);
  }
  if (reply && reply.target) {
    addItem(reply.target);
  }
}

function showSessionFarewell() {
  const card = $("session-farewell-card");
  const titleEl = $("farewell-title");
  const subEl = $("farewell-sub");
  if (!card || !titleEl || !subEl) return;
  if (appState.sessionUserTurns <= 0) {
    card.classList.add("hidden");
    return;
  }
  const n = appState.sessionLearned.length;
  const isKoToVi = appState.directionId === "ko_to_vi";
  if (n > 0) {
    titleEl.textContent = isKoToVi
      ? `오늘 ${n}개 배웠어요! 또 놀러와요.`
      : `오늘 ${n}개 표현을 만났어요! 또 놀러와요.`;
    subEl.textContent = isKoToVi
      ? `천천히 정말 잘하고 있어요 · Hôm nay bạn đã biết thêm ${n} cách nói mới rồi!`
      : `Hôm nay bạn đã biết thêm ${n} biểu đạt tiếng Hàn mới rồi! Rảnh lại ghé chơi với cô nhé.`;
  } else {
    titleEl.textContent = "오늘도 편하게 수다 떨어줘서 고마워요!";
    subEl.textContent = "Cảm ơn bạn đã trò chuyện cùng cô hôm nay! Lần sau lại ghé chơi nhé.";
  }
  card.classList.remove("hidden");
}

function buildAgeControls() {
  const items = (APP_CONFIG.ageGroups && APP_CONFIG.ageGroups.items) || [];
  const wrap = $("age-chips");
  if (!wrap) return;
  wrap.innerHTML = "";
  items.forEach((age) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "age-chip";
    btn.role = "radio";
    btn.dataset.ageId = age.id;
    btn.innerHTML = `
      <span class="age-emoji" aria-hidden="true">${escapeHtml(age.emoji)}</span>
      <strong>${escapeHtml(age.labelKo)}</strong>
      <small>${escapeHtml(age.labelVi)}</small>
    `;
    btn.addEventListener("click", () => applyAge(age.id));
    wrap.appendChild(btn);
  });
}

function renderAgeUi() {
  const age = getAgeConfig();
  if (!age) return;
  if ($("age-current-pill")) {
    $("age-current-pill").textContent = `${age.emoji} ${age.labelKo}`;
  }
  if ($("age-desc")) {
    $("age-desc").innerHTML =
      appState.directionId === "ko_to_vi"
        ? `${escapeHtml(age.descKo)}<span>${escapeHtml(age.descVi)}</span>`
        : `${escapeHtml(age.descVi)}<span>${escapeHtml(age.descKo)}</span>`;
  }
  const wrap = $("age-chips");
  if (wrap) {
    wrap.querySelectorAll(".age-chip").forEach((el) => {
      const active = el.dataset.ageId === age.id;
      el.classList.toggle("is-active", active);
      el.setAttribute("aria-checked", String(active));
    });
  }
  renderSpeedUi();
}

function applyAge(ageId) {
  const age = getAgeConfig(ageId);
  if (!age) return;
  appState.activeAgeId = age.id;
  saveAgeId(age.id);
  renderAgeUi();
}

function renderDirectionUi() {
  const dirCfg = getDirectionConfig();
  const level = getLevelConfig();

  document.querySelectorAll(".dir-tab").forEach((btn) => {
    const active = btn.dataset.dir === appState.directionId;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });

  if ($("home-brand-title")) $("home-brand-title").textContent = dirCfg.brandTitle;
  if ($("home-brand-sub") && level) {
    $("home-brand-sub").textContent = `${dirCfg.brandSubPrefix} · ${level.labelKo} (${level.labelVi})`;
  }
  if ($("hero-avatar")) {
    $("hero-avatar").setAttribute("src", dirCfg.teacher.avatars.idle);
    $("hero-avatar").setAttribute("alt", dirCfg.teacher.displayName);
  }
  if ($("hero-teacher-name")) $("hero-teacher-name").textContent = dirCfg.teacher.displayName;
  if ($("hero-teacher-desc")) {
    $("hero-teacher-desc").innerHTML =
      `${escapeHtml(dirCfg.heroDescTop)}<br /><span>${escapeHtml(dirCfg.heroDescSub)}</span>`;
  }
  if ($("call-teacher-name")) $("call-teacher-name").textContent = dirCfg.teacher.displayName;
  if ($("call-topbar-name")) $("call-topbar-name").textContent = dirCfg.teacher.displayName;
  if ($("text-input")) $("text-input").setAttribute("placeholder", dirCfg.inputPlaceholder);
  if ($("cta-call-title") && $("cta-call-sub")) {
    if (appState.directionId === "ko_to_vi") {
      $("cta-call-title").textContent = "린 선생님과 바로 수다 시작하기";
      $("cta-call-sub").textContent = "Gọi ngay cho Cô Linh · 퀴즈·압박 없이 자유 수다";
    } else {
      $("cta-call-title").textContent = "지연 선생님과 바로 수다 시작하기";
      $("cta-call-sub").textContent = "Gọi ngay cho Cô Jiyeon · 퀴즈·압박 없이 자유 수다";
    }
  }

  syncTransToggleButton();
  renderAgeUi();
  renderCuriosityUi();
  hideCuriosityTray();
  renderTopicCards();
}

function renderLevelUi() {
  const dirCfg = getDirectionConfig();
  const level = getLevelConfig();
  if (!level) return;

  if ($("home-brand-sub")) {
    $("home-brand-sub").textContent = `${dirCfg.brandSubPrefix} · ${level.labelKo} (${level.labelVi})`;
  }
  if ($("level-current-pill")) {
    const effRate = getEffectiveTtsRate();
    const isCustom = appState.activeSpeedId !== "auto";
    $("level-current-pill").textContent = `${level.labelKo} · ${effRate.toFixed(1)}x${isCustom ? " (지정)" : ""}`;
  }
  if ($("level-desc")) {
    $("level-desc").innerHTML =
      appState.directionId === "ko_to_vi"
        ? `${escapeHtml(level.descKo)}<span>${escapeHtml(level.descVi)}</span>`
        : `${escapeHtml(level.descVi)}<span>${escapeHtml(level.descKo)}</span>`;
  }

  const chipsWrap = $("level-chips");
  if (chipsWrap) {
    chipsWrap.querySelectorAll(".level-chip").forEach((el) => {
      const active = el.dataset.levelId === level.id;
      el.classList.toggle("is-active", active);
      el.setAttribute("aria-checked", String(active));
    });
  }

  const sel = $("call-level-select");
  if (sel && sel.value !== level.id) sel.value = level.id;
}

function buildLevelControls() {
  const items = (APP_CONFIG.levels && APP_CONFIG.levels.items) || [];
  const chipsWrap = $("level-chips");
  if (chipsWrap) {
    chipsWrap.innerHTML = "";
    items.forEach((lv) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "level-chip";
      btn.role = "radio";
      btn.dataset.levelId = lv.id;
      btn.innerHTML = `<strong>${escapeHtml(lv.labelKo)}</strong><small>${escapeHtml(lv.labelVi)}</small>`;
      btn.addEventListener("click", () => applyLevel(lv.id, false));
      chipsWrap.appendChild(btn);
    });
  }

  const sel = $("call-level-select");
  if (sel) {
    sel.innerHTML = "";
    items.forEach((lv) => {
      const opt = document.createElement("option");
      opt.value = lv.id;
      opt.textContent = lv.labelKo;
      sel.appendChild(opt);
    });
  }
}

function buildSpeedControls() {
  const opts = (APP_CONFIG.tts && APP_CONFIG.tts.speedOptions) || [];
  const chipsWrap = $("speed-chips");
  if (chipsWrap) {
    chipsWrap.innerHTML = "";
    opts.forEach((opt) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "speed-chip";
      btn.role = "radio";
      btn.dataset.speedId = opt.id;
      btn.textContent = opt.label;
      btn.addEventListener("click", () => applySpeed(opt.id, false));
      chipsWrap.appendChild(btn);
    });
  }

  const sel = $("call-speed-select");
  if (sel) {
    sel.innerHTML = "";
    opts.forEach((opt) => {
      const el = document.createElement("option");
      el.value = opt.id;
      el.textContent = opt.id === "auto" ? "자동" : opt.label;
      sel.appendChild(el);
    });
  }
}

function renderSpeedUi() {
  const opt = getSpeedOption(appState.activeSpeedId);
  const effRate = getEffectiveTtsRate();

  const chipsWrap = $("speed-chips");
  if (chipsWrap) {
    chipsWrap.querySelectorAll(".speed-chip").forEach((el) => {
      const active = el.dataset.speedId === opt.id;
      el.classList.toggle("is-active", active);
      el.setAttribute("aria-checked", String(active));
    });
  }

  const sel = $("call-speed-select");
  if (sel) {
    const autoOpt = sel.querySelector('option[value="auto"]');
    if (autoOpt) {
      const lv = getLevelConfig();
      const lvRate = lv ? Number(lv.ttsRate).toFixed(1) : Number(APP_CONFIG.tts.normalRate).toFixed(1);
      autoOpt.textContent = `자동(${lvRate}x)`;
    }
    if (sel.value !== opt.id) sel.value = opt.id;
  }

  const pill = $("level-current-pill");
  const level = getLevelConfig();
  if (pill && level) {
    const isCustom = opt.id !== "auto";
    pill.textContent = `${level.labelKo} · ${effRate.toFixed(1)}x${isCustom ? " (지정)" : ""}`;
  }
}

function applySpeed(speedId, fromCallCard = false) {
  const opt = getSpeedOption(speedId);
  appState.activeSpeedId = opt.id;
  saveSpeedId(opt.id, appState.directionId);
  renderSpeedUi();

  const inCall = !$("call-screen").classList.contains("hidden");
  if (inCall && fromCallCard) {
    const effRate = getEffectiveTtsRate().toFixed(1);
    const labelStr = opt.id === "auto" ? `자동(${effRate}x)` : `${effRate}x`;
    showNotice(
      `Đã đổi tốc độ nói: ${labelStr}`,
      `말하기 속도를 ${labelStr}로 설정했어요 (바로 적용됩니다)`,
      "info"
    );
  }
}

function applyLevel(levelId, fromCallHeader = false) {
  const prevGuided = isGuidedLevel();
  const level = getLevelConfig(levelId);
  if (!level) return;

  appState.activeLevelId = level.id;
  appState.showPron = Boolean(level.showRoman);
  appState.transCompact = level.showVN === "compact";
  appState.showTrans = level.showVN === true || level.showVN === "compact";

  saveLevelId(level.id, appState.directionId);
  renderLevelUi();
  renderSpeedUi();
  syncTransToggleButton();

  const inCall = !$("call-screen").classList.contains("hidden");
  if (inCall) {
    const nextGuided = isGuidedLevel(level);
    if (nextGuided && !prevGuided) {
      loadGuidedDeckFor(appState.activeTopic, appState.directionId);
      presentCurrentGuidedSentence(true);
    } else if (!nextGuided && prevGuided) {
      renderGuidedUi();
      const latest = getLatestTeacherMessage();
      if (latest) renderLatestTeacherCard(latest);
    } else {
      renderGuidedUi();
      const latest = getLatestTeacherMessage();
      if (latest) renderLatestTeacherCard(latest);
    }
    if (fromCallHeader) {
      const eff = getEffectiveTtsRate().toFixed(1);
      const modeTag = nextGuided ? "가이드 모드(한 문장+단어)" : "자유대화";
      showNotice(
        `Đã đổi sang ${level.labelVi} (${eff}x)`,
        `${level.labelKo} · ${modeTag}로 변경했어요 (속도 ${eff}x)`,
        "info"
      );
    }
  }
}

function applyDirection(dirId) {
  if (!APP_CONFIG.directions.items[dirId]) return;
  stopSpeech();
  appState.directionId = dirId;
  appState.voiceFallbackNotified = false;
  saveDirectionId(dirId);

  // 방향별 독립 학습 메모리 · 독립 레벨 · 독립 속도 복원
  appState.memoryProfile = loadMemoryProfile(dirId);
  appState.activeSpeedId = loadSavedSpeedId(dirId);
  applyLevel(loadSavedLevelId(dirId), false);
  renderSpeedUi();
  updateReviewBadge();
  renderDirectionUi();
}

function renderTopicCards() {
  const grid = $("topic-grid");
  if (!grid) return;
  const isKoToVi = appState.directionId === "ko_to_vi";
  grid.innerHTML = "";
  appState.topics.forEach((topic) => {
    const isFeatured = Boolean(topic.featured);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = isFeatured ? "topic-card is-featured" : "topic-card";
    btn.dataset.topicId = topic.id;
    const desc = isKoToVi ? (topic.desc_ko || topic.desc_vi) : topic.desc_vi;
    btn.innerHTML = isFeatured
      ? `
        <span class="topic-emoji" aria-hidden="true">${escapeHtml(topic.emoji)}</span>
        <div class="topic-meta">
          <div class="topic-title-row">
            <strong class="topic-ko">${escapeHtml(topic.category_ko)}</strong>
            <span class="free-pill">${isKoToVi ? "무제한 · Tự do" : "Tự do · 무제한"}</span>
          </div>
          <span class="topic-vi">${escapeHtml(topic.category_vi)}</span>
          <small class="topic-desc">${escapeHtml(desc)}</small>
        </div>
        <span class="topic-call-ico" aria-hidden="true">📞</span>
      `
      : `
        <div class="topic-card-top">
          <span class="topic-emoji" aria-hidden="true">${escapeHtml(topic.emoji)}</span>
          <span class="topic-call-ico" aria-hidden="true">📞</span>
        </div>
        <div class="topic-meta">
          <strong class="topic-ko">${escapeHtml(topic.category_ko)}</strong>
          <span class="topic-vi">${escapeHtml(topic.category_vi)}</span>
          <small class="topic-desc">${escapeHtml(desc)}</small>
        </div>
      `;
    btn.addEventListener("click", () => startCall(topic));
    grid.appendChild(btn);
  });
}

function renderViToneStrip(viText) {
  const strip = $("t-tones");
  if (!strip) return;
  if (appState.directionId !== "ko_to_vi" || !viText) {
    strip.classList.add("hidden");
    strip.innerHTML = "";
    return;
  }

  const tokens = analyzeViSentence(viText);
  if (!tokens.length) {
    strip.classList.add("hidden");
    strip.innerHTML = "";
    return;
  }

  strip.innerHTML = "";
  tokens.forEach((tok) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tone-word-chip";
    btn.title = `${tok.word} (${tok.tone.labelVi} · ${tok.tone.labelKo}) — 탭해서 단어 듣기`;
    btn.innerHTML = `
      <span class="tw-vi">${escapeHtml(tok.word)}</span>
      <span class="tw-badge ${tok.tone.cls}">${escapeHtml(tok.tone.labelKo)}</span>
      <span class="tw-pron">${escapeHtml(tok.pron)}</span>
    `;
    btn.addEventListener("click", () => speakTeacherText(tok.word, false));
    strip.appendChild(btn);
  });
  strip.classList.remove("hidden");
}

function renderLatestTeacherCard(msg) {
  const card = $("teacher-speech-card");
  if (!card || !msg) return;
  const isKoToVi = appState.directionId === "ko_to_vi";

  const coachEl = $("t-coach");
  const mainEl = $("t-ko");
  const pronEl = $("t-roman");
  const transEl = $("t-vi");
  const corrBox = $("t-correction");

  const coachText = stripAllEmojis(msg.coach || "");
  if (coachEl) {
    if (coachText) {
      const coachBadge = isKoToVi ? "설명·피드백" : "Giải thích";
      coachEl.innerHTML = `<span class="t-coach-tag">${coachBadge}</span>${escapeHtml(coachText)}`;
      coachEl.classList.remove("hidden");
    } else {
      coachEl.textContent = "";
      coachEl.classList.add("hidden");
    }
  }
  appState.expectedTurnLang = msg.nextTurnExpect || "target";
  appState.webSpeechManualLang = null;
  renderSttLangPill();

  const targetText = stripAllEmojis(msg.target || (isKoToVi ? msg.vi : msg.ko) || "");
  const pronText =
    msg.pron ||
    (isKoToVi ? viPhraseToHanoiHangul(targetText) : romanizeKorean(targetText));
  const transText = stripAllEmojis(msg.translation || (isKoToVi ? msg.ko : msg.vi) || "");

  mainEl.textContent = targetText;
  renderViToneStrip(isKoToVi ? targetText : "");

  pronEl.textContent = isKoToVi ? `[${pronText}]` : pronText;
  pronEl.classList.toggle("hidden", !appState.showPron || !pronText);

  transEl.textContent = transText;
  transEl.classList.toggle("is-compact", appState.transCompact);
  transEl.classList.toggle("hidden", !appState.showTrans || !transText);

  if (msg.correction && (msg.correction.natural || msg.correction.tip || msg.correction.tip_vi || msg.correction.tip_ko)) {
    const orig = msg.correction.original
      ? `<span class="corr-orig">${escapeHtml(stripAllEmojis(msg.correction.original))}</span> → `
      : "";
    const nat = msg.correction.natural
      ? `<strong class="corr-nat">${escapeHtml(stripAllEmojis(msg.correction.natural))}</strong>`
      : "";
    const tipStr = stripAllEmojis(msg.correction.tip || msg.correction.tip_ko || msg.correction.tip_vi || "");
    const tip = tipStr ? `<div class="corr-tip">${escapeHtml(tipStr)}</div>` : "";
    corrBox.innerHTML = `<div class="corr-line">${orig}${nat}</div>${tip}`;
    corrBox.classList.remove("hidden");
  } else {
    corrBox.classList.add("hidden");
    corrBox.innerHTML = "";
  }

  const pane = document.querySelector(".dialogue-pane");
  if (pane) pane.scrollTop = 0;
}

function renderStarterHints(topic) {
  const wrap = $("starter-hints");
  if (!wrap) return;
  wrap.innerHTML = "";
  const isKoToVi = appState.directionId === "ko_to_vi";
  const list = isKoToVi
    ? (topic && topic.starterHints_ko_to_vi) || []
    : (topic && topic.starterHints) || [];

  if (!list.length) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  list.forEach((hint) => {
    const primary = isKoToVi ? hint.vi : hint.ko;
    const sub = isKoToVi ? hint.ko : hint.vi;
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "hint-chip";
    chip.innerHTML = `<span>${escapeHtml(primary)}</span><small>${escapeHtml(sub)}</small>`;
    chip.addEventListener("click", () => {
      if (appState.busy) return;
      primeTtsInGesture();
    if (recognizer && typeof recognizer.warmAudioSession === "function") {
      recognizer.warmAudioSession();
    }
      handleUserUtterance(primary);
    });
    wrap.appendChild(chip);
  });
}

function renderUserEcho(text, isInterim = false) {
  const el = $("user-echo");
  if (!el) return;
  if (!text) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.classList.remove("hidden");
  el.classList.toggle("is-interim", isInterim);
  el.innerHTML = `<span class="echo-tag">${isInterim ? "🎙️" : "Bạn · 나"}</span> ${escapeHtml(text)}`;
}

function renderHistoryModal() {
  const body = $("history-body");
  if (!body) return;
  const dirCfg = getDirectionConfig();
  body.innerHTML = "";
  appState.messages.forEach((m) => {
    const row = document.createElement("div");
    row.className = `hist-row ${m.role === "teacher" ? "is-teacher" : "is-user"}`;
    if (m.role === "teacher") {
      const coachText = m.coach || "";
      const targetText = m.target || m.ko || m.vi || "";
      const pronText = m.pron || "";
      const transText = m.translation || "";
      row.innerHTML = `
        <div class="hist-who">${escapeHtml(dirCfg.teacher.displayName)}</div>
        ${coachText ? `<div class="hist-vi" style="margin-bottom:4px;opacity:0.92;">${escapeHtml(stripAllEmojis(coachText))}</div>` : ""}
        <div class="hist-ko">${escapeHtml(targetText)}</div>
        <div class="hist-rom">${escapeHtml(pronText)}</div>
        <div class="hist-vi">${escapeHtml(transText)}</div>
        <div class="hist-audio">
          <button type="button" class="mini-audio-btn" data-slow="0">🔊 듣기</button>
          <button type="button" class="mini-audio-btn subtle" data-slow="1">🐢 천천히</button>
        </div>
      `;
      row.querySelector('[data-slow="0"]').addEventListener("click", () => speakTeacherReply(m, false));
      row.querySelector('[data-slow="1"]').addEventListener("click", () => speakTeacherText(targetText, true));
    } else {
      row.innerHTML = `
        <div class="hist-who">Bạn · 나</div>
        <div class="hist-ko">${escapeHtml(m.text)}</div>
      `;
    }
    body.appendChild(row);
  });
}

function renderReviewModal() {
  const body = $("review-body");
  const clearBtn = $("btn-clear-memory");
  if (!body) return;

  const dirCfg = getDirectionConfig();
  const profile = loadMemoryProfile(appState.directionId);
  appState.memoryProfile = profile;
  updateReviewBadge();

  const weak = (profile.weakItems || []).slice(0, APP_CONFIG.memory.reviewListLimit);
  const patterns = profile.errorPatterns || [];
  const learned = profile.learnedWords || [];
  const hasAny = weak.length > 0 || patterns.length > 0 || learned.length > 0;

  if (clearBtn) clearBtn.disabled = !hasAny;

  if (!hasAny) {
    body.innerHTML = `
      <div class="review-empty">
        [${escapeHtml(dirCfg.labelShort)}] 아직 쌓인 약점 표현이 없어요.<br />선생님과 대화하면 자동으로 복습 목록에 쌓입니다.
        <span>Chưa có điểm yếu nào được lưu cho chiều học này.</span>
      </div>
    `;
    return;
  }

  body.innerHTML = "";

  if (weak.length) {
    const sec = document.createElement("div");
    sec.innerHTML = `<div class="review-group-title">[${escapeHtml(dirCfg.labelShort)}] 약점 단어·표현 (${weak.length})</div>`;
    const list = document.createElement("div");
    list.className = "review-list";
    weak.forEach((w) => {
      const row = document.createElement("div");
      row.className = "review-item";
      const mainText = w.ko || w.item || "";
      row.innerHTML = `
        <div class="review-item-text">
          <div class="review-ko-row">
            <span class="review-ko">${escapeHtml(mainText)}</span>
            <span class="review-freq">${Number(w.count || 1)}회</span>
          </div>
          ${w.vi ? `<div class="review-vi">${escapeHtml(w.vi)}</div>` : ""}
        </div>
        <div class="review-audio">
          <button type="button" class="mini-audio-btn" data-slow="0" aria-label="듣기">🔊</button>
          <button type="button" class="mini-audio-btn subtle" data-slow="1" aria-label="천천히 듣기">🐢</button>
        </div>
      `;
      row.querySelector('[data-slow="0"]').addEventListener("click", () => speakTeacherText(mainText, false));
      row.querySelector('[data-slow="1"]').addEventListener("click", () => speakTeacherText(mainText, true));
      list.appendChild(row);
    });
    sec.appendChild(list);
    body.appendChild(sec);
  }

  if (patterns.length) {
    const sec = document.createElement("div");
    sec.innerHTML = `<div class="review-group-title">Lỗi thường gặp · 반복 오류 패턴</div>`;
    const wrap = document.createElement("div");
    wrap.className = "review-tags";
    patterns.forEach((p) => {
      const tag = document.createElement("span");
      tag.className = "review-tag is-pattern";
      tag.textContent = `${p.pattern} (${p.count || 1}회)`;
      wrap.appendChild(tag);
    });
    sec.appendChild(wrap);
    body.appendChild(sec);
  }

  if (learned.length) {
    const sec = document.createElement("div");
    sec.innerHTML = `<div class="review-group-title">Từ mới đã dùng · 새로 익힌 단어</div>`;
    const wrap = document.createElement("div");
    wrap.className = "review-tags";
    learned.slice(0, 12).forEach((w) => {
      const tag = document.createElement("span");
      tag.className = "review-tag";
      tag.textContent = w.vi ? `${w.word} (${w.vi})` : w.word;
      wrap.appendChild(tag);
    });
    sec.appendChild(wrap);
    body.appendChild(sec);
  }
}

function scheduleAutoListenIfReady() {
  if (appState.pendingMicStartTimer) {
    clearTimeout(appState.pendingMicStartTimer);
    appState.pendingMicStartTimer = null;
  }
  const inCall = $("call-screen") && !$("call-screen").classList.contains("hidden");
  if (!inCall || appState.busy || !appState.autoListenEnabled || !recognizer) return;
  if (recognizer.engine !== "whisper") return;
  if (!recognizer.hasLiveSession || !recognizer.hasLiveSession()) {
    if (isIosSafari()) {
      switchToIosPushToTalk("StreamEnded", "afterTTS:noLiveStream");
    }
    return;
  }
  if (recognizer.isActive && recognizer.isActive()) return;

  const delay = APP_CONFIG.stt.autoListenDelayMs || 450;
  appState.pendingMicStartTimer = setTimeout(() => {
    appState.pendingMicStartTimer = null;
    const stillInCall = $("call-screen") && !$("call-screen").classList.contains("hidden");
    if (!stillInCall || appState.busy || !appState.autoListenEnabled) return;
    if (appState.teacherState !== "idle") return;
    if (!recognizer || !recognizer.hasLiveSession || !recognizer.hasLiveSession()) {
      if (isIosSafari()) {
        switchToIosPushToTalk("StreamEnded", "afterTTS:noLiveStream");
      }
      return;
    }
    if (recognizer.isActive && recognizer.isActive()) return;
    const spec = getSttStartSpec();
    recognizer.start(spec.lang, { fromAutoListen: true, expectedHint: spec.expectedHint });
  }, delay);
}

async function speakTeacherReply(msg, slow = false, { autoArmAfter = false } = {}) {
  if (!msg) return;
  const dirCfg = getDirectionConfig();
  const targetText = msg.target || (appState.directionId === "ko_to_vi" ? msg.vi : msg.ko) || "";
  const coachText = String(msg.coach || "").trim();

  // 🐢 천천히 버튼이거나 coach가 없을 때는 타겟 문장만 깔끔하게 재생
  if (slow || !coachText) {
    appState.lastSpokenSegments = targetText ? [{ lang: dirCfg.targetLang, role: "target", text: targetText }] : [];
    await speakTeacherText(targetText, slow, { autoArmAfter });
    return;
  }

  if (appState.pendingMicStartTimer) {
    clearTimeout(appState.pendingMicStartTimer);
    appState.pendingMicStartTimer = null;
  }
  if (!isTtsSupported()) {
    showNotice(
      "Trình duyệt không hỗ trợ đọc giọng nói.",
      "이 브라우저는 음성 출력(TTS)을 지원하지 않습니다.",
      "warn"
    );
    return;
  }
  if (recognizer && recognizer.isActive && recognizer.isActive()) {
    recognizer.abort();
  }
  if (recognizer && typeof recognizer.pauseSession === "function") {
    recognizer.pauseSession();
  }

  const segments =
    Array.isArray(msg.speechSegments) && msg.speechSegments.length
      ? msg.speechSegments
      : [
          { lang: getNativeLangBcp47(), text: coachText, role: "coach" },
          { lang: dirCfg.targetLang, text: targetText, role: "target" },
        ].filter((s) => s.text);

  const result = await speakMixedSegments(segments, {
    slow: false,
    baseRate: getEffectiveTtsRate(),
    explicitRate: appState.activeSpeedId !== "auto",
    onStart: () => setTeacherState("speaking"),
    onBoundary: () => {
      if (teacher3d && typeof teacher3d.pulseSpeechBoundary === "function") {
        teacher3d.pulseSpeechBoundary();
      }
    },
    onEnd: (completedOk) => {
      appState.lastTtsEndAt = Date.now();
      if (appState.teacherState === "speaking") setTeacherState("idle");
      if (autoArmAfter && completedOk !== false) {
        scheduleAutoListenIfReady();
      }
    },
  });
  appState.lastSpokenSegments = result.spokenSegments || segments;
  if (result.fallbackVoice && !appState.voiceFallbackNotified) {
    appState.voiceFallbackNotified = true;
    showNotice(
      `Không tìm thấy đủ giọng chuẩn (${dirCfg.targetLang}), đang dùng giọng mặc định.`,
      `일부 언어 보이스가 없어 기기 기본 음성으로 재생합니다.`,
      "info"
    );
  }
}

async function speakTeacherText(text, slow = false, { autoArmAfter = false } = {}) {
  if (!text) return;
  if (appState.pendingMicStartTimer) {
    clearTimeout(appState.pendingMicStartTimer);
    appState.pendingMicStartTimer = null;
  }
  if (!isTtsSupported()) {
    showNotice(
      "Trình duyệt không hỗ trợ đọc giọng nói.",
      "이 브라우저는 음성 출력(TTS)을 지원하지 않습니다.",
      "warn"
    );
    return;
  }
  if (recognizer && recognizer.isActive && recognizer.isActive()) {
    recognizer.abort();
  }
  if (recognizer && typeof recognizer.pauseSession === "function") {
    recognizer.pauseSession();
  }
  const dirCfg = getDirectionConfig();
  const result = await speakText(text, {
    lang: dirCfg.targetLang,
    slow,
    baseRate: getEffectiveTtsRate(),
    explicitRate: appState.activeSpeedId !== "auto",
    onStart: () => setTeacherState("speaking"),
    onBoundary: () => {
      if (teacher3d && typeof teacher3d.pulseSpeechBoundary === "function") {
        teacher3d.pulseSpeechBoundary();
      }
    },
    onEnd: (completedOk) => {
      appState.lastTtsEndAt = Date.now();
      if (appState.teacherState === "speaking") setTeacherState("idle");
      if (autoArmAfter && completedOk !== false) {
        scheduleAutoListenIfReady();
      }
    },
  });
  if (result.fallbackVoice && !appState.voiceFallbackNotified) {
    appState.voiceFallbackNotified = true;
    showNotice(
      `Không tìm thấy giọng ${dirCfg.targetLang} chuẩn, đang dùng giọng mặc định.`,
      `${dirCfg.targetLang} 전용 보이스가 없어 기기 기본 음성으로 재생합니다.`,
      "info"
    );
  }
}

function getLatestTeacherMessage() {
  for (let i = appState.messages.length - 1; i >= 0; i -= 1) {
    if (appState.messages[i].role === "teacher") return appState.messages[i];
  }
  return null;
}

function startCallTimer() {
  stopCallTimer();
  appState.callSeconds = 0;
  const el = $("call-timer");
  if (el) el.textContent = "00:00";
  appState.callTimerId = setInterval(() => {
    appState.callSeconds += 1;
    if (el) el.textContent = formatTimer(appState.callSeconds);
  }, 1000);
}

function stopCallTimer() {
  if (appState.callTimerId) {
    clearInterval(appState.callTimerId);
    appState.callTimerId = null;
  }
}

function renderAvatarModeToggle() {
  document.querySelectorAll(".avatar-mode-btn").forEach((btn) => {
    const active = btn.dataset.avatarMode === appState.avatarMode;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });
}

async function setAvatarMode(nextMode) {
  const mode = nextMode === "3d" ? "3d" : "illust";
  appState.avatarMode = mode;
  renderAvatarModeToggle();

  const wrap = $("teacher-3d-wrap");
  const loading = $("teacher-3d-loading");
  const img = $("teacher-avatar");

  if (mode === "illust") {
    if (teacher3d) teacher3d.stop();
    if (loading) loading.classList.add("hidden");
    if (wrap) {
      wrap.classList.add("hidden");
      wrap.setAttribute("aria-hidden", "true");
    }
    if (img) img.classList.remove("hidden");
    return;
  }

  // 3D 모드 선택 시에만 Three.js + CC0 GLB 지연 로드 (성능 절약)
  if (loading) loading.classList.remove("hidden");
  try {
    if (!teacher3d) {
      const mod = await import("./teacher_3d.js?v=20.0.0");
      teacher3d = mod.createTeacher3DController(wrap);
    }
    teacher3d.setDirection(appState.directionId);
    teacher3d.setState(appState.teacherState);
    if (wrap) {
      wrap.classList.remove("hidden");
      wrap.setAttribute("aria-hidden", "false");
    }
    await teacher3d.start();
    // 로딩 도중 사용자가 다시 일러스트로 되돌린 경우 즉시 중단
    if (appState.avatarMode !== "3d") {
      teacher3d.stop();
      if (wrap) wrap.classList.add("hidden");
      return;
    }
    if (img) img.classList.add("hidden");
  } catch (_err) {
    appState.avatarMode = "illust";
    renderAvatarModeToggle();
    if (wrap) wrap.classList.add("hidden");
    if (img) img.classList.remove("hidden");
    showNotice(
      "Không tải được chế độ 3D, giữ nguyên hình minh họa.",
      "3D 선생님을 불러오지 못해 일러스트 모드로 유지합니다.",
      "warn"
    );
  } finally {
    if (loading) loading.classList.add("hidden");
  }
}

function isSelfCamRenderable() {
  if (!selfCam || !selfCam.isActive()) return false;
  if (typeof selfCam.hasLiveFrames === "function") {
    return Boolean(selfCam.hasLiveFrames());
  }
  return true;
}

function syncVideoViewLayout() {
  const stage = $("video-stage");
  if (!stage) return;
  const camLive = isSelfCamRenderable();
  // ★ 카메라가 실제 영상 프레임과 함께 ON일 때만 preferredMainView("self"=내 얼굴 메인) 허용!
  //   카메라 OFF / 권한 거부 / 미지원 / 검은 프레임(videoWidth===0)이면 100% 선생님 메인("teacher") 폴백 (검은 공허 절대 금지!).
  const effectiveMain = camLive ? appState.preferredMainView : "teacher";
  appState.mainView = effectiveMain;
  stage.dataset.mainView = effectiveMain;
}

function swapMainAndPip() {
  if (!isSelfCamRenderable()) return false;
  appState.preferredMainView = appState.mainView === "self" ? "teacher" : "self";
  syncVideoViewLayout();
  return true;
}

function startCall(topic) {
  primeTtsInGesture();
  if (recognizer && typeof recognizer.warmAudioSession === "function") {
    recognizer.warmAudioSession();
  }
  appState.activeTopic = topic;
  appState.messages = [];
  appState.sessionLearned = [];
  appState.sessionUserTurns = 0;
  appState.busy = false;
  if ($("session-farewell-card")) $("session-farewell-card").classList.add("hidden");
  hideCuriosityTray();
  appState.preferredMainView = (APP_CONFIG.cameraPip && APP_CONFIG.cameraPip.defaultMainView) || "self";
  syncVideoViewLayout();
  appState.memoryProfile = recordTopicVisit(topic, appState.activeLevelId, appState.directionId);
  updateReviewBadge();

  $("home-screen").classList.add("hidden");
  $("call-screen").classList.remove("hidden");
  // ★ Zalo / Android WebView 등 인앱 배너는 통화 중 화면을 가리지 않도록 자동 숨김 (Whisper로 정상 통화!)
  if ($("inapp-banner") && /zalo|; wv\)/i.test(navigator.userAgent || "")) {
    $("inapp-banner").classList.add("hidden");
  }
  const curAge = getAgeConfig();
  $("call-topic-pill").textContent = `${curAge ? curAge.emoji : "💬"} ${curAge ? curAge.labelKo : ""} · 자유 수다`;
  renderDirectionUi();
  updateProxyBadge();
  renderAutoListenUi();
  renderMicEnvDiag();
  startCallTimer();
  renderUserEcho("");

  const buildHealingOpeningMsg = () => {
    const isKoToVi = appState.directionId === "ko_to_vi";
    const age = getAgeConfig();
    const isYoung = age && (age.id === "toddler" || age.id === "child");
    const nativeBcp = getNativeLangBcp47();
    const targetBcp = getDirectionConfig().targetLang;
    const opening = buildOpeningWithMemory(topic, appState.memoryProfile, appState.directionId);
    let coachText;
    let targetText = opening.target;
    let pronText = opening.pron;
    let transText = opening.translation;

    if (isYoung) {
      if (isKoToVi) {
        coachText = "우와, 반가워요! 우리 놀이처럼 신나게 수다 떨어 볼까요? 궁금한 말이 있으면 언제든 이거 뭐예요 하고 물어봐요!";
        targetText = "Xin chào!";
        pronText = viPhraseToHanoiHangul(targetText);
        transText = "안녕!";
      } else {
        coachText = "Ôi chào bạn nhỏ đáng yêu! Mình cùng chơi và nói chuyện thật vui nhé, tò mò từ nào cứ hỏi cô nha!";
        targetText = "안녕!";
        pronText = romanizeKorean(targetText);
        transText = "Xin chào!";
      }
    } else {
      coachText = isKoToVi
        ? "어서 와요! 편하게 수다 떨다가 궁금한 말이 있으면 언제든 이거 베트남어로 뭐예요 하고 물어보세요. 저도 한국어 궁금한 거 가끔 물어볼게요!"
        : "Chào mừng bạn đến chơi! Mình cứ trò chuyện thật thoải mái nhé, tò mò từ nào cứ hỏi cô, và thỉnh thoảng cô cũng hỏi tiếng Việt nha!";
    }
    return {
      role: "teacher",
      coach: coachText,
      coachLang: nativeBcp,
      targetLang: targetBcp,
      target: targetText,
      pron: pronText,
      translation: transText,
      nextTurnExpect: "native",
      speechSegments: [
        { lang: nativeBcp, text: coachText, role: "coach" },
        ...(targetText ? [{ lang: targetBcp, text: targetText, role: "target" }] : []),
      ],
      correction: null,
    };
  };

  const launchOpeningSpeech = () => {
    const stillInCall = $("call-screen") && !$("call-screen").classList.contains("hidden");
    if (!stillInCall) return;

    renderGuidedUi();
    renderCuriosityUi();
    const openingMsg = buildHealingOpeningMsg();
    appState.messages.push(openingMsg);
    renderLatestTeacherCard(openingMsg);
    renderStarterHints(topic);
    setTeacherState("idle");

    if (APP_CONFIG.ui.autoSpeakReply) {
      speakTeacherReply(openingMsg, false, { autoArmAfter: true });
    }
  };

  renderAvatarModeToggle();
  if (appState.avatarMode === "3d") {
    setAvatarMode("3d");
  } else if (teacher3d) {
    teacher3d.stop();
  }

  const iosSafariWhisper = Boolean(isIosSafari() && recognizer && recognizer.engine === "whisper");
  const wantAutoCam = Boolean(selfCam && (!APP_CONFIG.cameraPip || APP_CONFIG.cameraPip.autoRequestOnCallStart !== false));

  if (iosSafariWhisper) {
    // ★ iOS Safari 전용 안정 경로:
    //   1) 통화 진입 사용자 탭 안에서 getUserMedia({audio:true}) 1회 획득 후 세션 내내 유지!
    //   2) 권한 팝업 중 TTS가 충돌·무음화되지 않도록 권한 응답 후 첫 인사 TTS 재생!
    //   3) iOS Safari에서 2번째 getUserMedia({video})가 오디오 트랙을 끊지 않게 자동 카메라는 생략
    //      (사용자가 원하면 하단 📷 카메라 버튼 탭으로 언제든 로컬 카메라 ON 가능!)
    if (typeof recognizer.primeSession === "function" && (!recognizer.hasLiveSession || !recognizer.hasLiveSession())) {
      // 먼저 화면 카드는 즉시 그려주고(빈 화면 방지), TTS 재생만 권한 확인 직후 실행
      renderGuidedUi();
      renderCuriosityUi();
      const openingMsg = buildHealingOpeningMsg();
      appState.messages.push(openingMsg);
      renderLatestTeacherCard(openingMsg);
      renderStarterHints(topic);
      setTeacherState("idle");

      recognizer
        .primeSession()
        .then((res) => {
          const stillInCall = $("call-screen") && !$("call-screen").classList.contains("hidden");
          if (!stillInCall) return;
          renderMicEnvDiag();
          if (res && !res.ok) {
            switchToIosPushToTalk(res.rawName || res.reason || "NotAllowedError", "startCall:prime");
          }
          const latest = getLatestTeacherMessage();
          if (latest && APP_CONFIG.ui.autoSpeakReply) {
            speakTeacherReply(latest, false, { autoArmAfter: Boolean(res && res.ok) });
          }
        })
        .catch(() => {
          const latest = getLatestTeacherMessage();
          if (latest && APP_CONFIG.ui.autoSpeakReply) {
            speakTeacherReply(latest, false, { autoArmAfter: false });
          }
        });
      return;
    }
    launchOpeningSpeech();
    return;
  }

  // ★ Android / PC / Zalo 등 기존 경로 100% 그대로 유지!
  if (
    recognizer &&
    recognizer.engine === "whisper" &&
    appState.autoListenEnabled &&
    typeof recognizer.primeSession === "function" &&
    (!recognizer.hasLiveSession || !recognizer.hasLiveSession())
  ) {
    recognizer
      .primeSession()
      .catch(() => {})
      .finally(() => {
        renderMicEnvDiag();
        const stillInCall = $("call-screen") && !$("call-screen").classList.contains("hidden");
        if (stillInCall && wantAutoCam) {
          selfCam.start().catch(() => {});
        }
      });
  } else if (wantAutoCam) {
    selfCam.start().catch(() => {});
  }

  launchOpeningSpeech();
}

function endCall() {
  if (appState.pendingMicStartTimer) {
    clearTimeout(appState.pendingMicStartTimer);
    appState.pendingMicStartTimer = null;
  }
  stopSpeech();
  if (recognizer) {
    if (typeof recognizer.releaseSession === "function") recognizer.releaseSession();
    else recognizer.abort();
  }
  if (teacher3d) teacher3d.stop();
  if (selfCam) selfCam.stop();
  syncVideoViewLayout();
  stopCallTimer();
  appState.busy = false;
  appState.consecutiveSttFails = 0;
  setTeacherState("idle");
  $("call-screen").classList.add("hidden");
  $("home-screen").classList.remove("hidden");
  $("text-input-bar").classList.add("hidden");
  hideCuriosityTray();
  if ($("mic-diag-bar")) $("mic-diag-bar").classList.add("hidden");
  if ($("guided-bar")) $("guided-bar").classList.add("hidden");
  if ($("guided-action-area")) {
    $("guided-action-area").classList.add("hidden");
    $("guided-action-area").innerHTML = "";
  }
  showSessionFarewell();
}

async function handleUserUtterance(spokenText) {
  const clean = String(spokenText || "").trim();
  if (!clean || appState.busy) return;

  if (appState.pendingMicStartTimer) {
    clearTimeout(appState.pendingMicStartTimer);
    appState.pendingMicStartTimer = null;
  }
  stopSpeech();
  hideCuriosityTray();
  appState.busy = true;
  appState.sessionUserTurns += 1;
  renderUserEcho(clean, false);

  const hintsEl = $("starter-hints");
  if (hintsEl) hintsEl.classList.add("hidden");

  const historySnapshot = appState.messages.slice();
  appState.messages.push({ role: "user", text: clean });
  setTeacherState("thinking");

  // ★ 입문/초급1 가이드 모드 분기 (초급2/중급은 guidedContext = null -> 기존 자유대화 100% 유지)
  const inGuided = isGuidedLevel();
  const isKoToVi = appState.directionId === "ko_to_vi";
  let guidedContext = null;
  let guidedNextItem = null;
  let guidedQuizItem = null;
  let guidedQuizCorrect = true;
  const latestTeacher = getLatestTeacherMessage();
  let expectedSentenceForTurn = (latestTeacher && latestTeacher.target) || "";

  if (inGuided) {
    const curItem = getActiveGuidedItem();
    if (curItem) {
      const w = curItem.word || {};
      const wTarget = isKoToVi ? w.vi : w.ko;
      const wPron = isKoToVi ? w.pron : w.roman;
      const wMeaning = isKoToVi ? w.ko : w.vi;
      const curSent = isKoToVi ? curItem.vi : curItem.ko;
      const curMeaning = isKoToVi ? curItem.ko : curItem.vi;
      expectedSentenceForTurn = curSent;

      if (appState.guidedPhase === "repeat") {
        // ★ 오칭찬 방지 핵심: 학습자가 네이티브 언어로 질문/대화했거나,
        //   인식이 어긋난 경우 절대 'after_repeat(따라하기 성공)'로 넘기지 않음!
        const assessment = assessLearnerUtterance(clean, {
          directionId: appState.directionId,
          expectedSentence: curSent,
          expectedTurnLang: "target",
        });

        if (assessment.alignment === "native_input") {
          guidedContext = {
            phase: "native_interlude",
            sentence: curSent,
            meaning: curMeaning,
            wordTarget: wTarget,
            wordPron: wPron,
            wordMeaning: wMeaning,
            heardText: clean,
          };
        } else if (assessment.alignment === "unclear_or_garbled" || assessment.alignment === "target_mismatch") {
          guidedContext = {
            phase: "retry_repeat",
            sentence: curSent,
            meaning: curMeaning,
            wordTarget: wTarget,
            wordPron: wPron,
            wordMeaning: wMeaning,
            heardText: clean,
          };
        } else {
          guidedContext = {
            phase: "after_repeat",
            sentence: curSent,
            meaning: curMeaning,
            wordTarget: wTarget,
            wordPron: wPron,
            wordMeaning: wMeaning,
          };
        }
      } else {
        guidedQuizItem = curItem;
        guidedQuizCorrect = isGuidedQuizAnswerCorrect(clean, curItem, appState.directionId);
        const nextIdx = (appState.guidedIndex + 1) % Math.max(1, appState.guidedDeck.length);
        guidedNextItem = appState.guidedDeck[nextIdx] || curItem;
        const nextSent = isKoToVi ? guidedNextItem.vi : guidedNextItem.ko;
        const nextMeaning = isKoToVi ? guidedNextItem.ko : guidedNextItem.vi;
        guidedContext = {
          phase: "after_word_quiz",
          isCorrect: guidedQuizCorrect,
          wordTarget: wTarget,
          wordPron: wPron,
          wordMeaning: wMeaning,
          nextSentence: nextSent,
          nextMeaning,
        };
      }
    }
  }

  const res = await requestTeacherReply({
    directionId: appState.directionId,
    topic: appState.activeTopic,
    level: getLevelConfig(),
    ageGroup: getAgeConfig(),
    turnCount: appState.sessionUserTurns,
    memoryProfile: appState.memoryProfile,
    history: historySnapshot,
    userMessage: clean,
    guidedContext,
    expectedSentence: expectedSentenceForTurn,
    expectedTurnLang: appState.expectedTurnLang,
    onSlow: () => {
      showNotice(
        "Cô đang suy nghĩ một chút, bạn chờ xíu nhé...",
        "잠시만요, 선생님이 대답을 준비하고 있어요...",
        "info"
      );
    },
  });

  appState.busy = false;

  if (!res.ok || !res.reply) {
    // 가이드 모드에서는 네트워크가 잠시 느려도 흐름이 끊기지 않도록 바로 부드러운 로컬 가이드 진행!
    if (inGuided && guidedContext) {
      const wordWithTopic = attachKoParticle(`'${guidedContext.wordTarget || ""}'`, "은/는");
      const nativeBcp = getNativeLangBcp47();
      const targetBcp = getDirectionConfig().targetLang;
      if (guidedContext.phase === "native_interlude" || guidedContext.phase === "retry_repeat") {
        appState.guidedPhase = "repeat";
        const isRetry = guidedContext.phase === "retry_repeat";
        const qCoach = isKoToVi
          ? (isRetry
              ? "방금 말씀이 조금 잘 안 들렸어요! 괜찮아요, 천천히 이 문장을 한 번 더 따라 말해 볼까요?"
              : "네, 말씀 잘 들었어요! 편하게 한국어로 물어보셔도 돼요. 이 표현부터 같이 따라 말해 볼까요?")
          : (isRetry
              ? "Cô nghe chưa rõ lắm! Không sao đâu, bạn thử đọc chậm lại câu này một lần nữa nhé!"
              : "Cô hiểu rồi! Bạn cứ thoải mái nói tiếng Việt khi cần nhé. Mình cùng nhắc lại câu tiếng Hàn này nha!");
        const qTarget = guidedContext.sentence;
        const localMsg = {
          role: "teacher",
          coach: qCoach,
          coachLang: nativeBcp,
          targetLang: targetBcp,
          target: qTarget,
          pron: isKoToVi ? viPhraseToHanoiHangul(qTarget) : romanizeKorean(qTarget),
          translation: guidedContext.meaning,
          nextTurnExpect: "target",
          speechSegments: [
            { lang: nativeBcp, text: qCoach, role: "coach" },
            { lang: targetBcp, text: qTarget, role: "target" },
          ],
          correction: null,
        };
        appState.messages.push(localMsg);
        renderLatestTeacherCard(localMsg);
        renderGuidedUi();
        setTeacherState("idle");
        if (APP_CONFIG.ui.autoSpeakReply) {
          speakTeacherReply(localMsg, false, { autoArmAfter: true });
        }
        return;
      }
      if (guidedContext.phase === "after_repeat") {
        appState.guidedPhase = "word_quiz";
        const qCoach = isKoToVi
          ? `정말 자연스럽게 잘 따라 하셨어요! 👏 방금 문장에 나온 ${wordWithTopic}(${guidedContext.wordPron}) 어떤 뜻일 것 같으세요? 편하게 짐작해 보셔도 돼요.`
          : `Nghe bạn nói tự nhiên quá! 👏 Trong câu vừa rồi có từ '${guidedContext.wordTarget} (${guidedContext.wordPron})' dùng rất nhiều hằng ngày, bạn thử đoán xem nghĩa là gì nhé?`;
        const qTarget = isKoToVi
          ? `Hay quá! "${guidedContext.wordTarget}" nghe rất tự nhiên nhé.`
          : fixKoreanParticles(`정말 잘했어요! 여기서 ${wordWithTopic} 어떤 뜻일까요?`);
        const qTrans = isKoToVi
          ? `정말 좋아요! 방금 나온 ${wordWithTopic} 어떤 뜻일까요?`
          : `Bạn nói tốt lắm! Từ '${guidedContext.wordTarget}' có nghĩa là gì nhỉ?`;
        const localMsg = {
          role: "teacher",
          coach: qCoach,
          coachLang: nativeBcp,
          targetLang: targetBcp,
          target: qTarget,
          pron: isKoToVi ? viPhraseToHanoiHangul(qTarget) : romanizeKorean(qTarget),
          translation: qTrans,
          nextTurnExpect: "native",
          speechSegments: [
            { lang: nativeBcp, text: qCoach, role: "coach" },
            { lang: targetBcp, text: qTarget, role: "target" },
          ],
          correction: null,
        };
        appState.messages.push(localMsg);
        renderLatestTeacherCard(localMsg);
        renderGuidedUi();
        setTeacherState("idle");
        if (APP_CONFIG.ui.autoSpeakReply) {
          speakTeacherReply(localMsg, false, { autoArmAfter: true });
        }
        return;
      }
      if (guidedContext.phase === "after_word_quiz") {
        appState.guidedIndex = (appState.guidedIndex + 1) % Math.max(1, appState.guidedDeck.length);
        const lead = guidedQuizCorrect
          ? (isKoToVi
              ? `맞아요, 정확하게 느끼셨어요! 👏 ${wordWithTopic} '${guidedContext.wordMeaning}'라는 뜻이에요. 이 흐름 그대로 다음 표현도 같이 말해 볼까요?`
              : `Đúng rồi, bạn nắm bắt nhanh quá! 👏 '${guidedContext.wordTarget}' nghĩa là "${guidedContext.wordMeaning}" đó. Mình nối tiếp câu chuyện với câu này nhé!`)
          : (isKoToVi
              ? `괜찮아요, 처음엔 헷갈릴 수 있어요! ${wordWithTopic} '${guidedContext.wordMeaning}'라는 뜻이에요. 이어서 이 표현도 편하게 말해 볼까요?`
              : `Không sao đâu, mới học ai cũng vậy mà! '${guidedContext.wordTarget}' nghĩa là "${guidedContext.wordMeaning}" nhé. Bây giờ mình thử nói tiếp câu này nhé!`);
        presentCurrentGuidedSentence(true, lead);
        return;
      }
    }

    setTeacherState("idle");
    const fallbackReply = isKoToVi
      ? {
          role: "teacher",
          target: "Chờ một chút nhé, mạng hơi chậm. Bạn nói lại một lần nữa được không?",
          pron: viPhraseToHanoiHangul("Chờ một chút nhé, mạng hơi chậm. Bạn nói lại một lần nữa được không?"),
          translation: "잠시만요, 연결이 조금 느려요. 다시 한번 말해 줄래요?",
          correction: null,
        }
      : {
          role: "teacher",
          target: "잠시만요, 연결이 조금 느려요. 다시 한번 말해 줄래요?",
          pron: romanizeKorean("잠시만요, 연결이 조금 느려요. 다시 한번 말해 줄래요?"),
          translation: "Chờ một chút nhé, mạng hơi chậm. Bạn nói lại một lần nữa được không?",
          correction: null,
        };
    renderLatestTeacherCard(fallbackReply);
    showNotice(
      "Mạng hoặc máy chủ AI tạm bận. Hãy thử nói lại nhé.",
      `잠시만요 — AI 응답이 지연되었습니다(${res.error || "network"}). 다시 시도해 주세요.`,
      "warn"
    );
    return;
  }

  // 가이드 모드 단어 퀴즈에서 틀린 단어는 자동으로 학습 메모리에 가볍게 기록(복습 연동)
  let effectiveMem = res.memPayload;
  if (inGuided && guidedQuizItem && !guidedQuizCorrect && guidedQuizItem.word) {
    const w = guidedQuizItem.word;
    const weakEntry = isKoToVi
      ? { item: w.vi, ko: w.vi, vi: w.ko }
      : { ko: w.ko, vi: w.vi };
    effectiveMem = effectiveMem || { weak: [], patterns: [], learned: [], topic: appState.activeTopic?.category_ko || "" };
    effectiveMem.weak = Array.isArray(effectiveMem.weak) ? effectiveMem.weak.concat([weakEntry]) : [weakEntry];
  }

  appState.memoryProfile = recordTurnMemory({
    memPayload: effectiveMem,
    correction: res.reply.correction,
    topic: appState.activeTopic,
    levelId: appState.activeLevelId,
    directionId: appState.directionId,
  });
  recordSessionLearned(res.reply, effectiveMem);
  updateReviewBadge();

  if (inGuided && guidedContext) {
    const wordWithTopic = attachKoParticle(`'${guidedContext.wordTarget || ""}'`, "은/는");
    const nativeBcp = getNativeLangBcp47();
    const targetBcp = getDirectionConfig().targetLang;
    if (guidedContext.phase === "native_interlude" || guidedContext.phase === "retry_repeat") {
      // ★ 네이티브 질문/잡담 또는 불명확한 발화 -> 단어 퀴즈로 넘어가지 않고 자연스럽게 답변/재유도 (오칭찬 0%)!
      appState.guidedPhase = "repeat";
      const teacherMsg = {
        role: "teacher",
        coach: res.reply.coach || "",
        coachLang: res.reply.coachLang || nativeBcp,
        targetLang: res.reply.targetLang || targetBcp,
        target: res.reply.target || guidedContext.sentence,
        pron: res.reply.pron,
        translation: res.reply.translation || guidedContext.meaning,
        nextTurnExpect: res.reply.nextTurnExpect || "target",
        speechSegments: res.reply.speechSegments || [],
        correction: res.reply.correction,
      };
      appState.messages.push(teacherMsg);
      renderLatestTeacherCard(teacherMsg);
      renderGuidedUi();
      if (teacher3d && typeof teacher3d.setExpression === "function") {
        teacher3d.setExpression("encourage");
      }
      setTeacherState("idle");
      if (APP_CONFIG.ui.autoSpeakReply) {
        speakTeacherReply(teacherMsg, false, { autoArmAfter: true });
      }
      return;
    }
    if (guidedContext.phase === "after_repeat") {
      appState.guidedPhase = "word_quiz";
      // LLM이 자연스럽게 만들어 준 coach + target을 그대로 살리고, 단어가 빠졌을 때만 부드럽게 보완!
      const rawCoach = String(res.reply.coach || "").trim();
      const rawTarget = String(res.reply.target || "").trim();
      const hasWord =
        rawTarget.includes(guidedContext.wordTarget) || rawCoach.includes(guidedContext.wordTarget);
      const qCoach = rawCoach
        ? (isKoToVi ? fixKoreanParticles(rawCoach) : rawCoach)
        : (isKoToVi
            ? `정말 자연스럽게 잘 따라 하셨어요! 👏 방금 문장에 나온 ${wordWithTopic}(${guidedContext.wordPron}) 어떤 뜻일 것 같으세요?`
            : `Nghe bạn nói tự nhiên quá! 👏 Trong câu vừa rồi có từ '${guidedContext.wordTarget} (${guidedContext.wordPron})' hay lắm, bạn thử đoán xem nghĩa là gì nhé?`);
      const qTarget = hasWord && rawTarget
        ? (isKoToVi ? rawTarget : fixKoreanParticles(rawTarget))
        : (isKoToVi
            ? `Hay quá! "${guidedContext.wordTarget}" nghe rất tự nhiên nhé.`
            : fixKoreanParticles(`정말 잘했어요! 여기서 ${wordWithTopic} 어떤 뜻일까요?`));
      const qTrans = res.reply.translation
        ? (isKoToVi ? fixKoreanParticles(res.reply.translation) : res.reply.translation)
        : (isKoToVi
            ? `정말 잘했어요! 방금 나온 ${wordWithTopic} 어떤 뜻일까요?`
            : `Bạn nói tốt lắm! Từ '${guidedContext.wordTarget}' có nghĩa là gì nhỉ?`);
      const teacherMsg = {
        role: "teacher",
        coach: qCoach,
        coachLang: nativeBcp,
        targetLang: targetBcp,
        target: qTarget,
        pron: isKoToVi ? viPhraseToHanoiHangul(qTarget) : romanizeKorean(qTarget),
        translation: qTrans,
        nextTurnExpect: "native",
        speechSegments: [
          ...(qCoach ? [{ lang: nativeBcp, text: qCoach, role: "coach" }] : []),
          ...(qTarget ? [{ lang: targetBcp, text: qTarget, role: "target" }] : []),
        ],
        correction: res.reply.correction,
      };
      appState.messages.push(teacherMsg);
      renderLatestTeacherCard(teacherMsg);
      renderGuidedUi();
      if (teacher3d && typeof teacher3d.setExpression === "function") {
        teacher3d.setExpression("happy");
      }
      setTeacherState("idle");
      if (APP_CONFIG.ui.autoSpeakReply) {
        speakTeacherReply(teacherMsg, false, { autoArmAfter: true });
      }
      return;
    }
    if (guidedContext.phase === "after_word_quiz") {
      // 따뜻한 공감·설명(Grok coach 우선)으로 자연스럽게 다음 표현으로 이어가기!
      const fallbackLead = guidedQuizCorrect
        ? (isKoToVi
            ? `맞아요, 정확하게 느끼셨어요! 👏 ${wordWithTopic} '${guidedContext.wordMeaning}'라는 뜻이에요. 이 흐름 그대로 다음 표현도 같이 말해 볼까요?`
            : `Đúng rồi, bạn nắm bắt nhanh quá! 👏 '${guidedContext.wordTarget}' nghĩa là "${guidedContext.wordMeaning}" đó. Mình nối tiếp câu chuyện với câu này nhé!`)
        : (isKoToVi
            ? `괜찮아요, 처음엔 헷갈릴 수 있어요! ${wordWithTopic} '${guidedContext.wordMeaning}'라는 뜻이에요. 이제 이 표현도 편하게 말해 볼까요?`
            : `Không sao đâu, mới học ai cũng vậy mà! '${guidedContext.wordTarget}' nghĩa là "${guidedContext.wordMeaning}" nhé. Mình thử nói tiếp câu này nhé!`);
      const naturalLead = String(res.reply.coach || "").trim() || fallbackLead;
      if (teacher3d && typeof teacher3d.setExpression === "function") {
        teacher3d.setExpression(guidedQuizCorrect ? "happy" : "encourage");
      }
      appState.guidedIndex = (appState.guidedIndex + 1) % Math.max(1, appState.guidedDeck.length);
      presentCurrentGuidedSentence(true, naturalLead);
      return;
    }
  }

  const teacherMsg = {
    role: "teacher",
    coach: res.reply.coach || "",
    coachLang: res.reply.coachLang || getNativeLangBcp47(),
    targetLang: res.reply.targetLang || getDirectionConfig().targetLang,
    target: res.reply.target,
    pron: res.reply.pron,
    translation: res.reply.translation,
    nextTurnExpect: res.reply.nextTurnExpect || "target",
    speechSegments: res.reply.speechSegments || [],
    correction: res.reply.correction,
  };
  appState.messages.push(teacherMsg);
  renderLatestTeacherCard(teacherMsg);
  if (teacher3d && typeof teacher3d.setExpression === "function") {
    teacher3d.setExpression(res.reply.correction ? "encourage" : "happy");
  }
  setTeacherState("idle");

  if (APP_CONFIG.ui.autoSpeakReply) {
    speakTeacherReply(teacherMsg, false, { autoArmAfter: true });
  }
}

function showMicDiag(message) {
  const bar = $("mic-diag-bar");
  const msg = $("mic-diag-msg");
  if (!bar || !msg) return;
  msg.textContent = message;
  bar.classList.remove("hidden");
}

function hideMicDiag() {
  const bar = $("mic-diag-bar");
  if (bar) bar.classList.add("hidden");
}

function renderMicEnvDiag(diagOverride = null) {
  const el = $("mic-env-diag");
  if (!el) return;
  const env = detectBrowserEnv();
  const diag =
    diagOverride ||
    (recognizer && typeof recognizer.getDiagState === "function" ? recognizer.getDiagState() : null) ||
    {};
  const errName = String(diag.lastErrorName || "").trim();
  const errStage = String(diag.lastErrorStage || "").trim();
  const streamSt = String(diag.streamState || "");
  const reuseCnt = Number(diag.reuseCount || 0);
  const modeLbl = appState.autoListenEnabled ? "자동듣기" : "눌러서말하기";

  const camSt = selfCam && typeof selfCam.getStatus === "function" ? selfCam.getStatus() : null;
  const camErrName = String((camSt && camSt.lastErrorName) || "").trim();

  const parts = [env.label];
  if (recognizer && recognizer.engine === "whisper") {
    if (streamSt === "live") {
      parts.push(reuseCnt > 0 ? `🎤Whisper다국어(재사용 ${reuseCnt})` : "🎤Whisper다국어");
    } else if (streamSt === "muted") {
      parts.push("🎤Whisper음소거");
    } else {
      parts.push("🎤Whisper다국어·대기");
    }
    parts.push(modeLbl);
  } else if (diag.fallbackFrom === "whisper") {
    parts.push("🎤WebSpeech폴백");
  }
  if (errName) {
    parts.push(`🎤⚠️ ${errName}${errStage ? ` (${errStage})` : ""}`);
  }
  // ★ 카메라 상태 & 정확한 에러명 진단 표시 (Samsung/안드로이드 카메라 원인 즉시 파악!)
  if (camSt) {
    if (camSt.active && camSt.hasLiveFrames) {
      parts.push(camSt.resolution ? `📷ON(${camSt.resolution})` : "📷ON");
    } else if (camErrName) {
      parts.push(`📷⚠️ ${camErrName}`);
    } else {
      parts.push("📷OFF");
    }
  }

  el.textContent = parts.join(" · ");
  el.classList.toggle("has-err", Boolean(errName || camErrName));
}

function switchToIosPushToTalk(rawErrorName = "", stage = "") {
  if (appState.pendingMicStartTimer) {
    clearTimeout(appState.pendingMicStartTimer);
    appState.pendingMicStartTimer = null;
  }
  const wasAuto = Boolean(appState.autoListenEnabled);
  appState.autoListenEnabled = false;
  renderAutoListenUi();
  renderMicEnvDiag();
  setTeacherState(appState.teacherState === "listening" ? "idle" : appState.teacherState);

  const errSuffix = rawErrorName ? ` [${rawErrorName}]` : "";
  if (typeof console !== "undefined" && typeof console.info === "function") {
    console.info("[kr-vn-talk:iOS-diag] Auto-listen fallback -> Push-to-Talk:", rawErrorName, stage);
  }
  if (wasAuto || rawErrorName) {
    showNotice(
      `Bấm nút micro khi bạn muốn nói nhé!${errSuffix}`,
      `말할 때 마이크 버튼을 눌러주세요${errSuffix}`,
      "info"
    );
  }
  if (rawErrorName === "NotAllowedError" || rawErrorName === "PermissionDeniedError" || rawErrorName === "SecurityError") {
    showMicDiag(
      `⚠️ [${detectBrowserEnv().label}] 마이크 권한 거부(${rawErrorName}). [설정→Safari→마이크 허용] 후 [🔓 마이크 권한 깨우기]를 눌러주세요.`
    );
  }
}

function initRecognizer() {
  recognizer = createKoreanRecognizer({
    onConnecting: () => {
      renderUserEcho("마이크 켜는 중... · Đang mở micro...", true);
    },
    onStart: () => {
      hideMicDiag();
      renderMicEnvDiag();
      setTeacherState("listening");
      renderUserEcho("마이크 켜짐 — 지금 말씀하세요! · Hãy nói ngay!", true);
    },
    onSpeechDetected: () => {
      renderUserEcho("목소리 인식 중... · Đang nghe giọng bạn...", true);
    },
    onAudioLevel: (lvl) => {
      const pip = $("self-mic-pip");
      if (pip) pip.style.setProperty("--pip-lvl", Number(lvl || 0).toFixed(2));
    },
    onInterim: (text) => {
      if (text) appState.consecutiveSttFails = 0;
      renderUserEcho(text, true);
    },
    onResult: (finalText) => {
      appState.consecutiveSttFails = 0;
      hideMicDiag();
      renderMicEnvDiag();
      handleUserUtterance(finalText);
    },
    onAutoListenFallback: (info) => {
      const rawName = (info && info.rawName) || "AutoListenBlocked";
      const stage = (info && info.stage) || "autoListen";
      switchToIosPushToTalk(rawName, stage);
    },
    onDiagChange: (diag) => {
      renderMicEnvDiag(diag);
    },
    onEngineFallback: (info) => {
      const reason = (info && info.reason) || "network";
      renderSttLangPill();
      renderMicEnvDiag();
      showNotice(
        `Whisper tạm gián đoạn (${reason}), đã chuyển sang nhận diện giọng nói dự phòng.`,
        `클라우드 Whisper 일시 오류(${reason})로 브라우저 음성인식 폴백으로 전환했어요.`,
        "warn"
      );
    },
    onError: (code, detail) => {
      if (appState.teacherState === "listening") setTeacherState("idle");
      renderUserEcho("");
      const env = detectBrowserEnv();
      const rawName = String((detail && detail.rawName) || code || "unknown");
      renderMicEnvDiag();
      if (code === "not-allowed" || code === "service-not-allowed") {
        $("text-input-bar").classList.remove("hidden");
        const iosHint = isIosDevice()
          ? `⚠️ [${env.label}] 마이크 권한 차단(${rawName}). [설정→Safari→마이크 허용] 후 [🔓 마이크 권한 깨우기]를 누르거나 키보드 🎤를 쓰세요.`
          : `⚠️ [${env.label}] 마이크 권한이 거부되었습니다(${rawName}). 아래 [🔓 마이크 권한 깨우기]를 눌러 허용해 주세요.`;
        showMicDiag(iosHint);
        showNotice(
          `Vui lòng cho phép quyền micro (${rawName}) hoặc dùng 🎤 bàn phím ⌨️.`,
          isIosDevice()
            ? `아이폰 [${env.label}] 마이크 차단(${rawName}). 말할 때 마이크 버튼을 눌러 권한을 허용하거나 키보드 🎤를 쓰세요.`
            : `마이크 권한이 거부되었습니다(${rawName}). 브라우저 설정에서 허용하거나 키보드 🎤를 쓰세요.`,
          "warn"
        );
      } else if (code === "unsupported") {
        showMicDiag(`⚠️ [${env.label}] 웹 마이크 미지원(${rawName}). 아래 [⌨️ 키보드 🎤로 말하기]를 눌러 바로 대화하세요!`);
        showNotice(
          "Trình duyệt chưa hỗ trợ micro. Hãy dùng Safari/Chrome hoặc micro 🎤 bàn phím ⌨️.",
          `이 브라우저는 웹 음성인식을 지원하지 않습니다(${rawName}). Safari/Chrome 또는 키보드 🎤로 말하세요.`,
          "warn"
        );
        $("text-input-bar").classList.remove("hidden");
      } else if (code === "no-start" || code === "audio-capture" || code === "start-failed") {
        appState.consecutiveSttFails += 1;
        $("text-input-bar").classList.remove("hidden");
        showMicDiag(
          isIosDevice()
            ? `⚠️ [${env.label}] 마이크 열기 실패(${rawName}). 말할 때 🎤 버튼을 직접 누르거나 [🔓 마이크 권한 깨우기]를 눌러보세요!`
            : `⚠️ [${env.label}] 마이크가 열리지 않았어요(${rawName}). [🔓 마이크 권한 깨우기] 또는 [⌨️ 키보드 🎤]를 이용해 주세요.`
        );
        showNotice(
          `Micro chưa mở được (${rawName}). Hãy bấm nút micro khi nói nhé!`,
          `마이크 열기 실패(${rawName}). 말할 때 마이크 버튼을 눌러주세요!`,
          "warn"
        );
      } else if (code === "network") {
        showNotice(
          `Kết nối mạng bị gián đoạn (${rawName}).`,
          `네트워크 연결이 잠시 끊겼어요(${rawName}). 확인 후 다시 시도해 주세요.`,
          "warn"
        );
      } else {
        // no-speech / language-not-supported 등
        appState.consecutiveSttFails += 1;
        if (appState.consecutiveSttFails >= 2) {
          $("text-input-bar").classList.remove("hidden");
          showMicDiag(`⚠️ [${env.label}] 목소리가 인식되지 않았어요(${rawName}). [🔓 마이크 권한 깨우기] 또는 [⌨️ 키보드 🎤]를 써보세요!`);
          showNotice(
            "Chưa nghe rõ giọng bạn. Bạn có thể bấm ô nhập bên dưới rồi dùng nút 🎤 bàn phím nhé!",
            `목소리가 잘 안 들렸어요(${rawName}). 아래 입력창의 키보드 🎤(받아쓰기)로 말하면 100% 됩니다!`,
            "warn"
          );
        } else {
          showNotice(
            "Chưa nghe rõ giọng bạn. Nhấn micro, thấy chữ 'Đang nghe' rồi nói to rõ nhé!",
            "목소리가 잘 안 들렸어요. 마이크가 초록색으로 켜진 뒤 또박또박 말해 주세요.",
            "info"
          );
        }
      }
    },
    onEnd: () => {
      if (appState.teacherState === "listening") setTeacherState("idle");
      renderMicEnvDiag();
    },
  });
}

function bindEvents() {
  document.querySelectorAll(".dir-tab").forEach((btn) => {
    btn.addEventListener("click", () => applyDirection(btn.dataset.dir));
  });

  document.querySelectorAll(".avatar-mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => setAvatarMode(btn.dataset.avatarMode));
  });

  window.__krVnTalk3dDebug = () => ({
    avatarMode: appState.avatarMode,
    teacherState: appState.teacherState,
    directionId: appState.directionId,
    activeAgeId: appState.activeAgeId,
    activeLevelId: appState.activeLevelId,
    guidedMode: isGuidedLevel(),
    guidedPhase: appState.guidedPhase,
    guidedIndex: appState.guidedIndex,
    sttEngine: recognizer ? recognizer.engine : "none",
    sttDiag: recognizer && typeof recognizer.getDiagState === "function" ? recognizer.getDiagState() : null,
    sttSpec: getSttStartSpec(),
    expectedTurnLang: appState.expectedTurnLang,
    lastSpokenSegments: appState.lastSpokenSegments,
    avatarLicense: (APP_CONFIG.teacher3d && APP_CONFIG.teacher3d.avatarLicense) || "",
    browserEnv: detectBrowserEnv(),
    autoListenEnabled: appState.autoListenEnabled,
    mainView: appState.mainView,
    preferredMainView: appState.preferredMainView,
    cameraPip: selfCam ? selfCam.getStatus() : null,
    three: teacher3d ? teacher3d.getDebugInfo() : null,
  });

  window.__krVnTalk3dCtrl = {
    setState: (st) => setTeacherState(st),
    setExpression: (expr, ms) => teacher3d && teacher3d.setExpression && teacher3d.setExpression(expr, ms),
    pulseBoundary: () => teacher3d && teacher3d.pulseSpeechBoundary && teacher3d.pulseSpeechBoundary(),
    swapView: () => swapMainAndPip(),
  };

  if ($("btn-guided-next")) {
    $("btn-guided-next").addEventListener("click", () => {
      if (appState.busy || !isGuidedLevel()) return;
      primeTtsInGesture();
    if (recognizer && typeof recognizer.warmAudioSession === "function") {
      recognizer.warmAudioSession();
    }
      appState.guidedIndex = (appState.guidedIndex + 1) % Math.max(1, appState.guidedDeck.length);
      presentCurrentGuidedSentence(true);
    });
  }

  if ($("btn-auto-listen")) {
    $("btn-auto-listen").addEventListener("click", () => {
      appState.autoListenEnabled = !appState.autoListenEnabled;
      saveAutoListen(appState.autoListenEnabled);
      renderAutoListenUi();
      if (appState.autoListenEnabled) {
        if (recognizer && typeof recognizer.warmAudioSession === "function") {
          recognizer.warmAudioSession();
        }
        if (recognizer && recognizer.engine === "whisper" && typeof recognizer.primeSession === "function") {
          recognizer.primeSession().then((r) => {
            renderMicEnvDiag();
            if (r && r.ok) {
              showNotice(
                "Đã bật tự động nghe — cô nói xong sẽ tự mở micro!",
                "자동듣기 ON! 선생님이 말을 마치면 버튼 안 눌러도 바로 들어요.",
                "info"
              );
              if (appState.teacherState === "idle" && !appState.busy) {
                scheduleAutoListenIfReady();
              }
            } else {
              switchToIosPushToTalk((r && (r.rawName || r.reason)) || "NotAllowedError", "autoListenToggle:prime");
            }
          });
        } else {
          showNotice(
            "Đã bật chế độ tự động nghe.",
            "자동듣기 ON!",
            "info"
          );
        }
      } else {
        if (appState.pendingMicStartTimer) {
          clearTimeout(appState.pendingMicStartTimer);
          appState.pendingMicStartTimer = null;
        }
        showNotice(
          "Đã tắt tự động nghe — hãy bấm nút micro khi muốn nói.",
          "자동듣기 OFF — 말할 때 마이크 버튼을 눌러 주세요.",
          "info"
        );
      }
      setTeacherState(appState.teacherState);
    });
  }

  if ($("btn-start-call")) {
    $("btn-start-call").addEventListener("click", () => {
      startCall(getUnifiedFreeTopic());
    });
  }

  $("btn-end-call").addEventListener("click", endCall);
  $("btn-back-home").addEventListener("click", endCall);

  if ($("btn-curiosity-ask")) {
    $("btn-curiosity-ask").addEventListener("click", toggleCuriosityTray);
  }
  if ($("btn-curiosity-close")) {
    $("btn-curiosity-close").addEventListener("click", hideCuriosityTray);
  }
  if ($("btn-farewell-close")) {
    $("btn-farewell-close").addEventListener("click", () => {
      if ($("session-farewell-card")) $("session-farewell-card").classList.add("hidden");
    });
  }

  $("btn-listen").addEventListener("click", () => {
    const latest = getLatestTeacherMessage();
    if (latest) speakTeacherReply(latest, false);
  });

  if ($("btn-stt-lang")) {
    $("btn-stt-lang").addEventListener("click", () => {
      const cur = appState.webSpeechManualLang || appState.expectedTurnLang || "target";
      appState.webSpeechManualLang = cur === "target" ? "native" : "target";
      renderSttLangPill();
      const spec = getSttStartSpec();
      showNotice(
        `Đã chuyển ngôn ngữ nhận diện: ${spec.lang}`,
        `음성인식 언어를 ${spec.lang === "ko-KR" ? "한국어" : "베트남어"}로 전환했어요 (Web Speech 1턴 1언어 지원)`,
        "info"
      );
    });
  }

  $("btn-slow").addEventListener("click", () => {
    const latest = getLatestTeacherMessage();
    if (latest) speakTeacherText(latest.target, true);
  });

  $("btn-toggle-vi").addEventListener("click", () => {
    appState.showTrans = !appState.showTrans;
    syncTransToggleButton();
    const latest = getLatestTeacherMessage();
    if (latest) renderLatestTeacherCard(latest);
  });

  $("call-level-select").addEventListener("change", (e) => {
    applyLevel(e.target.value, true);
  });

  if ($("call-speed-select")) {
    $("call-speed-select").addEventListener("change", (e) => {
      applySpeed(e.target.value, true);
    });
  }

  $("btn-mic").addEventListener("click", () => {
    if (appState.busy) return;
    if (appState.pendingMicStartTimer) {
      clearTimeout(appState.pendingMicStartTimer);
      appState.pendingMicStartTimer = null;
    }

    if (recognizer && recognizer.isActive && recognizer.isActive()) {
      recognizer.stop();
      return;
    }

    primeTtsInGesture();
    if (recognizer && typeof recognizer.warmAudioSession === "function") {
      recognizer.warmAudioSession();
    }

    const synthActuallySpeaking =
      "speechSynthesis" in window &&
      Boolean(window.speechSynthesis.speaking || window.speechSynthesis.pending);

    const usingWhisper = Boolean(recognizer && recognizer.engine === "whisper");

    // ★ iPhone Whisper 엔진(kr-vn-tutor 방식)에서는 TTS 재생 중에도 1탭으로 즉시 멈추고 바로 녹음 시작!
    //   (기존 2번 탭 불편 제거! 레거시 WebSpeech iOS만 안전 정지 유지)
    if (isIosDevice() && !usingWhisper && synthActuallySpeaking) {
      stopSpeech();
      appState.lastTtsEndAt = Date.now();
      setTeacherState("idle");
      showNotice(
        "Đã dừng giọng cô. Hãy chạm micro thêm 1 lần nữa để nói nhé!",
        "선생님 음성을 멈췄어요. 지금 마이크를 한 번 더 탭해서 말하세요!",
        "info"
      );
      return;
    }

    if (appState.teacherState === "speaking" || synthActuallySpeaking) {
      stopSpeech();
      appState.lastTtsEndAt = Date.now();
      setTeacherState("idle");
    }

    if (!usingWhisper && (isIosStandalonePwa() || isIosNonSafari() || !isSttSupported())) {
      showNotice(
        "Trên iPhone (Chrome/Zalo/PWA), hãy chạm ô nhập bên dưới và bấm nút 🎤 trên bàn phím để nói nhé!",
        isIosStandalonePwa() || isIosNonSafari()
          ? "아이폰 Chrome·잘로·홈화면 앱에서는 아래 입력창의 키보드 🎤(받아쓰기) 버튼으로 말하면 100% 작동합니다! (웹 마이크는 Safari 전용)"
          : "음성인식 미지원 브라우저입니다. 아래 입력창의 키보드 🎤(받아쓰기)를 사용해 주세요.",
        "warn"
      );
      $("text-input-bar").classList.remove("hidden");
      $("text-input").focus();
      return;
    }

    if (!recognizer || !recognizer.supported) return;

    // ★ iOS / Android / Zalo: 멀티링궐 Cloud Whisper + 균형 힌트 | 데스크탑 PC / 폴백: Web Speech
    const spec = getSttStartSpec();
    recognizer.start(spec.lang, {
      fromUserGesture: true,
      expectedHint: spec.expectedHint,
      fallbackLang: spec.fallbackLang,
    });
  });

  $("btn-keyboard").addEventListener("click", () => {
    const bar = $("text-input-bar");
    bar.classList.toggle("hidden");
    if (!bar.classList.contains("hidden")) $("text-input").focus();
  });

  async function handleCameraToggle() {
    if (!selfCam) return;
    const res = await selfCam.toggle();
    syncVideoViewLayout();
    renderMicEnvDiag();
    if (!res.ok) {
      const errTag = res.rawName ? ` [${res.rawName}]` : "";
      if (res.reason === "denied") {
        showNotice(
          `Chưa cấp quyền camera${errTag} — hiển thị cô giáo làm màn hình chính nhé!`,
          `카메라 권한이 꺼져 있어${errTag} 선생님 메인 화면으로 유지합니다. (허용해도 영상은 내 화면 전용 · 전송 0%)`,
          "info"
        );
      } else if (res.reason === "unsupported" || res.reason === "no-device") {
        showNotice(
          `Không tìm thấy camera${errTag} — hiển thị cô giáo làm màn hình chính nhé!`,
          `사용 가능한 카메라가 없어${errTag} 선생님 메인 화면으로 표시합니다.`,
          "info"
        );
      } else {
        showNotice(
          `Camera tạm không mở được${errTag} — hiển thị cô giáo làm màn hình chính nhé!`,
          `카메라를 열지 못해${errTag} 선생님 메인 화면으로 자동 전환했습니다. (다른 앱 카메라 사용 중이면 닫고 다시 눌러주세요)`,
          "warn"
        );
      }
    }
  }

  if ($("btn-camera")) {
    $("btn-camera").addEventListener("click", handleCameraToggle);
  }
  if ($("teacher-view-slot")) {
    $("teacher-view-slot").addEventListener("click", () => {
      // 선생님이 우상단 PiP에 있을 때 탭하면 메인으로 스왑!
      if (appState.mainView === "self") {
        swapMainAndPip();
      }
    });
  }
  if ($("self-mic-pip")) {
    $("self-mic-pip").addEventListener("click", () => {
      // 내가 우상단 PiP에 있을 때 탭하면 내가 메인으로 원복! (카메라 OFF 상태면 카메라 켜기)
      if (appState.mainView === "teacher") {
        if (isSelfCamRenderable()) {
          swapMainAndPip();
        } else {
          handleCameraToggle();
        }
      }
    });
  }

  if ($("btn-mic-unlock")) {
    $("btn-mic-unlock").addEventListener("click", async () => {
      stopSpeech();
      primeTtsInGesture();
      if (recognizer && typeof recognizer.warmAudioSession === "function") {
        recognizer.warmAudioSession();
      }
      showMicDiag("🔄 마이크 권한·오디오 세션 깨우는 중...");
      // ★ iOS(Whisper)는 스트림을 끊지 않고 세션 내내 유지하는 primeSession() 사용!
      const res =
        recognizer && recognizer.engine === "whisper" && typeof recognizer.primeSession === "function"
          ? await recognizer.primeSession()
          : await requestMicPermissionOnly();
      renderMicEnvDiag();
      if (res.ok) {
        showMicDiag(`✅ [${detectBrowserEnv().label}] 마이크 세션 유지 준비 완료! 이제 아래 🎤 버튼을 눌러 말씀하세요.`);
      } else {
        const errLbl = res.rawName || res.reason || "denied";
        showMicDiag(`⚠️ [${detectBrowserEnv().label}] 권한 거부됨(${errLbl}). 아이폰 [설정→Safari→마이크 허용]을 켜거나 [⌨️ 키보드 🎤]로 말하세요.`);
        $("text-input-bar").classList.remove("hidden");
      }
    });
  }

  if ($("btn-mic-dictation")) {
    $("btn-mic-dictation").addEventListener("click", () => {
      hideMicDiag();
      $("text-input-bar").classList.remove("hidden");
      $("text-input").focus();
    });
  }

  $("text-input-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("text-input");
    const val = input.value.trim();
    if (!val || appState.busy) return;
    input.value = "";
    primeTtsInGesture();
    if (recognizer && typeof recognizer.warmAudioSession === "function") {
      recognizer.warmAudioSession();
    }
    handleUserUtterance(val);
  });

  $("btn-history").addEventListener("click", () => {
    renderHistoryModal();
    $("history-modal").classList.remove("hidden");
  });
  $("btn-close-history").addEventListener("click", () => $("history-modal").classList.add("hidden"));
  $("history-modal").addEventListener("click", (e) => {
    if (e.target === $("history-modal")) $("history-modal").classList.add("hidden");
  });

  $("btn-review").addEventListener("click", () => {
    renderReviewModal();
    $("review-modal").classList.remove("hidden");
  });
  $("btn-close-review").addEventListener("click", () => {
    stopSpeech();
    $("review-modal").classList.add("hidden");
  });
  $("review-modal").addEventListener("click", (e) => {
    if (e.target === $("review-modal")) {
      stopSpeech();
      $("review-modal").classList.add("hidden");
    }
  });
  $("btn-clear-memory").addEventListener("click", () => {
    const dirCfg = getDirectionConfig();
    const ok = window.confirm(
      `[${dirCfg.labelShort}] 저장된 약점 단어와 학습 메모리를 초기화할까요?\nXóa bộ nhớ học tập cho chiều này?`
    );
    if (!ok) return;
    appState.memoryProfile = clearMemoryProfile(appState.activeLevelId, appState.directionId);
    renderReviewModal();
  });

  $("btn-proxy-settings").addEventListener("click", () => {
    $("proxy-url-input").value = getActiveProxyUrl();
    $("proxy-modal").classList.remove("hidden");
  });
  $("btn-close-proxy").addEventListener("click", () => $("proxy-modal").classList.add("hidden"));
  $("proxy-modal").addEventListener("click", (e) => {
    if (e.target === $("proxy-modal")) $("proxy-modal").classList.add("hidden");
  });
  $("proxy-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const url = $("proxy-url-input").value.trim();
    if (url && !/^https?:\/\/.+/i.test(url)) {
      alert("https:// 로 시작하는 Cloudflare Worker 주소를 입력해 주세요.");
      return;
    }
    saveProxyUrl(url);
    updateProxyBadge();
    $("proxy-modal").classList.add("hidden");
  });

  if (isTtsSupported() && typeof window.speechSynthesis.addEventListener === "function") {
    window.speechSynthesis.addEventListener("voiceschanged", () => {
      hasVoiceForLang(getDirectionConfig().targetLang);
    });
  }
}

async function init() {
  initInAppEscape();
  bindFirstGestureUnlock();
  preloadAvatars();
  buildAgeControls();
  appState.activeAgeId = loadSavedAgeId();
  buildLevelControls();
  buildSpeedControls();
  initRecognizer();
  selfCam = createSelfCameraPip({
    pipEl: $("self-mic-pip"),
    videoEl: $("self-cam-video"),
    camBtnEl: $("btn-camera"),
    config: APP_CONFIG.cameraPip || {},
    onStateChange: () => {
      syncVideoViewLayout();
      renderMicEnvDiag();
    },
  });
  appState.autoListenEnabled = loadSavedAutoListen();
  renderAutoListenUi();
  bindEvents();

  try {
    const res = await fetch(APP_CONFIG.topicsUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    appState.topics = Array.isArray(data.topics) ? data.topics : [];
  } catch (_e) {
    appState.topics = [];
  }

  try {
    const gUrl = APP_CONFIG.guidedLessonsUrl || "./data/guided_lessons.json";
    const gRes = await fetch(gUrl);
    if (gRes.ok) {
      appState.guidedBank = await gRes.json();
    }
  } catch (_e) {
    appState.guidedBank = null;
  }

  applyDirection(loadSavedDirectionId());
  updateProxyBadge();
}

init();
