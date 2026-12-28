// ============================================================================
// 📞 src/main.js — kr-vn-talk 양방향(베→한 / 한→베) AI 영상통화 컨트롤러
// ★ 무료 브라우저 STT(ko-KR / vi-VN) + 무료 브라우저 TTS(kr-vn-tutor 복사)
//   + 6성조·하노이 한글 음차(kr-vn-tutor 복사) + 방향별 레벨 & 로컬 학습 메모리
// ★ 음성 녹음/저장/전송 0% (실시간 인식만)
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js";
import {
  bindFirstGestureUnlock,
  hasVoiceForLang,
  isTtsSupported,
  primeTtsInGesture,
  speakText,
  stopSpeech,
} from "./tts.js";
import {
  createKoreanRecognizer,
  isIosDevice,
  isIosNonSafari,
  isIosStandalonePwa,
  isSttSupported,
  requestMicPermissionOnly,
} from "./stt.js";
import { getActiveProxyUrl, requestTeacherReply, saveProxyUrl } from "./llm.js";
import { romanizeKorean } from "./romanize.js";
import { analyzeViSentence, viPhraseToHanoiHangul } from "./viet_tone.js";
import {
  buildOpeningWithMemory,
  clearMemoryProfile,
  loadMemoryProfile,
  recordTopicVisit,
  recordTurnMemory,
} from "./memory.js";
import { initInAppEscape } from "./inapp_escape.js";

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
  activeTopic: null,
  activeLevelId: APP_CONFIG.levels.defaultId,
  activeSpeedId: APP_CONFIG.tts.defaultSpeedId || "auto",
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
};

let recognizer = null;
let teacher3d = null;

function getDirectionConfig(dirId = appState.directionId) {
  const map = APP_CONFIG.directions.items;
  return map[dirId] || map[APP_CONFIG.directions.defaultId];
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
  return level ? Number(level.ttsRate) : APP_CONFIG.tts.normalRate;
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
    if (nextState === "listening") {
      micLabel.textContent =
        appState.directionId === "ko_to_vi"
          ? "듣는 중 · 베트남어로 말하세요 (탭하면 종료)"
          : "Đang nghe · 말하는 중 (탭하면 종료)";
    } else if (nextState === "thinking") {
      micLabel.textContent = "잠시만요... · Chờ cô một chút...";
    } else if (nextState === "speaking") {
      micLabel.textContent =
        appState.directionId === "ko_to_vi"
          ? "탭해서 바로 말하기 · Nhấn để nói"
          : "Chạm để trả lời · 탭해서 말하기";
    } else if (ios) {
      micLabel.textContent =
        appState.directionId === "ko_to_vi"
          ? "탭해서 베트남어로 답하기 · Chạm để trả lời"
          : "Chạm để trả lời · 탭해서 답하기";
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
  if ($("text-input")) $("text-input").setAttribute("placeholder", dirCfg.inputPlaceholder);

  syncTransToggleButton();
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
    const latest = getLatestTeacherMessage();
    if (latest) renderLatestTeacherCard(latest);
    if (fromCallHeader) {
      const eff = getEffectiveTtsRate().toFixed(1);
      showNotice(
        `Đã đổi sang ${level.labelVi} (${eff}x)`,
        `${level.labelKo} 레벨로 변경했어요 (속도 ${eff}x · 다음 대답부터 적용)`,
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

  const mainEl = $("t-ko");
  const pronEl = $("t-roman");
  const transEl = $("t-vi");
  const corrBox = $("t-correction");

  const targetText = msg.target || (isKoToVi ? msg.vi : msg.ko) || "";
  const pronText =
    msg.pron ||
    (isKoToVi ? viPhraseToHanoiHangul(targetText) : romanizeKorean(targetText));
  const transText = msg.translation || (isKoToVi ? msg.ko : msg.vi) || "";

  mainEl.textContent = targetText;
  renderViToneStrip(isKoToVi ? targetText : "");

  pronEl.textContent = isKoToVi ? `[${pronText}]` : pronText;
  pronEl.classList.toggle("hidden", !appState.showPron || !pronText);

  transEl.textContent = transText;
  transEl.classList.toggle("is-compact", appState.transCompact);
  transEl.classList.toggle("hidden", !appState.showTrans || !transText);

  if (msg.correction && (msg.correction.natural || msg.correction.tip || msg.correction.tip_vi || msg.correction.tip_ko)) {
    const orig = msg.correction.original
      ? `<span class="corr-orig">${escapeHtml(msg.correction.original)}</span> → `
      : "";
    const nat = msg.correction.natural
      ? `<strong class="corr-nat">${escapeHtml(msg.correction.natural)}</strong>`
      : "";
    const tipStr = msg.correction.tip || msg.correction.tip_ko || msg.correction.tip_vi || "";
    const tip = tipStr ? `<div class="corr-tip">${escapeHtml(tipStr)}</div>` : "";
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
      const targetText = m.target || m.ko || m.vi || "";
      const pronText = m.pron || "";
      const transText = m.translation || "";
      row.innerHTML = `
        <div class="hist-who">${escapeHtml(dirCfg.teacher.displayName)}</div>
        <div class="hist-ko">${escapeHtml(targetText)}</div>
        <div class="hist-rom">${escapeHtml(pronText)}</div>
        <div class="hist-vi">${escapeHtml(transText)}</div>
        <div class="hist-audio">
          <button type="button" class="mini-audio-btn" data-slow="0">🔊 듣기</button>
          <button type="button" class="mini-audio-btn subtle" data-slow="1">🐢 천천히</button>
        </div>
      `;
      row.querySelector('[data-slow="0"]').addEventListener("click", () => speakTeacherText(targetText, false));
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
  const dirCfg = getDirectionConfig();
  const result = await speakText(text, {
    lang: dirCfg.targetLang,
    slow,
    baseRate: getEffectiveTtsRate(),
    onStart: () => setTeacherState("speaking"),
    onEnd: () => {
      appState.lastTtsEndAt = Date.now();
      if (appState.teacherState === "speaking") setTeacherState("idle");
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
      const mod = await import("./teacher_3d.js?v=2.4.0");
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

function startCall(topic) {
  appState.activeTopic = topic;
  appState.messages = [];
  appState.busy = false;
  appState.memoryProfile = recordTopicVisit(topic, appState.activeLevelId, appState.directionId);
  updateReviewBadge();

  $("home-screen").classList.add("hidden");
  $("call-screen").classList.remove("hidden");
  $("call-topic-pill").textContent = `${topic.emoji} ${topic.category_ko}`;
  renderDirectionUi();
  updateProxyBadge();
  startCallTimer();
  renderUserEcho("");

  const opening = buildOpeningWithMemory(topic, appState.memoryProfile, appState.directionId);
  const openingMsg = {
    role: "teacher",
    target: opening.target,
    pron: opening.pron,
    translation: opening.translation,
    correction: null,
  };
  appState.messages.push(openingMsg);
  renderLatestTeacherCard(openingMsg);
  renderStarterHints(topic);
  setTeacherState("idle");
  renderAvatarModeToggle();
  if (appState.avatarMode === "3d") {
    setAvatarMode("3d");
  } else if (teacher3d) {
    teacher3d.stop();
  }

  if (APP_CONFIG.ui.autoSpeakReply) {
    speakTeacherText(openingMsg.target, false);
  }
}

function endCall() {
  if (appState.pendingMicStartTimer) {
    clearTimeout(appState.pendingMicStartTimer);
    appState.pendingMicStartTimer = null;
  }
  stopSpeech();
  if (recognizer) recognizer.abort();
  if (teacher3d) teacher3d.stop();
  stopCallTimer();
  appState.busy = false;
  appState.consecutiveSttFails = 0;
  setTeacherState("idle");
  $("call-screen").classList.add("hidden");
  $("home-screen").classList.remove("hidden");
  $("text-input-bar").classList.add("hidden");
  if ($("mic-diag-bar")) $("mic-diag-bar").classList.add("hidden");
}

async function handleUserUtterance(spokenText) {
  const clean = String(spokenText || "").trim();
  if (!clean || appState.busy) return;

  stopSpeech();
  appState.busy = true;
  renderUserEcho(clean, false);

  const hintsEl = $("starter-hints");
  if (hintsEl) hintsEl.classList.add("hidden");

  const historySnapshot = appState.messages.slice();
  appState.messages.push({ role: "user", text: clean });
  setTeacherState("thinking");

  const res = await requestTeacherReply({
    directionId: appState.directionId,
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
    const isKoToVi = appState.directionId === "ko_to_vi";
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

  appState.memoryProfile = recordTurnMemory({
    memPayload: res.memPayload,
    correction: res.reply.correction,
    topic: appState.activeTopic,
    levelId: appState.activeLevelId,
    directionId: appState.directionId,
  });
  updateReviewBadge();

  const teacherMsg = {
    role: "teacher",
    target: res.reply.target,
    pron: res.reply.pron,
    translation: res.reply.translation,
    correction: res.reply.correction,
  };
  appState.messages.push(teacherMsg);
  renderLatestTeacherCard(teacherMsg);
  setTeacherState("idle");

  if (APP_CONFIG.ui.autoSpeakReply) {
    speakTeacherText(teacherMsg.target, false);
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

function initRecognizer() {
  recognizer = createKoreanRecognizer({
    onConnecting: () => {
      renderUserEcho("마이크 켜는 중... · Đang mở micro...", true);
    },
    onStart: () => {
      hideMicDiag();
      setTeacherState("listening");
      renderUserEcho("마이크 켜짐 — 지금 말씀하세요! · Hãy nói ngay!", true);
    },
    onSpeechDetected: () => {
      renderUserEcho("목소리 인식 중... · Đang nghe giọng bạn...", true);
    },
    onInterim: (text) => {
      if (text) appState.consecutiveSttFails = 0;
      renderUserEcho(text, true);
    },
    onResult: (finalText) => {
      appState.consecutiveSttFails = 0;
      hideMicDiag();
      handleUserUtterance(finalText);
    },
    onError: (code) => {
      if (appState.teacherState === "listening") setTeacherState("idle");
      renderUserEcho("");
      if (code === "not-allowed" || code === "service-not-allowed") {
        $("text-input-bar").classList.remove("hidden");
        const iosHint = isIosDevice()
          ? `⚠️ 아이폰 Safari 마이크/받아쓰기 차단(${code}). [설정→일반→키보드→받아쓰기 켜기] 후 [🔓 마이크 권한 깨우기]를 누르거나 키보드 🎤를 쓰세요.`
          : `⚠️ 마이크 권한이 거부되었습니다(${code}). 아래 [🔓 마이크 권한 깨우기]를 눌러 허용해 주세요.`;
        showMicDiag(iosHint);
        showNotice(
          "Vui lòng cho phép quyền micro (hoặc dùng micro 🎤 trên bàn phím ⌨️).",
          isIosDevice()
            ? "아이폰 [설정 → Safari → 마이크 허용]과 [키보드 받아쓰기]를 켜거나, 아래 입력창의 키보드 🎤 버튼으로 말하세요."
            : "마이크 권한이 거부되었습니다. 브라우저 설정에서 허용하거나 아래 키보드 🎤 버튼으로 말하세요.",
          "warn"
        );
      } else if (code === "unsupported") {
        showMicDiag("⚠️ 이 브라우저는 웹 마이크를 지원하지 않습니다. 아래 [⌨️ 키보드 🎤로 말하기]를 눌러 바로 대화하세요!");
        showNotice(
          "Trình duyệt chưa hỗ trợ micro. Hãy dùng Safari/Chrome hoặc micro 🎤 bàn phím ⌨️.",
          "이 브라우저는 웹 음성인식을 지원하지 않습니다. Safari/Chrome 또는 아래 키보드 🎤 버튼으로 말하세요.",
          "warn"
        );
        $("text-input-bar").classList.remove("hidden");
      } else if (code === "no-start" || code === "audio-capture" || code === "start-failed") {
        appState.consecutiveSttFails += 1;
        $("text-input-bar").classList.remove("hidden");
        showMicDiag(
          isIosDevice()
            ? `⚠️ Safari 마이크가 열리지 않았어요(${code}). [🔓 마이크 권한 깨우기] 누른 뒤 다시 탭하거나, [⌨️ 키보드 🎤]로 말하세요! (소리 안 들리면 측면 무음 스위치 해제)`
            : `⚠️ 마이크가 열리지 않았어요(${code}). [🔓 마이크 권한 깨우기] 또는 [⌨️ 키보드 🎤]를 이용해 주세요.`
        );
        showNotice(
          "Micro chưa mở được. Hãy bấm lại 1 lần nữa hoặc dùng nút 🎤 trên bàn phím bên dưới!",
          `마이크가 바로 켜지지 않았어요(${code}). 아래 [🔓 마이크 권한 깨우기] 후 다시 눌러보세요!`,
          "warn"
        );
      } else if (code === "network") {
        showNotice(
          "Kết nối mạng bị gián đoạn.",
          "네트워크 연결이 잠시 끊겼어요. 확인 후 다시 시도해 주세요.",
          "warn"
        );
      } else {
        // no-speech / language-not-supported 등
        appState.consecutiveSttFails += 1;
        if (appState.consecutiveSttFails >= 2) {
          $("text-input-bar").classList.remove("hidden");
          showMicDiag(`⚠️ 목소리가 계속 인식되지 않았어요(${code}). [🔓 마이크 권한 깨우기] 또는 [⌨️ 키보드 🎤로 말하기]를 써보세요!`);
          showNotice(
            "Chưa nghe rõ giọng bạn. Bạn có thể bấm ô nhập bên dưới rồi dùng nút 🎤 bàn phím nhé!",
            `목소리가 잘 안 들렸어요(${code}). 아래 입력창을 눌러 키보드 🎤(받아쓰기)로 말하면 100% 됩니다!`,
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
    three: teacher3d ? teacher3d.getDebugInfo() : null,
  });

  $("btn-end-call").addEventListener("click", endCall);
  $("btn-back-home").addEventListener("click", endCall);

  $("btn-listen").addEventListener("click", () => {
    const latest = getLatestTeacherMessage();
    if (latest) speakTeacherText(latest.target, false);
  });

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

    if (recognizer && recognizer.isActive && recognizer.isActive()) {
      recognizer.stop();
      return;
    }

    const synthActuallySpeaking =
      "speechSynthesis" in window &&
      Boolean(window.speechSynthesis.speaking || window.speechSynthesis.pending);

    // ★ iOS에서 실제로 TTS 소리가 재생 중이면 1번째 탭은 음성만 깔끔히 정지(오디오 충돌 방지),
    //   이미 소리가 끝났는데 onend만 안 온 경우엔 막지 않고 바로 동기 rec.start() 실행!
    if (isIosDevice() && synthActuallySpeaking) {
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

    if (isIosStandalonePwa() || isIosNonSafari() || !isSttSupported()) {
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

    if (!recognizer) return;

    // ★ CRITICAL (iPhone Safari + Galaxy Chrome/Samsung Internet):
    // setTimeout 없이 반드시 사용자 클릭 스택 안에서 100% 동기로 rec.start()를 호출해야
    // 모바일 OS가 마이크 권한/활성화 제스처를 차단하지 않고 즉시 마이크를 켭니다!
    const dirCfg = getDirectionConfig();
    recognizer.start(dirCfg.targetLang);
  });

  $("btn-keyboard").addEventListener("click", () => {
    const bar = $("text-input-bar");
    bar.classList.toggle("hidden");
    if (!bar.classList.contains("hidden")) $("text-input").focus();
  });

  if ($("btn-mic-unlock")) {
    $("btn-mic-unlock").addEventListener("click", async () => {
      stopSpeech();
      showMicDiag("🔄 마이크 권한·오디오 세션 깨우는 중...");
      const res = await requestMicPermissionOnly();
      if (res.ok) {
        showMicDiag("✅ 마이크 권한·세션 준비 완료! 이제 아래 초록색 🎤 버튼을 눌러 말씀하세요.");
      } else {
        showMicDiag(`⚠️ 권한 거부됨(${res.reason}). 아이폰 [설정→Safari→마이크 허용]을 켜거나 오른쪽 [⌨️ 키보드 🎤]로 말하세요.`);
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
  buildLevelControls();
  buildSpeedControls();
  initRecognizer();
  bindEvents();

  try {
    const res = await fetch(APP_CONFIG.topicsUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    appState.topics = Array.isArray(data.topics) ? data.topics : [];
  } catch (_e) {
    appState.topics = [];
  }

  applyDirection(loadSavedDirectionId());
  updateProxyBadge();
}

init();
