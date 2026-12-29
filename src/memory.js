// ============================================================================
// 🧠 src/memory.js — 방향별 로컬 전용 학습 메모리 (베→한 / 한→베 완전 분리)
// ★ 프라이버시: 서버 저장/전송 0% — 오직 이 기기의 localStorage에만 누적됩니다.
// ★ 추가 LLM 호출 0% — 선생님 응답에 붙은 숨은 <<MEM>>...<<END>> 태그를 파싱·제거.
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js?v=19.0.0";
import { romanizeKorean } from "./romanize.js?v=19.0.0";
import { viPhraseToHanoiHangul } from "./viet_tone.js?v=19.0.0";

function escapeRegExp(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getStorageKey(directionId = "vi_to_ko") {
  const dirs = APP_CONFIG.directions && APP_CONFIG.directions.items;
  if (dirs && dirs[directionId] && dirs[directionId].memoryStorageKey) {
    return dirs[directionId].memoryStorageKey;
  }
  return APP_CONFIG.memory.storageKey;
}

function createEmptyProfile(defaultLevel = APP_CONFIG.levels.defaultId, directionId = "vi_to_ko") {
  return {
    direction: directionId,
    weakItems: [],     // [{ item, ko, vi, count, lastSeen }]
    errorPatterns: [], // [{ pattern, count, lastSeen }]
    recentTopics: [],  // [{ id, labelKo, labelVi, lastSeen }]
    learnedWords: [],  // [{ word, vi, count, lastSeen }]
    level: defaultLevel,
    updatedAt: null,
  };
}

export function loadMemoryProfile(directionId = "vi_to_ko") {
  const key = getStorageKey(directionId);
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return createEmptyProfile(APP_CONFIG.levels.defaultId, directionId);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return createEmptyProfile(APP_CONFIG.levels.defaultId, directionId);
    }
    return {
      direction: directionId,
      weakItems: Array.isArray(parsed.weakItems) ? parsed.weakItems : [],
      errorPatterns: Array.isArray(parsed.errorPatterns) ? parsed.errorPatterns : [],
      recentTopics: Array.isArray(parsed.recentTopics) ? parsed.recentTopics : [],
      learnedWords: Array.isArray(parsed.learnedWords) ? parsed.learnedWords : [],
      level: parsed.level || APP_CONFIG.levels.defaultId,
      updatedAt: parsed.updatedAt || null,
    };
  } catch (_e) {
    return createEmptyProfile(APP_CONFIG.levels.defaultId, directionId);
  }
}

export function saveMemoryProfile(profile, directionId = "vi_to_ko") {
  const key = getStorageKey(directionId);
  try {
    const next = {
      ...profile,
      direction: directionId,
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem(key, JSON.stringify(next));
    return next;
  } catch (_e) {
    return profile;
  }
}

export function clearMemoryProfile(currentLevelId, directionId = "vi_to_ko") {
  const key = getStorageKey(directionId);
  try {
    localStorage.removeItem(key);
  } catch (_e) {
    /* ignore */
  }
  return createEmptyProfile(currentLevelId || APP_CONFIG.levels.defaultId, directionId);
}

export function stripMemoryTags(text) {
  const s = String(text || "");
  if (!s) return "";
  const start = escapeRegExp(APP_CONFIG.memory.tagStart);
  const end = escapeRegExp(APP_CONFIG.memory.tagEnd);
  return s
    .replace(new RegExp(`${start}[\\s\\S]*?${end}`, "gi"), "")
    .replace(new RegExp(`${start}[\\s\\S]*$`, "gi"), "")
    .replace(new RegExp(end, "gi"), "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function extractMemoryFromRaw(rawText) {
  const raw = String(rawText || "");
  const start = escapeRegExp(APP_CONFIG.memory.tagStart);
  const end = escapeRegExp(APP_CONFIG.memory.tagEnd);
  const regex = new RegExp(`${start}([\\s\\S]*?)${end}`, "i");
  const match = raw.match(regex);
  const cleanText = stripMemoryTags(raw);

  if (!match || !match[1]) {
    return { cleanText, memPayload: null };
  }

  let memPayload = null;
  try {
    const candidate = match[1]
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === "object") {
      memPayload = parsed;
    }
  } catch (_e) {
    memPayload = null;
  }

  return { cleanText, memPayload };
}

function normalizeKey(str) {
  return String(str || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function upsertWeakItem(list, entry, nowIso) {
  let item = "";
  let ko = "";
  let vi = "";

  if (typeof entry === "string") {
    const clean = stripMemoryTags(entry).trim();
    if (!clean) return;
    const prefixCleaned = clean.replace(/^(단어|표현|문법|어미|조사|성조|발음)\s*:\s*/i, "").trim();
    const parenMatch = prefixCleaned.match(/^(.+?)\s*\(([^)]+)\)$/);
    if (parenMatch) {
      ko = parenMatch[1].trim();
      vi = parenMatch[2].trim();
      item = clean;
    } else {
      item = clean;
      ko = prefixCleaned;
    }
  } else if (entry && typeof entry === "object") {
    ko = stripMemoryTags(entry.ko || entry.item || "").trim();
    item = stripMemoryTags(entry.item || ko).trim();
    vi = stripMemoryTags(entry.vi || "").trim();
  }

  if (!item && !ko) return;
  const targetKey = normalizeKey(ko || item);
  const existing = list.find((w) => normalizeKey(w.ko || w.item) === targetKey);
  if (existing) {
    existing.count = (existing.count || 1) + 1;
    existing.lastSeen = nowIso;
    if (vi && !existing.vi) existing.vi = vi;
    if (ko && !existing.ko) existing.ko = ko;
  } else {
    list.push({
      item: item || ko,
      ko: ko || item,
      vi,
      count: 1,
      lastSeen: nowIso,
    });
  }
}

function upsertErrorPattern(list, patternText, nowIso) {
  const clean = stripMemoryTags(patternText).trim();
  if (!clean) return;
  const key = normalizeKey(clean);
  const existing = list.find((p) => normalizeKey(p.pattern) === key);
  if (existing) {
    existing.count = (existing.count || 1) + 1;
    existing.lastSeen = nowIso;
  } else {
    list.push({ pattern: clean, count: 1, lastSeen: nowIso });
  }
}

function upsertLearnedWord(list, entry, nowIso) {
  const word =
    typeof entry === "string"
      ? stripMemoryTags(entry).trim()
      : stripMemoryTags((entry && (entry.ko || entry.vi || entry.word)) || "").trim();
  const vi =
    entry && typeof entry === "object" ? stripMemoryTags(entry.vi || entry.meaning || "").trim() : "";
  if (!word) return;
  const key = normalizeKey(word);
  const existing = list.find((w) => normalizeKey(w.word) === key);
  if (existing) {
    existing.count = (existing.count || 1) + 1;
    existing.lastSeen = nowIso;
    if (vi && !existing.vi) existing.vi = vi;
  } else {
    list.push({ word, vi, count: 1, lastSeen: nowIso });
  }
}

export function recordTopicVisit(topic, levelId, directionId = "vi_to_ko") {
  const profile = loadMemoryProfile(directionId);
  const nowIso = new Date().toISOString();
  if (levelId) profile.level = levelId;
  if (topic && topic.id) {
    profile.recentTopics = profile.recentTopics.filter((t) => t.id !== topic.id);
    profile.recentTopics.unshift({
      id: topic.id,
      labelKo: topic.category_ko || topic.id,
      labelVi: topic.category_vi || "",
      lastSeen: nowIso,
    });
    profile.recentTopics = profile.recentTopics.slice(0, APP_CONFIG.memory.maxRecentTopics);
  }
  return saveMemoryProfile(profile, directionId);
}

export function recordTurnMemory({ memPayload, correction, topic, levelId, directionId = "vi_to_ko" }) {
  const profile = loadMemoryProfile(directionId);
  const nowIso = new Date().toISOString();
  if (levelId) profile.level = levelId;

  let addedWeakFromTag = false;
  if (memPayload && typeof memPayload === "object") {
    const weakList = Array.isArray(memPayload.weak) ? memPayload.weak : [];
    weakList.forEach((entry) => {
      const text = typeof entry === "string" ? entry : (entry && (entry.item || entry.ko)) || "";
      if (/^(어미|조사|문법|시제|패턴|성조)/.test(String(text).trim())) {
        upsertErrorPattern(profile.errorPatterns, text, nowIso);
      } else {
        upsertWeakItem(profile.weakItems, entry, nowIso);
        addedWeakFromTag = true;
      }
    });

    const patterns = Array.isArray(memPayload.patterns)
      ? memPayload.patterns
      : Array.isArray(memPayload.errorPatterns)
      ? memPayload.errorPatterns
      : [];
    patterns.forEach((p) => upsertErrorPattern(profile.errorPatterns, p, nowIso));

    const learned = Array.isArray(memPayload.learned) ? memPayload.learned : [];
    learned.forEach((w) => upsertLearnedWord(profile.learnedWords, w, nowIso));

    if (typeof memPayload.topic === "string" && memPayload.topic.trim()) {
      const topicName = stripMemoryTags(memPayload.topic).trim();
      const id = topic && topic.id ? topic.id : `tag_${normalizeKey(topicName)}`;
      profile.recentTopics = profile.recentTopics.filter((t) => t.id !== id);
      profile.recentTopics.unshift({
        id,
        labelKo: topicName,
        labelVi: (topic && topic.category_vi) || "",
        lastSeen: nowIso,
      });
    }
  }

  if (!addedWeakFromTag && correction && correction.natural) {
    upsertWeakItem(
      profile.weakItems,
      {
        item: correction.natural,
        ko: correction.natural,
        vi: correction.tip || correction.tip_vi || correction.tip_ko || "",
      },
      nowIso
    );
  }

  if (topic && topic.id && !profile.recentTopics.some((t) => t.id === topic.id)) {
    profile.recentTopics.unshift({
      id: topic.id,
      labelKo: topic.category_ko || topic.id,
      labelVi: topic.category_vi || "",
      lastSeen: nowIso,
    });
  }

  const sortByFreq = (a, b) =>
    (b.count || 0) - (a.count || 0) ||
    String(b.lastSeen || "").localeCompare(String(a.lastSeen || ""));

  profile.weakItems.sort(sortByFreq);
  profile.errorPatterns.sort(sortByFreq);
  profile.learnedWords.sort(sortByFreq);

  profile.weakItems = profile.weakItems.slice(0, APP_CONFIG.memory.maxWeakItems);
  profile.errorPatterns = profile.errorPatterns.slice(0, APP_CONFIG.memory.maxErrorPatterns);
  profile.recentTopics = profile.recentTopics.slice(0, APP_CONFIG.memory.maxRecentTopics);
  profile.learnedWords = profile.learnedWords.slice(0, APP_CONFIG.memory.maxLearnedWords);

  return saveMemoryProfile(profile, directionId);
}

export function buildMemoryPromptBlock(profile, directionId = "vi_to_ko") {
  if (!profile) return "";
  const cfg = APP_CONFIG.memory;
  const topWeak = (profile.weakItems || []).slice(0, cfg.promptTopWeakCount);
  const topPatterns = (profile.errorPatterns || []).slice(0, cfg.promptTopPatternCount);
  const recent = (profile.recentTopics || []).slice(0, 3);

  if (!topWeak.length && !topPatterns.length) return "";

  const lines = [
    `[학습자 누적 메모리 (${directionId === "ko_to_vi" ? "한→베" : "베→한"}) — 대화 중 자연스럽게 1개 정도 복습을 유도하세요]:`,
  ];
  if (topWeak.length) {
    const formatted = topWeak
      .map((w) => `'${w.ko || w.item}'(${w.count}회${w.vi ? `, ${w.vi}` : ""})`)
      .join(", ");
    lines.push(`- 자주 어려워한 표현/단어: ${formatted}`);
  }
  if (topPatterns.length) {
    const formatted = topPatterns.map((p) => `${p.pattern}(${p.count}회)`).join(", ");
    lines.push(`- 반복 오류 패턴: ${formatted}`);
  }
  if (recent.length) {
    lines.push(`- 최근 다룬 주제: ${recent.map((r) => r.labelKo).join(", ")}`);
  }
  lines.push(
    directionId === "ko_to_vi"
      ? "- 활용법: 대화 흐름에 맞을 때 지난번에 어려워한 베트남어 표현이나 성조를 부드럽게 다시 써 보게 격려하세요."
      : "- 활용법: 대화 흐름에 맞을 때 '지난번에 ~ 표현을 연습했었죠? 오늘 한번 써 볼까요?'처럼 가볍게 격려하며 복습 기회를 주세요."
  );
  return lines.join("\n");
}

export function buildOpeningWithMemory(topic, profile, directionId = "vi_to_ko") {
  const isKoToVi = directionId === "ko_to_vi";

  if (isKoToVi) {
    const base = (topic && topic.opening_ko_to_vi) || {
      vi: "Xin chào! Hôm nay bạn có khỏe không?",
      vi_pron_ko: "신 짜오! 홈 나이 반 꼬 코에 콩?",
      ko: "안녕하세요! 오늘 잘 지내요?",
    };
    if (
      !APP_CONFIG.memory.greetingMentionEnabled ||
      !profile ||
      !Array.isArray(profile.weakItems) ||
      !profile.weakItems.length
    ) {
      return {
        target: base.vi,
        pron: base.vi_pron_ko || viPhraseToHanoiHangul(base.vi),
        translation: base.ko,
      };
    }
    const top = profile.weakItems[0];
    const expr = String(top.ko || top.item || "").trim();
    if (!expr || expr.length > 28) {
      return {
        target: base.vi,
        pron: base.vi_pron_ko || viPhraseToHanoiHangul(base.vi),
        translation: base.ko,
      };
    }
    const vi = `Xin chào! Lần trước bạn đã luyện '${expr}' đúng không? Hôm nay thử nói lại nhé!`;
    const ko = `안녕하세요! 지난번에 '${expr}' 표현을 연습했죠? 오늘 편하게 한번 다시 말해 볼까요?`;
    return {
      target: vi,
      pron: viPhraseToHanoiHangul(vi),
      translation: ko,
    };
  }

  // vi_to_ko (기존 지연 선생님)
  const base = (topic && topic.opening) || {
    ko: "안녕하세요!",
    roman: "an-nyeong-ha-se-yo!",
    vi: "Xin chào!",
  };
  if (
    !APP_CONFIG.memory.greetingMentionEnabled ||
    !profile ||
    !Array.isArray(profile.weakItems) ||
    !profile.weakItems.length
  ) {
    return {
      target: base.ko,
      pron: base.roman || romanizeKorean(base.ko),
      translation: base.vi,
    };
  }

  const top = profile.weakItems[0];
  const targetExpr = String(top.ko || top.item || "").trim();
  if (!targetExpr || targetExpr.length > 26) {
    return {
      target: base.ko,
      pron: base.roman || romanizeKorean(base.ko),
      translation: base.vi,
    };
  }

  const ko = `안녕하세요! 지난번에 '${targetExpr}' 표현을 연습했었죠? 오늘 편하게 한번 써 볼까요?`;
  const vi = `Xin chào! Lần trước bạn đã luyện '${targetExpr}' đúng không? Hôm nay thử dùng thoải mái nhé!`;
  return {
    target: ko,
    pron: romanizeKorean(ko),
    translation: vi,
  };
}
