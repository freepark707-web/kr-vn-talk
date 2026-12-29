// ============================================================================
// 🧠 src/llm.js — Cloudflare Workers 프록시 경유 양방향 AI 대화 클라이언트
// ★ 키 보안: 프론트엔드에는 API 키가 절대 존재하지 않습니다.
// ★ 베→한(vi_to_ko) / 한→베(ko_to_vi) 양방향 JSON 응답 정규화 + <<MEM>> 완전 제거.
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js?v=20.0.0";
import { romanizeKorean } from "./romanize.js?v=20.0.0";
import { viPhraseToHanoiHangul } from "./viet_tone.js?v=20.0.0";
import { attachKoParticle, fixKoreanParticles } from "./ko_grammar.js?v=20.0.0";
import { stripAllEmojis } from "./tts.js?v=20.0.0";
import {
  buildMemoryPromptBlock,
  extractMemoryFromRaw,
  stripMemoryTags,
} from "./memory.js?v=20.0.0";

export function getActiveProxyUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = (params.get("proxy") || "").trim();
    if (fromQuery && /^https?:\/\//i.test(fromQuery)) return fromQuery;
  } catch (_e) { /* ignore */ }
  try {
    const saved = (localStorage.getItem(APP_CONFIG.ui.proxyStorageKey) || "").trim();
    if (saved && /^https?:\/\//i.test(saved)) return saved;
  } catch (_e) { /* ignore */ }
  return String(APP_CONFIG.proxy.url || "").trim();
}

export function saveProxyUrl(url) {
  const clean = String(url || "").trim();
  try {
    if (!clean) localStorage.removeItem(APP_CONFIG.ui.proxyStorageKey);
    else localStorage.setItem(APP_CONFIG.ui.proxyStorageKey, clean);
  } catch (_e) { /* ignore */ }
}

function normalizeCorrection(rawCorr, directionId = "vi_to_ko") {
  if (!rawCorr) return null;
  const fixKo = (s) => fixKoreanParticles(stripMemoryTags(s || ""));
  if (typeof rawCorr === "object") {
    const orig = stripMemoryTags(rawCorr.original || "");
    const rawNat = stripMemoryTags(rawCorr.natural || "");
    const nat = directionId === "vi_to_ko" ? fixKoreanParticles(rawNat) : rawNat;
    const tipVi = stripMemoryTags(rawCorr.tip_vi || "");
    const tipKo = fixKo(rawCorr.tip_ko || "");
    const rawTip = stripMemoryTags(rawCorr.tip_ko || rawCorr.tip_vi || rawCorr.tip || "");
    const tip = directionId === "ko_to_vi" ? fixKoreanParticles(rawTip) : rawTip;
    if (nat || tip) {
      return { original: orig, natural: nat, tip, tip_vi: tipVi, tip_ko: tipKo };
    }
  } else if (typeof rawCorr === "string" && stripMemoryTags(rawCorr)) {
    const rawS = stripMemoryTags(rawCorr);
    const s = directionId === "vi_to_ko" ? fixKoreanParticles(rawS) : rawS;
    return { original: "", natural: s, tip: "", tip_vi: "", tip_ko: "" };
  }
  return null;
}

function normalizeCompare(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9가-힣\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function computeSentenceOverlap(spoken, expected) {
  const a = normalizeCompare(spoken);
  const b = normalizeCompare(expected);
  if (!a || !b) return 0;
  if (a === b || a.includes(b) || b.includes(a)) return 1;

  const isKoreanExpected = /[가-힣]/.test(b);
  const aToks = a.split(" ").filter(Boolean);
  const bToks = b.split(" ").filter(Boolean);
  let tokHit = 0;
  for (const bt of bToks) {
    if (
      aToks.some((at) =>
        isKoreanExpected
          ? at === bt || (bt.length >= 2 && (at.includes(bt) || bt.includes(at)))
          : at === bt
      )
    ) {
      tokHit += 1;
    }
  }
  const tokScore = bToks.length ? tokHit / Math.max(bToks.length, Math.min(aToks.length, bToks.length + 2)) : 0;

  // 라틴/베트남어 문장은 알파벳 단위 겹침(a,o,i,t,n)이 허위 매칭을 유발하므로 단어(음절) 일치율만 사용!
  if (!isKoreanExpected) {
    return Number(tokScore.toFixed(2));
  }

  // 한국어는 띄어쓰기 차이를 보정하기 위해 한글 2-gram(연속 2음절) 겹침만 보조로 사용
  const aCompact = a.replace(/\s+/g, "");
  const bCompact = b.replace(/\s+/g, "");
  if (bCompact.length < 2 || aCompact.length < 2) return Number(tokScore.toFixed(2));
  const aBigrams = new Set();
  for (let i = 0; i < aCompact.length - 1; i += 1) aBigrams.add(aCompact.slice(i, i + 2));
  let bgHit = 0;
  const totalBg = bCompact.length - 1;
  for (let i = 0; i < totalBg; i += 1) {
    if (aBigrams.has(bCompact.slice(i, i + 2))) bgHit += 1;
  }
  const bigramScore = totalBg > 0 ? bgHit / totalBg : 0;
  return Number(Math.max(tokScore, bigramScore).toFixed(2));
}

export function assessLearnerUtterance(
  text,
  { directionId = "vi_to_ko", expectedSentence = "", expectedTurnLang = "target" } = {}
) {
  const s = String(text || "").trim();
  const koCount = (s.match(/[가-힣]/g) || []).length;
  const viCount = (s.match(/[A-Za-zÀ-ỹđĐ]/g) || []).length;
  const totalLetters = koCount + viCount;

  // 글자 자체가 거의 없거나 의미 없는 노이즈(단일 자모/기호/반복 문자) 감지
  const isNoisy =
    totalLetters === 0 ||
    (totalLetters === 1 && !/^(네|응|예|야|오|아|어|ừ|à|ơ|ạ)$/i.test(s)) ||
    /^(.)\1{4,}$/.test(s.replace(/\s+/g, ""));

  if (isNoisy) {
    return {
      spokenLang: "unclear",
      inputKind: "unclear",
      alignment: "unclear_or_garbled",
      matchRatio: 0,
      koCount,
      viCount,
    };
  }

  let spokenLang = "ko";
  if (koCount > 0 && viCount > 0) {
    const ratio = Math.min(koCount, viCount) / Math.max(koCount, viCount);
    spokenLang = ratio >= 0.35 ? "mixed" : koCount >= viCount ? "ko" : "vi";
  } else {
    spokenLang = koCount >= viCount ? "ko" : "vi";
  }

  let inputKind = "target";
  if (spokenLang === "mixed") {
    inputKind = "mixed";
  } else if (directionId === "ko_to_vi") {
    inputKind = spokenLang === "ko" ? "native" : "target";
  } else {
    inputKind = spokenLang === "vi" ? "native" : "target";
  }

  const matchRatio = expectedSentence ? computeSentenceOverlap(s, expectedSentence) : 0;

  // ★ 호기심 기반(Pull) 의도 분류: 번역질문 / 자유수다 / 타겟시도 / 불명확
  const looksLikeTranslationAsk =
    /(뭐\s*예?요|뭐\s*에?요|어떻게\s*말|어떻게\s*해|알려\s*줘|알려\s*주|무슨\s*뜻|뜻이\s*뭐|한국어\s*로|한국말\s*로|베트남어\s*로|nói\s*sao|nói\s*thế\s*nào|tiếng\s*hàn|tiếng\s*việt|nghĩa\s*là\s*gì|là\s*gì\s*(ạ|nhỉ|cô|\?)|dịch\s*sang)/i.test(
      s
    );

  let intentKind = "target_attempt";
  if (looksLikeTranslationAsk) {
    intentKind = "translation_question";
  } else if (inputKind === "native" || inputKind === "mixed") {
    intentKind = "free_chat_native";
  } else {
    intentKind = "target_attempt";
  }

  let alignment = "target_free";
  if (inputKind === "native") {
    alignment = "native_input";
  } else if (expectedSentence && expectedTurnLang === "target") {
    if (matchRatio >= 0.45) alignment = "target_match";
    else if (matchRatio >= 0.34) alignment = "target_partial";
    else alignment = "target_mismatch";
  }

  return {
    spokenLang,
    inputKind,
    intentKind,
    alignment,
    matchRatio,
    koCount,
    viCount,
  };
}

function detectInputLangKind(text, directionId = "vi_to_ko") {
  const a = assessLearnerUtterance(text, { directionId });
  if (a.inputKind === "unclear") return "unknown";
  if (a.inputKind === "mixed") return "native";
  return a.inputKind;
}

function buildSpeechSegments({ coach, coachLang, target, targetLang }) {
  const segs = [];
  if (coach) segs.push({ lang: coachLang, text: coach, role: "coach" });
  if (target) segs.push({ lang: targetLang, text: target, role: "target" });
  return segs;
}

function normalizeTeacherReply(rawObj, directionId = "vi_to_ko", fallbackText = "") {
  const isKoToVi = directionId === "ko_to_vi";
  const rawCorr = normalizeCorrection(rawObj && rawObj.correction, directionId);
  const correction = rawCorr
    ? {
        ...rawCorr,
        original: stripAllEmojis(rawCorr.original || ""),
        natural: stripAllEmojis(rawCorr.natural || ""),
        tip_vi: rawCorr.tip_vi ? stripAllEmojis(rawCorr.tip_vi) : rawCorr.tip_vi,
        tip_ko: rawCorr.tip_ko ? stripAllEmojis(rawCorr.tip_ko) : rawCorr.tip_ko,
      }
    : null;
  // ★ 화면 + TTS 어디에도 이모지가 절대 나오지 않도록 100% 제거!
  const rawCoach = stripAllEmojis(
    stripMemoryTags((rawObj && (rawObj.coach || rawObj.explanation || rawObj.feedback)) || "")
  );
  const nextTurnExpect =
    rawObj && (rawObj.next_turn_expect === "native" || rawObj.next_turn_expect === "target")
      ? rawObj.next_turn_expect
      : "target";

  if (isKoToVi) {
    const target = stripAllEmojis(stripMemoryTags((rawObj && rawObj.vi) || fallbackText || ""));
    // ★ 한국어 뜻/코칭에도 받침 조사 규칙 후처리 검증 + 이모지 100% 제거
    const translation = stripAllEmojis(fixKoreanParticles(stripMemoryTags((rawObj && rawObj.ko) || "")));
    const rawPron = stripAllEmojis(stripMemoryTags((rawObj && (rawObj.vi_pron_ko || rawObj.pron)) || ""));
    // ★ kr-vn-tutor 북부 하노이 음차 엔진 우선 사용(라틴 문자 섞임/오표기 방지 + 6성조 칩과 100% 일관성 유지)
    const hanoiPron = viPhraseToHanoiHangul(target);
    const hasLatin = /[A-Za-zÀ-ỹđĐ]/.test(rawPron);
    const isPlaceholder = !rawPron || hasLatin || /하노이\s*북부\s*기준|한글\s*음차/i.test(rawPron);
    const pron = hanoiPron || (isPlaceholder ? "" : rawPron);
    const coach = stripAllEmojis(fixKoreanParticles(rawCoach || ""));
    const speechSegments = buildSpeechSegments({
      coach,
      coachLang: "ko-KR",
      target,
      targetLang: "vi-VN",
    });
    return {
      direction: "ko_to_vi",
      coach,
      coachLang: "ko-KR",
      targetLang: "vi-VN",
      target,
      translation,
      pron,
      vi: target,
      ko: translation,
      vi_pron_ko: pron,
      nextTurnExpect,
      speechSegments,
      correction,
    };
  }

  // vi_to_ko (지연 선생님: 설명=베트남어, 연습=한국어)
  // ★ 생성 후 한국어 조사(은/는·이/가·을/를·와/과) 받침 규칙 1단 후처리 검증 + 이모지 100% 제거!
  const target = stripAllEmojis(fixKoreanParticles(stripMemoryTags((rawObj && rawObj.ko) || fallbackText || "")));
  const translation = stripAllEmojis(stripMemoryTags((rawObj && rawObj.vi) || ""));
  const rawRoman = stripAllEmojis(stripMemoryTags((rawObj && rawObj.roman) || ""));
  const isPlaceholder = !rawRoman || /eum-jeol-da-ni|lo-ma-ja|로마자|음절/i.test(rawRoman);
  const pron = isPlaceholder ? romanizeKorean(target) : rawRoman;
  const coach = stripAllEmojis(rawCoach || "");
  const speechSegments = buildSpeechSegments({
    coach,
    coachLang: "vi-VN",
    target,
    targetLang: "ko-KR",
  });

  return {
    direction: "vi_to_ko",
    coach,
    coachLang: "vi-VN",
    targetLang: "ko-KR",
    target,
    translation,
    pron,
    ko: target,
    vi: translation,
    roman: pron,
    nextTurnExpect,
    speechSegments,
    correction,
  };
}

export function looksLikeRawJson(text) {
  const s = String(text || "").trim();
  if (!s) return false;
  if (/^```(?:json)?/i.test(s)) return true;
  if (/^[\[{]/.test(s)) return true;
  if (/"(coach|ko|vi|roman|vi_pron_ko|next_turn_expect|correction)"\s*:/.test(s)) return true;
  return false;
}

function unescapeJsonFragment(val) {
  return String(val || "")
    .replace(/\\n/g, " ")
    .replace(/\\r/g, " ")
    .replace(/\\t/g, " ")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\")
    .replace(/\s+/g, " ")
    .trim();
}

// ★ JSON 값 안에 이스케이프 안 된 겹따옴표(예: dùng "반가워요" nhé!)가 섞여 있을 때
//   구조적 따옴표(: , } ])만 보존하고 내부 따옴표만 안전하게 \" 로 복구!
function repairUnescapedJsonQuotes(jsonStr) {
  const s = String(jsonStr || "");
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === "\n") {
        out += "\\n";
        continue;
      }
      if (ch === "\r") {
        continue;
      }
      if (ch === '"') {
        // 다음 비공백 문자 탐색
        let j = i + 1;
        while (j < s.length && /\s/.test(s[j])) j += 1;
        const nextCh = s[j] || "";

        let isClosingQuote = false;
        if (nextCh === ":" || nextCh === "}" || nextCh === "]" || nextCh === "") {
          isClosingQuote = true;
        } else if (nextCh === ",") {
          // 쉼표 뒤에 또 다른 JSON 키("key":)나 닫는 괄호(}/])가 올 때만 진짜 닫는 따옴표!
          // (예: `dùng "반가워요", nhé` 의 쉼표 뒤는 키가 아니므로 내부 따옴표로 안전하게 이스케이프!)
          const afterComma = s.slice(j + 1);
          if (/^\s*(?:"[a-zA-Z0-9_]+"\s*:|[}\]])/.test(afterComma)) {
            isClosingQuote = true;
          }
        }

        if (isClosingQuote) {
          inString = false;
          out += '"';
        } else {
          out += '\\"';
        }
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') {
        inString = true;
      }
      out += ch;
    }
  }
  return out.replace(/,\s*([}\]])/g, "$1");
}

function extractKeyedFieldsFromBlock(block, allowedKeys) {
  const s = String(block || "");
  const keyPattern = new RegExp(`"(${allowedKeys.join("|")})"\\s*:\\s*`, "g");
  const matches = [];
  let m;
  while ((m = keyPattern.exec(s)) !== null) {
    matches.push({
      key: m[1],
      keyStart: m.index,
      valStart: m.index + m[0].length,
    });
  }
  if (!matches.length) return null;

  const out = {};
  for (let i = 0; i < matches.length; i += 1) {
    const cur = matches[i];
    const next = matches[i + 1];
    let rawSlice = s.slice(cur.valStart, next ? next.keyStart : s.length).trim();
    // 끝쪽 쉼표·닫는 중괄호 제거
    rawSlice = rawSlice.replace(/,\s*$/, "").trim();
    if (!next) {
      rawSlice = rawSlice.replace(/}\s*$/, "").trim();
    }

    if (cur.key === "correction") {
      if (/^null\b/i.test(rawSlice) || !rawSlice) {
        out.correction = null;
      } else if (rawSlice.startsWith("{")) {
        const sub = extractKeyedFieldsFromBlock(rawSlice, ["original", "natural", "tip_vi", "tip_ko", "tip"]);
        out.correction = sub || null;
      }
      continue;
    }

    if (/^null\b/i.test(rawSlice)) {
      out[cur.key] = "";
      continue;
    }
    // 문자열 필드는 반드시 따옴표(")로 시작해야 유효 추출 (깨진 중괄호/배열 쓰레기 차단!)
    if (!rawSlice.startsWith('"')) {
      continue;
    }
    rawSlice = rawSlice.slice(1);
    rawSlice = rawSlice.replace(/"\s*,?\s*}?\s*$/, "");
    out[cur.key] = unescapeJsonFragment(rawSlice);
  }
  return out;
}

export function buildSafeParseFallbackReply(directionId = "vi_to_ko") {
  if (directionId === "ko_to_vi") {
    const target = "Bạn nói lại một lần nữa nhé?";
    return normalizeTeacherReply(
      {
        coach: "앗, 방금 선생님 대답이 살짝 꼬였어요! 괜찮아요, 한 번만 다시 말씀해 주시겠어요?",
        vi: target,
        ko: "한 번만 다시 말해 주시겠어요?",
        next_turn_expect: "target",
        correction: null,
      },
      "ko_to_vi"
    );
  }
  const target = "다시 한 번 편하게 말해 볼까요?";
  return normalizeTeacherReply(
    {
      coach: "Ôi, vừa rồi câu trả lời của cô bị lỗi nhỏ một chút! Bạn thử nói lại một lần nữa nhé!",
      ko: target,
      vi: "Mình thử nói lại một lần nữa thật thoải mái nhé?",
      roman: romanizeKorean(target),
      next_turn_expect: "target",
      correction: null,
    },
    "vi_to_ko"
  );
}

function scrubJsonLeak(text) {
  const s = String(text || "").trim();
  if (!s) return "";
  return looksLikeRawJson(s) ? "" : s;
}

export function tryParseJsonReply(text, directionId = "vi_to_ko") {
  const clean = String(text || "").trim();
  if (!clean) return null;

  // 1) 마크다운 코드펜스(```json ... ```) 및 스마트 따옴표 정리
  const stripped = clean
    .replace(/^\uFEFF/, "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/i, "")
    .replace(/```(?:json)?/gi, "")
    .trim();

  const primaryField = directionId === "ko_to_vi" ? "vi" : "ko";

  const acceptObj = (obj) => {
    if (!obj || typeof obj !== "object") return null;
    const hasMain = Boolean(
      (obj[primaryField] && !looksLikeRawJson(obj[primaryField])) ||
        (obj.ko && !looksLikeRawJson(obj.ko)) ||
        (obj.vi && !looksLikeRawJson(obj.vi))
    );
    if (!hasMain) return null;
    const normalized = normalizeTeacherReply(obj, directionId);
    // 방어 검증: coach/target 어디에도 raw JSON이 남지 않았는지 최종 확인
    if (looksLikeRawJson(normalized.target) || looksLikeRawJson(normalized.coach)) {
      return null;
    }
    if (!normalized.target) return null;
    return normalized;
  };

  // JSON 객체 구간 후보 추출
  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  const candidate =
    start !== -1 && end > start
      ? stripped.slice(start, end + 1)
      : start !== -1
        ? stripped.slice(start)
        : stripped;

  // Stage 1: 순수 엄격 JSON.parse
  for (const raw of [stripped, candidate]) {
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      const ok = acceptObj(parsed);
      if (ok) return ok;
    } catch (_e) {
      /* proceed to Stage 2 */
    }
  }

  // Stage 2: 값 내부 이스케이프 안 된 겹따옴표 자동 복구 후 JSON.parse
  if (candidate.startsWith("{")) {
    try {
      const repaired = repairUnescapedJsonQuotes(candidate);
      const parsed = JSON.parse(repaired);
      const ok = acceptObj(parsed);
      if (ok) return ok;
    } catch (_e) {
      /* proceed to Stage 3 */
    }
  }

  // Stage 3: 스키마 키 경계 기반 견고 추출(중간 잘림/다중 따옴표 깨짐까지 복구!)
  if (looksLikeRawJson(stripped) || candidate.includes(":")) {
    const extracted = extractKeyedFieldsFromBlock(candidate, [
      "coach",
      "explanation",
      "feedback",
      "ko",
      "vi",
      "roman",
      "vi_pron_ko",
      "pron",
      "next_turn_expect",
      "correction",
    ]);
    const ok = acceptObj(extracted);
    if (ok) return ok;
    // ★ JSON처럼 보이는데 끝내 복구 불가면 raw JSON을 절대 노출하지 않고 null 반환 (재시도/안전 폴백 트리거!)
    return null;
  }

  // JSON이 아닌 일반 평문 응답일 때만 안전하게 정규화
  const safePlain = scrubJsonLeak(stripped);
  if (!safePlain) return null;
  return normalizeTeacherReply({}, directionId, safePlain);
}

function buildGuidedPromptBlock(guidedContext, directionId) {
  if (!guidedContext) return "";
  const isKoToVi = directionId === "ko_to_vi";
  const wordWithTopic = attachKoParticle(`'${guidedContext.wordTarget || ""}'`, "은/는");
  if (guidedContext.phase === "native_interlude") {
    if (isKoToVi) {
      return [
        "\n[가이드 대화 중 — 학습자가 한국어(네이티브)로 질문/대화함 · ⚠️ 오칭찬 절대 금지!]",
        `현재 연습하던 베트남어 문장은 "${guidedContext.sentence}"(${guidedContext.meaning})이지만, 학습자가 따라 말하기 대신 한국어로 질문하거나 이야기했습니다.`,
        "규칙:",
        "1. ⚠️ 절대 '잘 따라 하셨어요 / 발음이 좋아요' 같은 오칭찬을 하지 마세요! 학습자는 아직 베트남어를 따라 말하지 않았습니다.",
        "2. 먼저 한국어(coach)로 학습자의 질문이나 말에 진심으로 정확하게 답하고 공감해 주세요.",
        `3. 학습자가 특정 표현을 물어봤다면 그 상황에 맞는 하노이 베트남어 1문장을 vi에 제시하고, 일상 잡담/질문이었다면 답해 준 뒤 원래 연습 문장 "${guidedContext.sentence}" 또는 자연스럽게 이어지는 짧은 베트남어 1문장을 vi에 제시해 부드럽게 따라 말해 보자고 권하세요.`,
        "4. 한국어 조사(은/는·이/가·을/를) 100% 정확 필수.",
      ].join("\n");
    }
    return [
      "\n[가이드 대화 중 — 학습자가 베트남어(네이티브)로 질문/대화함 · ⚠️ 오칭찬 절대 금지!]",
      `현재 연습하던 한국어 문장은 "${guidedContext.sentence}"(${guidedContext.meaning})이지만, 학습자가 따라 말하기 대신 베트남어로 질문하거나 이야기했습니다.`,
      "규칙:",
      "1. ⚠️ 절대 '잘 따라 하셨어요 / 한국어가 자연스러워요' 같은 오칭찬을 하지 마세요! 학습자는 아직 한국어를 따라 말하지 않았습니다.",
      "2. 먼저 베트남어(coach)로 학습자의 질문이나 말에 진심으로 친절하게 답하고 공감해 주세요.",
      `3. 학습자가 특정 표현을 물었다면 그 상황에 맞는 한국어 1문장을 ko에 제시하고, 아니라면 답해 준 뒤 "${guidedContext.sentence}" 또는 자연스러운 쉬운 한국어 1문장을 ko에 제시해 천천히 따라 말해 보자고 권하세요.`,
      "4. 한국어 조사(은/는·이/가·을/를) 100% 정확 필수.",
    ].join("\n");
  }
  if (guidedContext.phase === "retry_repeat") {
    if (isKoToVi) {
      return [
        "\n[가이드 대화 중 — 입력이 연습 문장과 크게 다르거나 잘 안 들림 · ⚠️ 오칭찬 절대 금지!]",
        `기대한 베트남어 연습 문장은 "${guidedContext.sentence}"(${guidedContext.meaning})였는데, 인식된 입력("${guidedContext.heardText || ""}")이 연습 문장과 맞지 않거나 불명확합니다.`,
        "규칙:",
        "1. ⚠️ 절대 '잘했어요 / 아주 자연스러워요 / 잘 따라 하셨어요'라고 칭찬하지 마세요!",
        "2. 한국어(coach)로 '방금 말씀이 조금 잘 안 들렸어요 / 다른 말로 인식된 것 같아요'처럼 따뜻하고 솔직하게 안내한 뒤, 천천히 다시 말해 보자고 부드럽게 권하세요.",
        `3. vi 필드에는 다시 따라 해 볼 문장 "${guidedContext.sentence}"를 정확히 적어 주세요.`,
      ].join("\n");
    }
    return [
      "\n[가이드 대화 중 — 입력이 연습 문장과 크게 다르거나 잘 안 들림 · ⚠️ 오칭찬 절대 금지!]",
      `기대한 한국어 연습 문장은 "${guidedContext.sentence}"(${guidedContext.meaning})였는데, 인식된 입력("${guidedContext.heardText || ""}")이 연습 문장과 맞지 않거나 불명확합니다.`,
      "규칙:",
      "1. ⚠️ 절대 '잘했어요 / 발음이 좋아요'라고 칭찬하지 마세요!",
      "2. 베트남어(coach)로 'Cô nghe chưa rõ lắm / hình như mic bắt nhầm rồi, không sao đâu!'처럼 따뜻하고 솔직하게 안내한 뒤 천천히 다시 따라 말해 보자고 권하세요.",
      `3. ko 필드에는 다시 따라 해 볼 문장 "${guidedContext.sentence}"를 정확히 적어 주세요.`,
    ].join("\n");
  }
  if (guidedContext.phase === "after_repeat") {
    if (isKoToVi) {
      return [
        "\n[자연스러운 입문/초급1 대화 가이드 — 퀴즈 기계 금지!]",
        `방금 학습자가 "${guidedContext.sentence}"(${guidedContext.meaning})라고 말해 보았습니다.`,
        "규칙:",
        "1. 딱딱한 시험관처럼 '정답 맞혀 보세요' 하지 마세요! 방금 문장의 내용에 진짜 궁금해하며 따뜻하게 공감·칭찬(한국어 coach)하세요.",
        `2. 대화 속에서 자연스럽게 방금 나온 핵심 표현 '${guidedContext.wordTarget}'(${guidedContext.wordPron})를 짚어 주며, 어떤 느낌·뜻으로 쓰였는지 편하게 물어보세요 (예: "와, 발음이 한결 부드러워졌어요! 방금 쓰신 ${wordWithTopic} 어떤 뜻일 것 같으세요? 편하게 짐작해 보셔도 돼요.").`,
        `3. vi 필드에는 아주 짧은 공감/격려 1마디와 핵심 단어 "${guidedContext.wordTarget}"만 자연스럽게 담아 주세요.`,
        "4. 한국어 조사(은/는·이/가·을/를)와 베트남어 성조를 100% 정확히 지키고, next_turn_expect는 \"native\"로 설정하세요.",
      ].join("\n");
    }
    return [
      "\n[자연스러운 입문/초급1 대화 가이드 — 퀴즈 기계 금지!]",
      `방금 학습자가 한국어 문장 "${guidedContext.sentence}"(${guidedContext.meaning})를 따라 말해 보았습니다.`,
      "규칙:",
      "1. 딱딱한 객관식 퀴즈 기계처럼 말하지 마세요! 먼저 coach(베트남어)에서 방금 말한 내용에 진심으로 공감하고 따뜻하게 칭찬해 주세요.",
      `2. 이어서 coach(베트남어)에서 대화 흐름 그대로 방금 문장 속 표현 '${guidedContext.wordTarget}'(${guidedContext.wordPron})에 호기심을 담아 뜻을 자연스럽게 물어보세요 (예: "Nghe bạn nói dễ thương quá! Trong câu vừa rồi có từ '${guidedContext.wordTarget}' hay lắm, bạn thử đoán xem nghĩa là gì nhé?").`,
      `3. ko 필드에는 조사·문법이 100% 정확한 따뜻한 한국어 한 마디만 적으세요 (예: "정말 잘했어요! 여기서 ${wordWithTopic} 어떤 뜻일까요?"). 절대 받침 조사를 틀리지 마세요!`,
      '4. next_turn_expect는 "native"로 설정하세요.',
    ].join("\n");
  }
  if (guidedContext.phase === "after_word_quiz") {
    const okHint = guidedContext.isCorrect
      ? `학습자가 '${guidedContext.wordTarget}'의 뜻('${guidedContext.wordMeaning}')을 잘 이해했습니다! 진심으로 반갑게 호응해 주세요.`
      : `학습자가 조금 헷갈려했습니다. 전혀 시험 분위기 내지 말고 따뜻하게 '${guidedContext.wordTarget}' = '${guidedContext.wordMeaning}' 뜻을 일상 예감으로 부드럽게 알려주세요.`;
    if (isKoToVi) {
      return [
        "\n[자연스러운 입문/초급1 대화 이어가기]",
        okHint,
        `규칙: 한국어(coach)로 따뜻하게 공감·설명한 뒤, 대화 맥락에 이어서 다음 표현 "${guidedContext.nextSentence}"(뜻: ${guidedContext.nextMeaning})를 자연스럽게 건네며 같이 말해 보자고 권하세요.`,
        "한국어 조사(은/는·이/가·을/를) 100% 정확히, vi 필드에는 다음 하노이 베트남어 문장만 깔끔히 적으세요.",
      ].join("\n");
    }
    return [
      "\n[자연스러운 입문/초급1 대화 이어가기]",
      okHint,
      `규칙: 베트남어(coach)로 따뜻하게 공감·설명한 뒤, 대화 흐름을 자연스럽게 이어서 다음 쉬운 한국어 문장 "${guidedContext.nextSentence}"(뜻: ${guidedContext.nextMeaning})를 건네며 천천히 말해 보자고 권하세요.`,
      "어려운 말·기계적 퀴즈 톤 금지! ko 필드에는 한국어 조사·문법이 100% 정확한 문장만 적으세요.",
    ].join("\n");
  }
  return "";
}

function buildLocalDemoReply(topic, userText, directionId = "vi_to_ko", guidedContext = null) {
  if (guidedContext) {
    const isKoToVi = directionId === "ko_to_vi";
    const wordWithTopic = attachKoParticle(`'${guidedContext.wordTarget || ""}'`, "은/는");
    if (guidedContext.phase === "native_interlude") {
      if (isKoToVi) {
        return normalizeTeacherReply({
          coach: `아, 궁금하신 말씀 잘 들었어요! 편하게 한국어로 물어보셔도 언제든 괜찮아요. 지금 연습하던 이 표현부터 같이 입에 익혀 볼까요?`,
          vi: guidedContext.sentence,
          ko: guidedContext.meaning,
          next_turn_expect: "target",
          correction: null,
        }, "ko_to_vi");
      }
      return normalizeTeacherReply({
        coach: `Cô hiểu rồi! Bạn cứ thoải mái hỏi bằng tiếng Việt bất cứ lúc nào nhé. Mình cùng thử nhắc lại câu tiếng Hàn này trước nha!`,
        ko: guidedContext.sentence,
        vi: guidedContext.meaning,
        roman: romanizeKorean(guidedContext.sentence),
        next_turn_expect: "target",
        correction: null,
      }, "vi_to_ko");
    }
    if (guidedContext.phase === "retry_repeat") {
      if (isKoToVi) {
        return normalizeTeacherReply({
          coach: `방금 말씀이 조금 잘 안 들렸어요! 괜찮아요, 천천히 이 문장을 한 번 더 따라 말해 보실래요?`,
          vi: guidedContext.sentence,
          ko: guidedContext.meaning,
          next_turn_expect: "target",
          correction: null,
        }, "ko_to_vi");
      }
      return normalizeTeacherReply({
        coach: `Ôi, cô nghe chưa rõ lắm! Không sao đâu, bạn thử nói chậm lại câu này một lần nữa nhé!`,
        ko: guidedContext.sentence,
        vi: guidedContext.meaning,
        roman: romanizeKorean(guidedContext.sentence),
        next_turn_expect: "target",
        correction: null,
      }, "vi_to_ko");
    }
    if (guidedContext.phase === "after_repeat") {
      if (isKoToVi) {
        return normalizeTeacherReply({
          coach: `와, 정말 자연스럽게 잘 따라 하셨어요! 👏 방금 문장에 나온 ${wordWithTopic}(${guidedContext.wordPron}) 일상에서 참 자주 쓰이는데, 어떤 뜻일 것 같으세요?`,
          vi: `Hay quá! "${guidedContext.wordTarget}" nghe rất tự nhiên nhé.`,
          ko: `정말 좋아요! 방금 나온 ${wordWithTopic} 어떤 뜻일까요?`,
          next_turn_expect: "native",
          correction: null,
        }, "ko_to_vi");
      }
      const koLine = `정말 잘했어요! 여기서 ${wordWithTopic} 어떤 뜻일까요?`;
      return normalizeTeacherReply({
        coach: `Nghe bạn nói tự nhiên quá! 👏 Trong câu vừa rồi có từ '${guidedContext.wordTarget} (${guidedContext.wordPron})' dùng rất nhiều hằng ngày, bạn thử đoán xem nghĩa là gì nhé?`,
        ko: koLine,
        vi: `Bạn nói tốt lắm! Trong câu vừa rồi, từ '${guidedContext.wordTarget}' có nghĩa là gì nhỉ?`,
        roman: romanizeKorean(koLine),
        next_turn_expect: "native",
        correction: null,
      }, "vi_to_ko");
    }
    if (guidedContext.phase === "after_word_quiz") {
      if (isKoToVi) {
        const coachLead = guidedContext.isCorrect
          ? `맞아요, 정확하게 느끼셨어요! 👏 ${wordWithTopic} '${guidedContext.wordMeaning}'라는 뜻이에요. 이 흐름 그대로 다음 표현도 같이 말해 볼까요?`
          : `괜찮아요, 처음엔 헷갈릴 수 있어요! 😊 ${wordWithTopic} '${guidedContext.wordMeaning}'라는 뜻이에요. 이제 이어서 이 표현도 편하게 따라 해 볼까요?`;
        return normalizeTeacherReply({
          coach: coachLead,
          vi: guidedContext.nextSentence,
          ko: guidedContext.nextMeaning,
          next_turn_expect: "target",
          correction: null,
        }, "ko_to_vi");
      }
      const coachLead = guidedContext.isCorrect
        ? `Đúng rồi, bạn nắm bắt nhanh quá! 👏 '${guidedContext.wordTarget}' nghĩa là "${guidedContext.wordMeaning}" đó. Mình nối tiếp câu chuyện với câu này nhé!`
        : `Không sao đâu, mới học ai cũng vậy mà! 😊 '${guidedContext.wordTarget}' nghĩa là "${guidedContext.wordMeaning}" nhé. Bây giờ mình thử nói tiếp câu này xem sao!`;
      return normalizeTeacherReply({
        coach: coachLead,
        ko: guidedContext.nextSentence,
        vi: guidedContext.nextMeaning,
        roman: romanizeKorean(guidedContext.nextSentence),
        next_turn_expect: "target",
        correction: null,
      }, "vi_to_ko");
    }
  }
  const inputKind = detectInputLangKind(userText, directionId);
  const msg = String(userText || "").trim();

  if (directionId === "ko_to_vi") {
    // KR 학습자가 한국어(네이티브)로 질문했을 때 -> 한국어로 설명 + 하노이 베트남어 연습 문장 제시!
    if (inputKind === "native") {
      if (/커피|아이스|카페|주문|마시/.test(msg)) {
        return normalizeTeacherReply(
          {
            coach: "카페에서 아이스 커피를 주문할 때는 이렇게 말하면 아주 자연스러워요! 'đá(다)'는 끝을 또렷하게 올리는 상승성조(sắc ↗)로 발음해 보세요. 자, 저를 따라 말해 볼까요?",
            vi: "Cho tôi một cà phê đá nhé.",
            ko: "아이스 커피 한 잔 주세요.",
            next_turn_expect: "target",
            correction: null,
          },
          "ko_to_vi"
        );
      }
      return normalizeTeacherReply(
        {
          coach: "아주 좋은 질문이에요! 일상에서 먼저 반갑게 인사하며 기분을 물어볼 때 이 표현을 가장 많이 써요. 천천히 한 번 따라 말해 보세요!",
          vi: "Hôm nay bạn có khỏe không?",
          ko: "오늘 잘 지내시나요? / 컨디션 어떠세요?",
          next_turn_expect: "target",
          correction: null,
        },
        "ko_to_vi"
      );
    }
    // KR 학습자가 베트남어(타겟)로 따라 말했을 때 -> 한국어로 칭찬+교정 1개 피드백 + 다음 유용한 표현!
    if (/cà phê|ca phe|đá|da/i.test(msg)) {
      return normalizeTeacherReply(
        {
          coach: "오, 정말 잘하셨어요! 👏 'cà phê' 발음이 아주 부드러워요. 한 가지만 더 다듬으면 'đá(얼음)' 끝을 조금 더 밝게 올려 주면 원어민처럼 들려요! 이어서 설탕을 적게 달라고 할 때도 연습해 볼까요?",
          vi: "Ít đường thôi nhé.",
          ko: "설탕은 적게 넣어 주세요.",
          next_turn_expect: "target",
          correction: {
            original: msg,
            natural: "Cho tôi một cà phê đá nhé.",
            tip_ko: "'đá'의 상승성조(sắc ↗)만 끝을 살짝 올려 주면 완벽해요!",
          },
        },
        "ko_to_vi"
      );
    }
    return normalizeTeacherReply(
      {
        coach: "아주 자연스럽게 잘 따라 하셨어요! 👏 억양이 차분하고 좋아요. 이제 이어서 오늘 기분이 좋다고 대답하는 표현도 같이 말해 볼까요?",
        vi: "Hôm nay tôi rất vui.",
        ko: "오늘 기분이 아주 좋아요.",
        next_turn_expect: "target",
        correction: null,
      },
      "ko_to_vi"
    );
  }

  // vi_to_ko (VN 학습자: 설명=베트남어, 연습=한국어)
  if (inputKind === "native") {
    if (/cà phê|ca phe|gọi|uống|đặt|nước/i.test(msg)) {
      return normalizeTeacherReply(
        {
          coach: "Câu hỏi hay lắm! Khi gọi cà phê ở Hàn Quốc, bạn dùng mẫu '... 한 잔 주세요' (cho tôi một ly...) rất lịch sự và tự nhiên. Bạn nghe rồi nhắc lại câu này theo cô nhé!",
          ko: "아이스 아메리카노 한 잔 주세요.",
          vi: "Cho tôi một ly Americano đá nhé.",
          roman: "a-i-seu a-me-ri-ka-no han jan ju-se-yo.",
          next_turn_expect: "target",
          correction: null,
        },
        "vi_to_ko"
      );
    }
    return normalizeTeacherReply(
      {
        coach: "Cô hiểu rồi! Trong tình huống hằng ngày ở Hàn Quốc, câu này rất tự nhiên và dễ dùng. Bạn nghe cô đọc rồi nhắc lại nhé!",
        ko: "오늘 기분이 정말 좋아요.",
        vi: "Hôm nay tâm trạng tôi thật sự rất vui.",
        roman: "o-neul gi-bu-ni jeong-mal jo-a-yo.",
        next_turn_expect: "target",
        correction: null,
      },
      "vi_to_ko"
    );
  }

  // VN 학습자가 한국어(타겟)로 따라 말했을 때 -> 베트남어 칭찬 + 고칠 점 1개 + 다음 표현!
  if (/커피|아이스|아메리카노|라떼|주스|차|마시|주세요/.test(msg)) {
    return normalizeTeacherReply(
      {
        coach: "Bạn nói tốt lắm, nghe rất tự nhiên! 👏 Chỉ cần chú ý nhẹ một chút ở âm cuối '한 잔 (han jan)' phát âm rõ phụ âm cuối 'ㄴ' là chuẩn như người Hàn luôn. Bây giờ mình thử thêm câu gọi ít ngọt nhé!",
        ko: "덜 달게 해 주세요.",
        vi: "Làm ít ngọt giúp tôi nhé.",
        roman: "deol dal-ge hae ju-se-yo.",
        next_turn_expect: "target",
        correction: {
          original: msg,
          natural: "아이스 아메리카노 한 잔 주세요.",
          tip_vi: "Giữ rõ âm cuối 'ㄴ' ở '한 잔' và kết thúc nhẹ bằng '-세요' nhé!",
        },
      },
      "vi_to_ko"
    );
  }
  return normalizeTeacherReply(
    {
      coach: "Giỏi lắm, bạn phát âm rất rõ ràng! 👏 Lưu ý nhẹ đuôi '-아요/어요' đọc mềm mại một chút là hoàn hảo. Tiếp theo bạn thử trả lời câu hỏi này bằng tiếng Hàn nhé!",
      ko: "오늘 뭐 하고 싶어요?",
      vi: "Hôm nay bạn muốn làm gì?",
      roman: "o-neul mwo ha-go si-peo-yo?",
      next_turn_expect: "target",
      correction: null,
    },
    "vi_to_ko"
  );
}

export async function requestTeacherReply({
  directionId = "vi_to_ko",
  topic,
  level,
  ageGroup = null,
  turnCount = 1,
  memoryProfile,
  history,
  userMessage,
  guidedContext = null,
  expectedSentence = "",
  expectedTurnLang = "target",
  onSlow,
}) {
  const proxyUrl = getActiveProxyUrl();

  if (!proxyUrl) {
    await new Promise((r) => setTimeout(r, 320));
    return {
      ok: true,
      mode: "demo",
      reply: buildLocalDemoReply(topic, userMessage, directionId, guidedContext),
      memPayload: null,
    };
  }

  const slowId = setTimeout(() => {
    if (typeof onSlow === "function") onSlow();
  }, APP_CONFIG.proxy.slowNoticeMs);

  try {
    const dirCfg =
      (APP_CONFIG.directions && APP_CONFIG.directions.items && APP_CONFIG.directions.items[directionId]) ||
      APP_CONFIG.directions.items.vi_to_ko;

    const trimmedHistory = (history || [])
      .slice(-APP_CONFIG.proxy.maxHistoryTurns)
      .map((m) => ({
        role: m.role === "teacher" ? "assistant" : "user",
        content:
          m.role === "teacher"
            ? [m.coach, m.target || m.ko || m.vi].filter(Boolean).join(" | ")
            : m.text,
      }));

    const isNotebookChatWorker = /\/notebook\/chat\/?(\?.*)?$/i.test(proxyUrl);
    const levelRule =
      directionId === "ko_to_vi"
        ? (level && (level.systemPromptRuleKoToVi || level.systemPromptRule)) || ""
        : (level && level.systemPromptRule) || "";

    const levelBlock = levelRule
      ? `\n[학습자 레벨 규칙 - ${level.labelKo} (${level.labelVi})]:\n${levelRule}`
      : "";
    const ageRule =
      directionId === "ko_to_vi"
        ? (ageGroup && (ageGroup.systemPromptRuleKoToVi || ageGroup.systemPromptRule)) || ""
        : (ageGroup && ageGroup.systemPromptRule) || "";
    const ageBlock = ageRule ? `\n[연령대 톤 규칙]:\n${ageRule}` : "";
    const memoryBlock = buildMemoryPromptBlock(memoryProfile, directionId);
    const topicHint =
      topic && topic.contextKo
        ? `\n[현재 시작 주제]: ${topic.category_ko} (${topic.contextKo})`
        : "";
    const assessment = assessLearnerUtterance(userMessage, {
      directionId,
      expectedSentence,
      expectedTurnLang,
    });
    let turnCue = "";
    if (assessment.alignment === "unclear_or_garbled") {
      turnCue =
        "\n[이번 턴 감지 — 불명확/인식 오류]: 학습자 입력이 알아듣기 어렵거나 깨졌습니다. ⚠️ 절대 오칭찬('잘했어요' 등) 금지! '조금 잘 안 들렸어요, 편하게 한 번 더 말해 줄래요? 😊'처럼 다정하게 물어보세요.";
    } else if (assessment.intentKind === "translation_question") {
      turnCue =
        "\n[이번 턴 감지 — 호기심 번역 질문(Pull)]: 학습자가 '이거 뭐예요? / 어떻게 말해요?'라고 궁금해서 물었습니다! ⚠️ 절대 '발음이 좋아요/잘 따라 하셨어요' 같은 오칭찬 금지! 먼저 네이티브(coach)로 반갑고 다정하게 설명해 주고, 연령·레벨에 맞는 쉽고 정확한 타겟 단어/문장 딱 1개를 제시한 뒤 '한 번 편하게 말해 볼래요? 😊'처럼 강요 없이 부드럽게 권하세요.";
    } else if (assessment.intentKind === "free_chat_native") {
      turnCue =
        "\n[이번 턴 감지 — 편한 네이티브 자유 수다]: 학습자가 모국어로 일상 이야기나 감정을 편하게 나누었습니다! ⚠️ 절대 '잘 따라 하셨어요' 오칭찬 금지! 먼저 친구처럼 진심으로 공감하고 따뜻하게 수다를 이어간 뒤, 지금 이야기에 어울리는 짧고 쉬운 타겟 표현 1개만 가볍게 제안하세요.";
    } else if (assessment.inputKind === "target") {
      turnCue =
        "\n[이번 턴 감지 — 타겟 언어 시도]: 학습자가 타겟 언어로 용기 내어 말해 보았습니다! 대화 맥락에 맞으면 따뜻하고 구체적으로 칭찬·격려해 주고, 더 부드럽게 할 포인트가 있을 때만 딱 1개를 '이렇게 말하면 더 부드러워요 😊' 톤으로 살짝 안내하세요(절대 '틀렸어요'/점수/퀴즈 금지!). 만약 문맥과 완전히 동떨어지거나 인식 오타처럼 보이면 오칭찬 대신 부드럽게 뜻을 확인하며 대화를 이어가세요.";
    }

    // ★ 양방향 언어교환 수다 리듬: 2턴마다 선생님도 가볍게 호기심을 담아 학습자의 모국어 표현을 되묻기!
    let exchangeCue = "";
    if (
      assessment.alignment !== "unclear_or_garbled" &&
      Number(turnCount) >= 2 &&
      Number(turnCount) % 2 === 0
    ) {
      exchangeCue =
        directionId === "ko_to_vi"
          ? "\n[언어교환 친구 되묻기 턴]: 이번 턴에서는 coach를 반드시 100% 순수 한국어로만 쓰고(베트남어 섞기 금지, 이모지 절대 금지!), 끝에 진짜 궁금한 베트남 친구처럼 방금 대화와 관련된 일상 상황을 들어 '참, 그런데 이렇게 날씨가 딱 좋을 때 한국 친구들끼리는 보통 뭐라고 해요? 저도 한국어 배우고 싶어요!'처럼 수다 톤으로 가볍게 되물어 주세요(시험·퀴즈 느낌 절대 금지!)."
          : "\n[언어교환 친구 되묻기 턴]: 이번 턴에서는 coach를 반드시 100% 순수 베트남어로만 쓰고(한국어 문장 섞기 금지, 이모지 절대 금지!), 끝에 진짜 궁금한 한국 친구처럼 방금 대화와 관련된 표현을 들어 'À mà câu này trong tiếng Việt mình hay nói sao nhỉ? Cô tò mò muốn học thêm từ bạn quá!'처럼 수다 톤으로 가볍게 되물어 주세요(시험·퀴즈 느낌 절대 금지!).";
    }
    const guidedBlock = buildGuidedPromptBlock(guidedContext, directionId);

    const composedSystemPrompt = [
      dirCfg.systemPrompt,
      levelBlock,
      turnCue,
      guidedBlock,
      memoryBlock ? `\n${memoryBlock}` : "",
      topicHint,
      ageBlock,
      exchangeCue,
    ].join("");

    const inlineTurnNotes = [
      "이모지 절대 금지(0개, 그림문자 절대 출력 금지)",
      directionId === "ko_to_vi"
        ? "coach는 100% 순수 한국어로만(베트남어는 vi 필드에만)"
        : "coach는 100% 순수 베트남어로만(한국어는 ko 필드에만)",
    ];
    if (ageGroup && ageGroup.id === "toddler") {
      inlineTurnNotes.push(
        "연령=유아(3~6세 놀이 말투: coach에 '우와, 멍멍, 반짝반짝, 짝짝짝!' 같은 귀여운 의성어 + 아주 짧은 1~2문장 폭풍 칭찬, 이모지 0개!)"
      );
    } else if (ageGroup && ageGroup.id === "child") {
      inlineTurnNotes.push("연령=어린이(7~12세 밝은 단짝 말투: 재미있는 의성어 + 쉬운 짧은 문장, 이모지 0개)");
    } else if (ageGroup && ageGroup.id === "adult") {
      inlineTurnNotes.push("연령=성인(따뜻하고 차분한 어른 수다 톤, 유아용 의성어 금지, 이모지 0개)");
    }
    if (exchangeCue) {
      inlineTurnNotes.push(
        directionId === "ko_to_vi"
          ? "되묻기 턴: coach(100% 한국어) 끝에 방금 주제와 관련된 한국어 일상 표현을 친구처럼 가볍게 되묻기(이모지 0개)"
          : "되묻기 턴: coach(100% 베트남어) 끝에 방금 주제와 관련된 베트남어 일상 표현을 친구처럼 가볍게 되묻기(이모지 0개)"
      );
    }
    const questionForWorker = inlineTurnNotes.length
      ? `${userMessage}\n\n[연출 지시(출력 금지): ${inlineTurnNotes.join(" | ")}]`
      : userMessage;

    const buildBody = (extraSystemNote = "") => {
      const promptWithNote = extraSystemNote ? `${composedSystemPrompt}\n${extraSystemNote}` : composedSystemPrompt;
      return isNotebookChatWorker
        ? {
            sources_text: promptWithNote,
            history: trimmedHistory,
            question: questionForWorker,
          }
        : {
            direction: directionId,
            topic: topic
              ? {
                  id: topic.id,
                  category_ko: topic.category_ko,
                  category_vi: topic.category_vi,
                  contextKo: topic.contextKo,
                }
              : null,
            level: level ? { id: level.id, labelKo: level.labelKo, labelVi: level.labelVi } : null,
            systemPrompt: promptWithNote,
            maxTokens: APP_CONFIG.llm.maxTokens,
            temperature: APP_CONFIG.llm.temperature,
            history: trimmedHistory,
            userMessage,
          };
    };

    const RETRYABLE_HTTP = new Set([429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);
    const maxRetries = Math.max(0, Number(APP_CONFIG.proxy.maxRetries ?? 2));
    const retryDelays = Array.isArray(APP_CONFIG.proxy.retryDelaysMs)
      ? APP_CONFIG.proxy.retryDelaysMs
      : [550, 1200];
    const perAttemptTimeoutMs = Math.max(6000, Number(APP_CONFIG.proxy.timeoutMs) || 16000);

    const callProxyOnce = async (extraSystemNote = "") => {
      const bodyStr = JSON.stringify(buildBody(extraSystemNote));
      let lastError = "network";
      let retriesUsed = 0;

      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        const attemptController = new AbortController();
        const attemptTimer = setTimeout(() => attemptController.abort(), perAttemptTimeoutMs);
        try {
          const res = await fetch(proxyUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: attemptController.signal,
            body: bodyStr,
          });
          clearTimeout(attemptTimer);

          if (!res.ok) {
            lastError = `http_${res.status}`;
            if (RETRYABLE_HTTP.has(res.status) && attempt < maxRetries) {
              retriesUsed += 1;
              const waitMs = retryDelays[attempt] ?? retryDelays[retryDelays.length - 1] ?? 900;
              await new Promise((r) => setTimeout(r, waitMs));
              continue;
            }
            return { ok: false, error: lastError, retriesUsed };
          }

          const data = await res.json();
          const rawContent =
            (data &&
              (data.answer ||
                data.content ||
                (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content))) ||
            "";
          const { cleanText, memPayload } = extractMemoryFromRaw(rawContent);
          const parsed = tryParseJsonReply(cleanText, directionId);
          return { ok: true, parsed, memPayload, retriesUsed };
        } catch (err) {
          clearTimeout(attemptTimer);
          const isTimeout = Boolean(err && err.name === "AbortError");
          lastError = isTimeout ? "timeout" : "network";
          if (attempt < maxRetries) {
            retriesUsed += 1;
            const waitMs = retryDelays[attempt] ?? retryDelays[retryDelays.length - 1] ?? 900;
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
          return { ok: false, error: lastError, retriesUsed };
        }
      }
      return { ok: false, error: lastError, retriesUsed };
    };

    let attemptRes = await callProxyOnce("");
    if (!attemptRes.ok) {
      return {
        ok: false,
        mode: "proxy",
        error: attemptRes.error,
        retriesUsed: attemptRes.retriesUsed || 0,
      };
    }

    // ★ 파싱 실패(심각하게 깨진 JSON) 시 raw JSON 절대 노출 금지 -> 1회 자동 재요청!
    if (!attemptRes.parsed || (!attemptRes.parsed.target && !attemptRes.parsed.coach)) {
      const retryRes = await callProxyOnce(
        "⚠️ [JSON 복구 재요청] 이전 응답의 JSON이 깨졌습니다. 마크다운 펜스 금지, 문자열 값 안에 겹따옴표(\") 절대 금지(대신 「단어」 사용), 순수 유효 JSON 한 객체만 출력하세요."
      );
      if (retryRes.ok && retryRes.parsed && (retryRes.parsed.target || retryRes.parsed.coach)) {
        attemptRes = retryRes;
      } else {
        // ★ 재요청까지 실패해도 raw JSON은 0% 노출 — 깔끔한 선생님 폴백 문구 표시!
        return {
          ok: true,
          mode: "proxy-parse-fallback",
          reply: buildSafeParseFallbackReply(directionId),
          memPayload: null,
          retriesUsed: attemptRes.retriesUsed || 0,
        };
      }
    }

    return {
      ok: true,
      mode: "proxy",
      reply: attemptRes.parsed,
      memPayload: attemptRes.memPayload,
      retriesUsed: attemptRes.retriesUsed || 0,
    };
  } catch (err) {
    const isTimeout = err && err.name === "AbortError";
    return { ok: false, mode: "proxy", error: isTimeout ? "timeout" : "network" };
  } finally {
    clearTimeout(slowId);
  }
}
