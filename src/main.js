// ============================================================================
// 📞 src/main.js — kr-vn-talk 영상통화 한국어 자유대화 컨트롤러
// ★ 무료 브라우저 STT(ko-KR) + 무료 브라우저 TTS(kr-vn-tutor 로직 복사)
//   + Cloudflare Workers 프록시 경유 Grok 텍스트 대화
// ★ 음성 녹음/저장/전송 0% (실시간 인식만)
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js";
import {
  bindFirstGestureUnlock,
  hasKoreanVoice,
  isTtsSupported,
  speakKorean,
  stopKoreanSpeech,
} from "./tts.js";
import { createKoreanRecognizer, isSttSupported } from "./stt.js";
import { getActiveProxyUrl, requestTeacherReply, saveProxyUrl } from "./llm.js";
import { romanizeKorean } from "./romanize.js";
import {
  buildOpeningWithMemory,
  clearMemoryProfile,
  loadMemoryProfile,
  recordTopicVisit,
  recordTurnMemory,
} from "./memory.js";

const $ = (id) => document.getElementById(id);

const STATE_LABELS = {
  idle: { ko: "대기 중", vi: "Sẵn sàng" },
  listening: { ko: "듣는 중...", vi: "Cô đang nghe..." },
  thinking: { ko: "잠시만요...", vi: "Chờ cô một chút..." },
  speaking: { ko: "말하는 중", vi: "Cô đang nói" },
};

const appState = {
  topics: [],
  activeTopic: null,
  activeLevelId: APP_CONFIG.levels.defaultId,
  memoryProfile: loadMemoryProfile(),
  teacherState: "idle", // idle | listening | thinking | speaking
  showVi: APP_CONFIG.ui.showTranslationDefault,
  viCompact: false,
  showRoman: APP_CONFIG.ui.showRomanDefault,
  messages: [], // { role: 'teacher'|'user', ko?, vi?, roman?, correction?, text? }
  callSeconds: 0,
  callTimerId: null,
  busy: false,
  noticeTimerId: null,
  voiceFallbackNotified: false,
};

let recognizer = null;

function getLevelConfig(levelId = appState.activeLevelId) {
  const list = (APP_CONFIG.levels && APP_CONFIG.levels.items) || [];
  return (
    list.find((lv) => lv.id === levelId) ||
    list.find((lv) => lv.id === APP_CONFIG.levels.defaultId) ||
    list[0]
  );
}

function loadSavedLevelId() {
  try {
    const saved = localStorage.getItem(APP_CONFIG.levels.storageKey);
    if (saved && APP_CONFIG.levels.items.some((lv) => lv.id === saved)) {
      return saved;
    }
  } catch (_e) {
    /* ignore */
  }
  return APP_CONFIG.levels.defaultId;
}

function saveLevelId(levelId) {
  try {
    localStorage.setItem(APP_CONFIG.levels.storageKey, levelId);
  } catch (_e) {
    /* ignore */
  }
}

function syncViToggleButton() {
  const btn = $("btn-toggle-vi");
  if (!btn) return;
  btn.classList.toggle("is-off", !appState.showVi);
}

function renderLevelUi() {
  const level = getLevelConfig();
  if (!level) return;

  const sub = $("home-brand-sub");
  if (sub) {
    sub.textContent = `한국어 영상통화 대화 · ${level.labelKo} (${level.labelVi})`;
  }
  const pill = $("level-current-pill");
  if (pill) {
    pill.textContent = `${level.labelKo} · ${Number(level.ttsRate).toFixed(1)}x`;
  }
  const desc = $("level-desc");
  if (desc) {
    desc.innerHTML = `${escapeHtml(level.descVi)}<span>${escapeHtml(level.descKo)}</span>`;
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
  if (sel && sel.value !== level.id) {
    sel.value = level.id;
  }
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

function applyLevel(levelId, fromCallHeader = false) {
  const level = getLevelConfig(levelId);
  if (!level) return;

  appState.activeLevelId = level.id;
  appState.showRoman = Boolean(level.showRoman);
  appState.viCompact = level.showVN === "compact";
  appState.showVi = level.showVN === true || level.showVN === "compact";

  saveLevelId(level.id);
  renderLevelUi();
  syncViToggleButton();

  // 통화 중이면 현재 선생님 카드 표시(로마자·VN) 즉시 갱신 + 다음 응답부터 새 프롬프트 규칙 적용
  const inCall = !$("call-screen").classList.contains("hidden");
  if (inCall) {
    const latest = getLatestTeacherMessage();
    if (latest) renderLatestTeacherCard(latest);
    if (fromCallHeader) {
      showNotice(
        `Đã đổi sang ${level.labelVi} (${Number(level.ttsRate).toFixed(1)}x) · áp dụng từ câu tiếp theo`,
        `${level.labelKo} 레벨로 변경했어요 (속도 ${Number(level.ttsRate).toFixed(1)}x · 다음 대답부터 적용)`,
        "info"
      );
    }
  }
}

// Preload all 3 avatar keyframes so state transitions never flicker
function preloadAvatars() {
  Object.values(APP_CONFIG.teacher.avatars).forEach((src) => {
    const img = new Image();
    img.src = src;
  });
}

function formatTimer(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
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

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function setTeacherState(nextState) {
  appState.teacherState = nextState;
  const stage = $("video-stage");
  const img = $("teacher-avatar");
  const pill = $("state-pill");
  const pillText = $("state-pill-text");
  const micBtn = $("btn-mic");
  const micLabel = $("mic-label");

  if (stage) {
    stage.dataset.state = nextState;
  }
  if (img) {
    const src = APP_CONFIG.teacher.avatars[nextState] || APP_CONFIG.teacher.avatars.idle;
    if (img.getAttribute("src") !== src) {
      img.setAttribute("src", src);
    }
  }
  if (pill && pillText) {
    pill.dataset.state = nextState;
    const lbl = STATE_LABELS[nextState] || STATE_LABELS.idle;
    pillText.textContent = `${lbl.vi} · ${lbl.ko}`;
  }
  if (micBtn) {
    const listening = nextState === "listening";
    micBtn.classList.toggle("is-listening", listening);
    micBtn.setAttribute("aria-pressed", String(listening));
    micBtn.disabled = nextState === "thinking";
  }
  if (micLabel) {
    if (nextState === "listening") {
      micLabel.textContent = "Đang nghe · 말하는 중 (탭하면 종료)";
    } else if (nextState === "thinking") {
      micLabel.textContent = "Chờ cô một chút · 잠시만요...";
    } else if (nextState === "speaking") {
      micLabel.textContent = "Nhấn để ngắt & nói · 탭해서 말하기";
    } else {
      micLabel.textContent = "Nhấn để nói tiếng Hàn · 눌러서 말하기";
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
    callBadge.textContent = hasProxy ? "AI Live" : "Demo";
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

function renderReviewModal() {
  const body = $("review-body");
  const clearBtn = $("btn-clear-memory");
  if (!body) return;

  const profile = loadMemoryProfile();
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
        Chưa có điểm yếu nào được lưu.<br />Hãy trò chuyện với cô Jiyeon, hệ thống sẽ tự ghi nhớ nhé!
        <span>아직 쌓인 약점 표현이 없어요. 선생님과 대화하면 자동으로 복습 목록에 쌓입니다.</span>
      </div>
    `;
    return;
  }

  body.innerHTML = "";

  if (weak.length) {
    const sec = document.createElement("div");
    sec.innerHTML = `<div class="review-group-title">Điểm yếu cần ôn · 약점 단어·표현 (${weak.length})</div>`;
    const list = document.createElement("div");
    list.className = "review-list";
    weak.forEach((w) => {
      const row = document.createElement("div");
      row.className = "review-item";
      const koText = w.ko || w.item || "";
      row.innerHTML = `
        <div class="review-item-text">
          <div class="review-ko-row">
            <span class="review-ko">${escapeHtml(koText)}</span>
            <span class="review-freq">${Number(w.count || 1)}회</span>
          </div>
          ${w.vi ? `<div class="review-vi">${escapeHtml(w.vi)}</div>` : ""}
        </div>
        <div class="review-audio">
          <button type="button" class="mini-audio-btn" data-slow="0" aria-label="듣기">🔊</button>
          <button type="button" class="mini-audio-btn subtle" data-slow="1" aria-label="천천히 듣기">🐢</button>
        </div>
      `;
      row.querySelector('[data-slow="0"]').addEventListener("click", () => speakTeacherText(koText, false));
      row.querySelector('[data-slow="1"]').addEventListener("click", () => speakTeacherText(koText, true));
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

function renderTopicCards() {
  const grid = $("topic-grid");
  if (!grid) return;
  grid.innerHTML = "";
  appState.topics.forEach((topic) => {
    const isFeatured = Boolean(topic.featured);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = isFeatured ? "topic-card is-featured" : "topic-card";
    btn.dataset.topicId = topic.id;
    btn.innerHTML = isFeatured
      ? `
        <span class="topic-emoji" aria-hidden="true">${escapeHtml(topic.emoji)}</span>
        <div class="topic-meta">
          <div class="topic-title-row">
            <strong class="topic-ko">${escapeHtml(topic.category_ko)}</strong>
            <span class="free-pill">Tự do · 무제한</span>
          </div>
          <span class="topic-vi">${escapeHtml(topic.category_vi)}</span>
          <small class="topic-desc">${escapeHtml(topic.desc_vi)}</small>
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
          <small class="topic-desc">${escapeHtml(topic.desc_vi)}</small>
        </div>
      `;
    btn.addEventListener("click", () => startCall(topic));
    grid.appendChild(btn);
  });
}

function renderLatestTeacherCard(msg) {
  const card = $("teacher-speech-card");
  if (!card || !msg) return;

  const koEl = $("t-ko");
  const romEl = $("t-roman");
  const viEl = $("t-vi");
  const corrBox = $("t-correction");

  koEl.textContent = msg.ko || "";
  romEl.textContent = msg.roman || romanizeKorean(msg.ko || "");
  romEl.classList.toggle("hidden", !appState.showRoman);

  viEl.textContent = msg.vi || "";
  viEl.classList.toggle("is-compact", appState.viCompact);
  viEl.classList.toggle("hidden", !appState.showVi || !msg.vi);

  if (msg.correction && (msg.correction.natural || msg.correction.tip_vi)) {
    const orig = msg.correction.original
      ? `<span class="corr-orig">${escapeHtml(msg.correction.original)}</span> → `
      : "";
    const nat = msg.correction.natural
      ? `<strong class="corr-nat">${escapeHtml(msg.correction.natural)}</strong>`
      : "";
    const tip = msg.correction.tip_vi
      ? `<div class="corr-tip">${escapeHtml(msg.correction.tip_vi)}</div>`
      : "";
    corrBox.innerHTML = `<div class="corr-line">💡 ${orig}${nat}</div>${tip}`;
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
  if (!topic || !Array.isArray(topic.starterHints) || !topic.starterHints.length) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  topic.starterHints.forEach((hint) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "hint-chip";
    chip.innerHTML = `<span>${escapeHtml(hint.ko)}</span><small>${escapeHtml(hint.vi)}</small>`;
    chip.title = "탭해서 바로 말해보기 · Chạm để gửi thử";
    chip.addEventListener("click", () => {
      if (appState.busy) return;
      handleUserUtterance(hint.ko);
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
  body.innerHTML = "";
  appState.messages.forEach((m) => {
    const row = document.createElement("div");
    row.className = `hist-row ${m.role === "teacher" ? "is-teacher" : "is-user"}`;
    if (m.role === "teacher") {
      row.innerHTML = `
        <div class="hist-who">${escapeHtml(APP_CONFIG.teacher.nameVi)} · ${escapeHtml(APP_CONFIG.teacher.nameKo)}</div>
        <div class="hist-ko">${escapeHtml(m.ko)}</div>
        <div class="hist-rom">${escapeHtml(m.roman || "")}</div>
        <div class="hist-vi">${escapeHtml(m.vi || "")}</div>
        <div class="hist-audio">
          <button type="button" class="mini-audio-btn" data-slow="0">🔊 듣기</button>
          <button type="button" class="mini-audio-btn" data-slow="1">🐢 천천히</button>
        </div>
      `;
      row.querySelector('[data-slow="0"]').addEventListener("click", () => speakTeacherText(m.ko, false));
      row.querySelector('[data-slow="1"]').addEventListener("click", () => speakTeacherText(m.ko, true));
    } else {
      row.innerHTML = `
        <div class="hist-who">Bạn · 나</div>
        <div class="hist-ko">${escapeHtml(m.text)}</div>
      `;
    }
    body.appendChild(row);
  });
}

async function speakTeacherText(text, slow = false) {
  if (!text) return;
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
  const level = getLevelConfig();
  const result = await speakKorean(text, {
    slow,
    baseRate: level ? level.ttsRate : APP_CONFIG.tts.normalRate,
    onStart: () => setTeacherState("speaking"),
    onEnd: () => {
      if (appState.teacherState === "speaking") {
        setTeacherState("idle");
      }
    },
  });
  if (result.fallbackVoice && !appState.voiceFallbackNotified) {
    appState.voiceFallbackNotified = true;
    showNotice(
      "Không tìm thấy giọng tiếng Hàn chuẩn, đang dùng giọng mặc định.",
      "한국어 전용 보이스가 없어 기본 음성으로 재생합니다.",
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

function startCall(topic) {
  appState.activeTopic = topic;
  appState.messages = [];
  appState.busy = false;
  appState.memoryProfile = recordTopicVisit(topic, appState.activeLevelId);
  updateReviewBadge();

  $("home-screen").classList.add("hidden");
  $("call-screen").classList.remove("hidden");
  $("call-topic-pill").textContent = `${topic.emoji} ${topic.category_ko}`;
  updateProxyBadge();
  startCallTimer();
  renderUserEcho("");

  const opening = buildOpeningWithMemory(topic, appState.memoryProfile);
  const openingMsg = {
    role: "teacher",
    ko: opening.ko,
    roman: opening.roman || romanizeKorean(opening.ko),
    vi: opening.vi,
    correction: null,
  };
  appState.messages.push(openingMsg);
  renderLatestTeacherCard(openingMsg);
  renderStarterHints(topic);
  setTeacherState("idle");

  // 첫 클릭 제스처 안에서 바로 TTS 인사 재생
  if (APP_CONFIG.ui.autoSpeakReply) {
    speakTeacherText(openingMsg.ko, false);
  }
}

function endCall() {
  stopKoreanSpeech();
  if (recognizer) recognizer.abort();
  stopCallTimer();
  appState.busy = false;
  setTeacherState("idle");
  $("call-screen").classList.add("hidden");
  $("home-screen").classList.remove("hidden");
  $("text-input-bar").classList.add("hidden");
}

async function handleUserUtterance(spokenText) {
  const clean = String(spokenText || "").trim();
  if (!clean || appState.busy) return;

  stopKoreanSpeech();
  appState.busy = true;
  renderUserEcho(clean, false);

  // 첫 대답을 하면 힌트 칩은 깔끔하게 접어서 대화 몰입감 유지
  const hintsEl = $("starter-hints");
  if (hintsEl) hintsEl.classList.add("hidden");

  const historySnapshot = appState.messages.slice();
  appState.messages.push({ role: "user", text: clean });
  setTeacherState("thinking");

  const res = await requestTeacherReply({
    topic: appState.activeTopic,
    level: getLevelConfig(),
    memoryProfile: appState.memoryProfile,
    history: historySnapshot,
    userMessage: clean,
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
    setTeacherState("idle");
    const fallbackReply = {
      role: "teacher",
      ko: "잠시만요, 연결이 조금 느려요. 다시 한번 말해 줄래요?",
      roman: romanizeKorean("잠시만요, 연결이 조금 느려요. 다시 한번 말해 줄래요?"),
      vi: "Chờ một chút nhé, mạng hơi chậm. Bạn nói lại một lần nữa được không?",
      correction: null,
    };
    renderLatestTeacherCard(fallbackReply);
    showNotice(
      "Mạng hoặc máy chủ AI tạm bận. Hãy thử nói lại nhé.",
      "잠시만요 — 응답이 지연되어 다시 시도해 주세요.",
      "warn"
    );
    return;
  }

  // 숨은 <<MEM>> 태그 및 교정 내용을 로컬 학습 메모리에 누적 (추가 LLM 호출 0%)
  appState.memoryProfile = recordTurnMemory({
    memPayload: res.memPayload,
    correction: res.reply.correction,
    topic: appState.activeTopic,
    levelId: appState.activeLevelId,
  });
  updateReviewBadge();

  const teacherMsg = {
    role: "teacher",
    ko: res.reply.ko,
    roman: res.reply.roman,
    vi: res.reply.vi,
    correction: res.reply.correction,
  };
  appState.messages.push(teacherMsg);
  renderLatestTeacherCard(teacherMsg);
  setTeacherState("idle");

  if (APP_CONFIG.ui.autoSpeakReply) {
    speakTeacherText(teacherMsg.ko, false);
  }
}

function initRecognizer() {
  recognizer = createKoreanRecognizer({
    onStart: () => {
      // ★ iOS Safari: rec.start() 이후 speechSynthesis.cancel()을 부르면 오디오 세션이 끊기므로
      //   TTS 중단은 버튼 클릭 시 start() 호출 전에만 수행합니다.
      setTeacherState("listening");
      renderUserEcho("...", true);
    },
    onInterim: (text) => {
      renderUserEcho(text, true);
    },
    onResult: (finalText) => {
      handleUserUtterance(finalText);
    },
    onError: (code) => {
      if (appState.teacherState === "listening") {
        setTeacherState("idle");
      }
      if (code === "not-allowed" || code === "service-not-allowed") {
        showNotice(
          "Vui lòng cho phép quyền micro trong trình duyệt (hoặc dùng bàn phím ⌨️).",
          "마이크 권한이 거부되었습니다. 브라우저 설정에서 허용하거나 아래 키보드(⌨️)로 대화하세요.",
          "warn"
        );
      } else if (code === "unsupported") {
        showNotice(
          "Trình duyệt này chưa hỗ trợ nhận diện giọng nói. Hãy dùng Chrome/Safari hoặc nhập chữ ⌨️.",
          "이 브라우저는 음성인식을 지원하지 않습니다. Chrome/Safari 또는 키보드(⌨️)를 이용해 주세요.",
          "warn"
        );
        $("text-input-bar").classList.remove("hidden");
      } else if (code === "no-speech") {
        renderUserEcho("");
        showNotice(
          "Chưa nghe rõ giọng bạn. Nhấn micro rồi nói lại nhé!",
          "목소리가 들리지 않았어요. 마이크를 눌러 다시 말해 주세요.",
          "info"
        );
      } else if (code === "network") {
        showNotice(
          "Kết nối mạng bị gián đoạn. Hãy kiểm tra Wi-Fi/4G nhé.",
          "네트워크 연결이 잠시 끊겼어요. 확인 후 다시 시도해 주세요.",
          "warn"
        );
      }
    },
    onEnd: () => {
      if (appState.teacherState === "listening") {
        setTeacherState("idle");
      }
    },
  });
}

function bindEvents() {
  $("btn-end-call").addEventListener("click", endCall);
  $("btn-back-home").addEventListener("click", endCall);

  $("btn-listen").addEventListener("click", () => {
    const latest = getLatestTeacherMessage();
    if (latest) speakTeacherText(latest.ko, false);
  });

  $("btn-slow").addEventListener("click", () => {
    const latest = getLatestTeacherMessage();
    if (latest) speakTeacherText(latest.ko, true);
  });

  $("btn-toggle-vi").addEventListener("click", () => {
    appState.showVi = !appState.showVi;
    syncViToggleButton();
    const latest = getLatestTeacherMessage();
    if (latest) renderLatestTeacherCard(latest);
  });

  $("call-level-select").addEventListener("change", (e) => {
    applyLevel(e.target.value, true);
  });

  $("btn-mic").addEventListener("click", () => {
    if (appState.busy) return;
    if (appState.teacherState === "speaking") {
      stopKoreanSpeech();
      setTeacherState("idle");
    }
    if (!isSttSupported()) {
      showNotice(
        "Trình duyệt chưa hỗ trợ micro. Hãy nhập chữ bên dưới nhé!",
        "음성인식 미지원 브라우저입니다. 아래 키보드 입력창을 사용해 주세요.",
        "warn"
      );
      $("text-input-bar").classList.remove("hidden");
      $("text-input").focus();
      return;
    }
    if (recognizer && recognizer.isActive && recognizer.isActive()) {
      recognizer.stop();
    } else if (recognizer) {
      if ("speechSynthesis" in window && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
        stopKoreanSpeech();
      }
      recognizer.start();
    }
  });

  // 키보드 폴백 토글 (음성인식 미지원 / 조용한 환경 대비)
  $("btn-keyboard").addEventListener("click", () => {
    const bar = $("text-input-bar");
    bar.classList.toggle("hidden");
    if (!bar.classList.contains("hidden")) {
      $("text-input").focus();
    }
  });

  $("text-input-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("text-input");
    const val = input.value.trim();
    if (!val || appState.busy) return;
    input.value = "";
    handleUserUtterance(val);
  });

  // 대화 기록 모달
  $("btn-history").addEventListener("click", () => {
    renderHistoryModal();
    $("history-modal").classList.remove("hidden");
  });
  $("btn-close-history").addEventListener("click", () => {
    $("history-modal").classList.add("hidden");
  });
  $("history-modal").addEventListener("click", (e) => {
    if (e.target === $("history-modal")) $("history-modal").classList.add("hidden");
  });

  // 복습 (학습 메모리) 모달
  $("btn-review").addEventListener("click", () => {
    renderReviewModal();
    $("review-modal").classList.remove("hidden");
  });
  $("btn-close-review").addEventListener("click", () => {
    stopKoreanSpeech();
    $("review-modal").classList.add("hidden");
  });
  $("review-modal").addEventListener("click", (e) => {
    if (e.target === $("review-modal")) {
      stopKoreanSpeech();
      $("review-modal").classList.add("hidden");
    }
  });
  $("btn-clear-memory").addEventListener("click", () => {
    const ok = window.confirm(
      "저장된 약점 단어와 학습 메모리를 모두 초기화할까요?\nXóa toàn bộ bộ nhớ học tập trên thiết bị này?"
    );
    if (!ok) return;
    appState.memoryProfile = clearMemoryProfile(appState.activeLevelId);
    renderReviewModal();
  });

  // 프록시 설정 모달 (API 키 아님! 오직 Cloudflare Worker URL만 입력)
  $("btn-proxy-settings").addEventListener("click", () => {
    $("proxy-url-input").value = getActiveProxyUrl();
    $("proxy-modal").classList.remove("hidden");
  });
  $("btn-close-proxy").addEventListener("click", () => {
    $("proxy-modal").classList.add("hidden");
  });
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

  // 음성 목록 비동기 로드 대비
  if (isTtsSupported() && typeof window.speechSynthesis.addEventListener === "function") {
    window.speechSynthesis.addEventListener("voiceschanged", () => {
      hasKoreanVoice();
    });
  }
}

async function init() {
  bindFirstGestureUnlock();
  preloadAvatars();
  buildLevelControls();
  applyLevel(loadSavedLevelId(), false);
  initRecognizer();
  bindEvents();
  updateProxyBadge();
  updateReviewBadge();

  try {
    const res = await fetch(APP_CONFIG.topicsUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    appState.topics = Array.isArray(data.topics) ? data.topics : [];
  } catch (_e) {
    appState.topics = [
      {
        id: "greeting",
        emoji: "👋",
        category_ko: "인사 · 소개",
        category_vi: "Chào hỏi · Giới thiệu",
        desc_vi: "Chào hỏi nhẹ nhàng và giới thiệu bản thân",
        contextKo: "인사와 자기소개(초급1).",
        opening: {
          ko: "안녕하세요! 만나서 반가워요. 오늘 기분이 어때요?",
          roman: "an-nyeong-ha-se-yo! man-na-seo ban-ga-wo-yo. o-neul gi-bu-ni eo-ttae-yo?",
          vi: "Xin chào! Rất vui được gặp bạn. Hôm nay bạn thấy thế nào?",
        },
        starterHints: [
          { ko: "안녕하세요, 오늘 기분이 좋아요.", vi: "Xin chào, hôm nay tôi thấy vui." },
        ],
      },
    ];
  }

  renderTopicCards();
}

init();
