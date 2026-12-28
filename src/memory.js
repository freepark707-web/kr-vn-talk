// ============================================================================
// 🧠 src/memory.js — 로컬 전용 학습 메모리 (약점 단어 · 반복 오류 · 최근 주제)
// ★ 프라이버시: 서버 저장/전송 0% — 오직 이 기기의 localStorage에만 누적됩니다.
// ★ 추가 LLM 호출 0% — 선생님 응답에 붙은 숨은 <<MEM>>...<<END>> 태그를 파싱·제거.
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js";
import { romanizeKorean } from "./romanize.js";

function escapeRegExp(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function createEmptyProfile(defaultLevel = APP_CONFIG.levels.defaultId) {
  return {
    weakItems: [],     // [{ item, ko, vi, count, lastSeen }]
    errorPatterns: [], // [{ pattern, count, lastSeen }]
    recentTopics: [],  // [{ id, labelKo, labelVi, lastSeen }]
    learnedWords: [],  // [{ word, vi, count, lastSeen }]
    level: defaultLevel,
    updatedAt: null,
  };
}

export function loadMemoryProfile() {
  const key = APP_CONFIG.memory.storageKey;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return createEmptyProfile();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return createEmptyProfile();
    return {
      weakItems: Array.isArray(parsed.weakItems) ? parsed.weakItems : [],
      errorPatterns: Array.isArray(parsed.errorPatterns) ? parsed.errorPatterns : [],
      recentTopics: Array.isArray(parsed.recentTopics) ? parsed.recentTopics : [],
      learnedWords: Array.isArray(parsed.learnedWords) ? parsed.learnedWords : [],
      level: parsed.level || APP_CONFIG.levels.defaultId,
      updatedAt: parsed.updatedAt || null,
    };
  } catch (_e) {
    return createEmptyProfile();
  }
}

export function saveMemoryProfile(profile) {
  const key = APP_CONFIG.memory.storageKey;
  try {
    const next = {
      ...profile,
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem(key, JSON.stringify(next));
    return next;
  } catch (_e) {
    return profile;
  }
}

export function clearMemoryProfile(currentLevelId) {
  const key = APP_CONFIG.memory.storageKey;
  try {
    localStorage.removeItem(key);
  } catch (_e) {
    /* ignore */
  }
  return createEmptyProfile(currentLevelId || APP_CONFIG.levels.defaultId);
}

// 화면/TTS로 숨은 메모리 태그가 절대 새어나오지 않도록 완전 제거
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

// 원문에서 <<MEM>>{...}<<END>> 추출 + 태그가 제거된 본문 반환 (파싱 실패해도 크래시 0%)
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
    // "단어:편의점" 또는 "편의점 (cửa hàng tiện lợi)" 형태 파싱 지원
    const prefixCleaned = clean.replace(/^(단어|표현|문법|어미|조사)\s*:\s*/i, "").trim();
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
      : stripMemoryTags((entry && (entry.ko || entry.word)) || "").trim();
  const vi =
    entry && typeof entry === "object" ? stripMemoryTags(entry.vi || "").trim() : "";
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

export function recordTopicVisit(topic, levelId) {
  const profile = loadMemoryProfile();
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
  return saveMemoryProfile(profile);
}

// 대화 1턴이 끝날 때 숨은 <<MEM>> 태그 + 교정(correction) 정보를 로컬 프로필에 누적
export function recordTurnMemory({ memPayload, correction, topic, levelId }) {
  const profile = loadMemoryProfile();
  const nowIso = new Date().toISOString();
  if (levelId) profile.level = levelId;

  let addedWeakFromTag = false;
  if (memPayload && typeof memPayload === "object") {
    const weakList = Array.isArray(memPayload.weak) ? memPayload.weak : [];
    weakList.forEach((entry) => {
      const text = typeof entry === "string" ? entry : (entry && (entry.item || entry.ko)) || "";
      if (/^(어미|조사|문법|시제|패턴)/.test(String(text).trim())) {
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

  // 보조 캡처: 태그에 약점이 빠져도 선생님이 교정(correction)해 준 표현이 있으면 자동 누적
  if (!addedWeakFromTag && correction && correction.natural) {
    upsertWeakItem(
      profile.weakItems,
      {
        item: correction.natural,
        ko: correction.natural,
        vi: correction.tip_vi || "",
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

  // 자주 틀린 항목이 위로 오도록 정렬 (count DESC -> lastSeen DESC)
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

  return saveMemoryProfile(profile);
}

// 시스템 프롬프트 주입용 요약 블록 (쌓인 약점이 없으면 빈 문자열)
export function buildMemoryPromptBlock(profile) {
  if (!profile) return "";
  const cfg = APP_CONFIG.memory;
  const topWeak = (profile.weakItems || []).slice(0, cfg.promptTopWeakCount);
  const topPatterns = (profile.errorPatterns || []).slice(0, cfg.promptTopPatternCount);
  const recent = (profile.recentTopics || []).slice(0, 3);

  if (!topWeak.length && !topPatterns.length) return "";

  const lines = [
    "[학습자 누적 메모리 — 대화 중 자연스럽게 1개 정도 복습을 유도하세요 (억지스럽지 않게)]:",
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
    "- 활용법: 대화 흐름에 맞을 때 '지난번에 ~ 표현을 연습했었죠? 오늘 한번 써 볼까요?'처럼 가볍게 격려하며 복습 기회를 주세요."
  );
  return lines.join("\n");
}

// 대화 시작 인사말에 가장 자주 틀린 약점 1개를 가볍고 자연스럽게 반영
export function buildOpeningWithMemory(topic, profile) {
  const base = topic && topic.opening ? topic.opening : { ko: "안녕하세요!", roman: "an-nyeong-ha-se-yo!", vi: "Xin chào!" };
  if (
    !APP_CONFIG.memory.greetingMentionEnabled ||
    !profile ||
    !Array.isArray(profile.weakItems) ||
    !profile.weakItems.length
  ) {
    return {
      ko: base.ko,
      roman: base.roman || romanizeKorean(base.ko),
      vi: base.vi,
    };
  }

  const top = profile.weakItems[0];
  const targetExpr = String(top.ko || top.item || "").trim();
  if (!targetExpr || targetExpr.length > 26) {
    return {
      ko: base.ko,
      roman: base.roman || romanizeKorean(base.ko),
      vi: base.vi,
    };
  }

  const ko = `안녕하세요! 지난번에 '${targetExpr}' 표현을 연습했었죠? 오늘 편하게 한번 써 볼까요?`;
  const vi = `Xin chào! Lần trước bạn đã luyện '${targetExpr}' đúng không? Hôm nay thử dùng thoải mái nhé!`;
  const roman = romanizeKorean(ko);

  return { ko, roman, vi };
}
