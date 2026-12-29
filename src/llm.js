// ============================================================================
// 🧠 src/llm.js — Cloudflare Workers 프록시 경유 양방향 AI 대화 클라이언트
// ★ 키 보안: 프론트엔드에는 API 키가 절대 존재하지 않습니다.
// ★ 베→한(vi_to_ko) / 한→베(ko_to_vi) 양방향 JSON 응답 정규화 + <<MEM>> 완전 제거.
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js";
import { romanizeKorean } from "./romanize.js";
import { viPhraseToHanoiHangul } from "./viet_tone.js";
import {
  buildMemoryPromptBlock,
  extractMemoryFromRaw,
  stripMemoryTags,
} from "./memory.js";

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

function normalizeCorrection(rawCorr) {
  if (!rawCorr) return null;
  if (typeof rawCorr === "object") {
    const orig = stripMemoryTags(rawCorr.original || "");
    const nat = stripMemoryTags(rawCorr.natural || "");
    const tip = stripMemoryTags(rawCorr.tip_ko || rawCorr.tip_vi || rawCorr.tip || "");
    if (nat || tip) {
      return { original: orig, natural: nat, tip, tip_vi: stripMemoryTags(rawCorr.tip_vi || ""), tip_ko: stripMemoryTags(rawCorr.tip_ko || "") };
    }
  } else if (typeof rawCorr === "string" && stripMemoryTags(rawCorr)) {
    const s = stripMemoryTags(rawCorr);
    return { original: "", natural: s, tip: "", tip_vi: "", tip_ko: "" };
  }
  return null;
}

function normalizeTeacherReply(rawObj, directionId = "vi_to_ko", fallbackText = "") {
  const isKoToVi = directionId === "ko_to_vi";
  const correction = normalizeCorrection(rawObj && rawObj.correction);

  if (isKoToVi) {
    const target = stripMemoryTags((rawObj && rawObj.vi) || fallbackText || "");
    const translation = stripMemoryTags((rawObj && rawObj.ko) || "");
    const rawPron = stripMemoryTags((rawObj && (rawObj.vi_pron_ko || rawObj.pron)) || "");
    // ★ kr-vn-tutor 북부 하노이 음차 엔진 우선 사용(라틴 문자 섞임/오표기 방지 + 6성조 칩과 100% 일관성 유지)
    const hanoiPron = viPhraseToHanoiHangul(target);
    const hasLatin = /[A-Za-zÀ-ỹđĐ]/.test(rawPron);
    const isPlaceholder = !rawPron || hasLatin || /하노이\s*북부\s*기준|한글\s*음차/i.test(rawPron);
    const pron = hanoiPron || (isPlaceholder ? "" : rawPron);
    return {
      direction: "ko_to_vi",
      target,
      translation,
      pron,
      vi: target,
      ko: translation,
      vi_pron_ko: pron,
      correction,
    };
  }

  // vi_to_ko (기존 지연 선생님)
  const target = stripMemoryTags((rawObj && rawObj.ko) || fallbackText || "");
  const translation = stripMemoryTags((rawObj && rawObj.vi) || "");
  const rawRoman = stripMemoryTags((rawObj && rawObj.roman) || "");
  const isPlaceholder = !rawRoman || /eum-jeol-da-ni|lo-ma-ja|로마자|음절/i.test(rawRoman);
  const pron = isPlaceholder ? romanizeKorean(target) : rawRoman;

  return {
    direction: "vi_to_ko",
    target,
    translation,
    pron,
    ko: target,
    vi: translation,
    roman: pron,
    correction,
  };
}

function tryParseJsonReply(text, directionId = "vi_to_ko") {
  const clean = String(text || "").trim();
  if (!clean) return null;

  const stripped = clean
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const primaryField = directionId === "ko_to_vi" ? "vi" : "ko";

  try {
    const parsed = JSON.parse(stripped);
    if (parsed && typeof parsed === "object" && (parsed[primaryField] || parsed.ko || parsed.vi)) {
      return normalizeTeacherReply(parsed, directionId);
    }
  } catch (_e) {
    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        const sliced = JSON.parse(stripped.slice(start, end + 1));
        if (sliced && typeof sliced === "object" && (sliced[primaryField] || sliced.ko || sliced.vi)) {
          return normalizeTeacherReply(sliced, directionId);
        }
      } catch (_e2) { /* ignore */ }
    }
  }

  return normalizeTeacherReply({}, directionId, stripped);
}

function buildGuidedPromptBlock(guidedContext, directionId) {
  if (!guidedContext) return "";
  const isKoToVi = directionId === "ko_to_vi";
  if (guidedContext.phase === "after_repeat") {
    if (isKoToVi) {
      return [
        "\n[가이드 모드 — 입문/초급1 (매우 쉽게!)]",
        `방금 학습자가 쉬운 문장 "${guidedContext.sentence}"(${guidedContext.meaning})를 따라 말하거나 대답했습니다.`,
        "규칙:",
        "1. 먼저 한국어 느낌의 따뜻한 짧은 칭찬/격려 1문장만 베트남어로 아주 쉽게 말하세요 (어려운 단어 금지).",
        `2. 바로 이어서 방금 문장 속 단어 "${guidedContext.wordTarget}"(${guidedContext.wordPron})의 뜻을 아주 간단히 물어보세요 (예: Từ '${guidedContext.wordTarget}' nghĩa là gì nhỉ?).`,
        `3. ko 필드에는 한국어 뜻을 아주 친절하고 넉넉하게 써 주세요 ("잘했어요! 방금 문장에서 '${guidedContext.wordTarget}'는 무슨 뜻일까요?").`,
        "4. 전체 응답은 아주 짧고 천천히, 초급 눈높이로 유지하세요.",
      ].join("\n");
    }
    return [
      "\n[가이드 모드 — 입문/초급1 (매우 쉽게!)]",
      `방금 학습자가 쉬운 문장 "${guidedContext.sentence}"(${guidedContext.meaning})를 따라 말하거나 대답했습니다.`,
      "규칙:",
      "1. 먼저 아주 부드럽고 따뜻한 격려 1마디만 짧은 해요체로 하세요 (어려운 단어·긴 문장 절대 금지, 틀려도 부드럽게 응원!).",
      `2. 바로 이어서 방금 문장 속 단어 "${guidedContext.wordTarget}"의 뜻을 아주 쉽게 물어보세요 (예: "아주 잘했어요! '${guidedContext.wordTarget}'는 무슨 뜻이에요?").`,
      `3. vi 필드에는 베트남어 설명을 넉넉하고 따뜻하게 써 주세요 (예: "Bạn nói tốt lắm! Trong câu vừa rồi, từ '${guidedContext.wordTarget} (${guidedContext.wordPron})' nghĩa là gì nhỉ?").`,
      "4. 절대 다른 새 주제나 긴 질문을 덧붙이지 마세요. 한 번에 단어 하나만 물어보세요.",
    ].join("\n");
  }
  if (guidedContext.phase === "after_word_quiz") {
    const okHint = guidedContext.isCorrect
      ? "학습자가 뜻을 잘 맞혔습니다! 기쁘게 칭찬해 주세요."
      : `학습자가 조금 헷갈려했습니다. 부드럽게 '${guidedContext.wordTarget}' = '${guidedContext.wordMeaning}' 뜻이라고 알려주고 격려해 주세요.`;
    if (isKoToVi) {
      return [
        "\n[가이드 모드 — 단어 퀴즈 피드백 + 다음 1문장 제시]",
        okHint,
        `규칙: 짧은 격려 1마디 뒤, 바로 다음 쉬운 1문장 "${guidedContext.nextSentence}"(뜻: ${guidedContext.nextMeaning})를 제시하고 따라 말해 보라고 안내하세요.`,
        "ko 필드에는 넉넉한 한국어 칭찬 + 다음 문장 뜻을 꼭 적으세요.",
      ].join("\n");
    }
    return [
      "\n[가이드 모드 — 단어 퀴즈 피드백 + 다음 1문장 제시]",
      okHint,
      `규칙: 아주 짧은 격려 1마디 뒤, 바로 다음 쉬운 1문장 "${guidedContext.nextSentence}"(뜻: ${guidedContext.nextMeaning})를 제시하고 천천히 따라 말해 보라고 하세요.`,
      "어려운 말·긴 문장 금지. vi 필드에는 넉넉한 베트남어 격려 + 다음 문장 뜻을 꼭 적으세요.",
    ].join("\n");
  }
  return "";
}

function buildLocalDemoReply(topic, userText, directionId = "vi_to_ko", guidedContext = null) {
  if (guidedContext) {
    const isKoToVi = directionId === "ko_to_vi";
    if (guidedContext.phase === "after_repeat") {
      if (isKoToVi) {
        return normalizeTeacherReply({
          vi: `Giỏi lắm! Từ "${guidedContext.wordTarget}" nghĩa là gì nhỉ?`,
          ko: `아주 잘했어요! 👏 방금 문장에서 '${guidedContext.wordTarget}'(${guidedContext.wordPron})는 무슨 뜻이에요?`,
          correction: null,
        }, "ko_to_vi");
      }
      return normalizeTeacherReply({
        ko: `아주 잘했어요! '${guidedContext.wordTarget}'는 무슨 뜻이에요?`,
        vi: `Bạn nói tốt lắm! 👏 Trong câu vừa rồi, từ '${guidedContext.wordTarget} (${guidedContext.wordPron})' nghĩa là gì nhỉ?`,
        roman: romanizeKorean(`아주 잘했어요! '${guidedContext.wordTarget}'는 무슨 뜻이에요?`),
        correction: null,
      }, "vi_to_ko");
    }
    if (guidedContext.phase === "after_word_quiz") {
      if (isKoToVi) {
        const praise = guidedContext.isCorrect
          ? `Đúng rồi! '${guidedContext.wordTarget}' là ${guidedContext.wordMeaning}.`
          : `Không sao! '${guidedContext.wordTarget}' nghĩa là ${guidedContext.wordMeaning}.`;
        return normalizeTeacherReply({
          vi: `${praise} Bây giờ đọc theo cô nhé: ${guidedContext.nextSentence}`,
          ko: `${guidedContext.isCorrect ? "정답이에요! 👏" : "괜찮아요! 😊"} '${guidedContext.wordTarget}'는 '${guidedContext.wordMeaning}'예요. 다음 문장 따라 말해 봐요: ${guidedContext.nextMeaning}`,
          correction: null,
        }, "ko_to_vi");
      }
      const koLead = guidedContext.isCorrect
        ? `맞아요! 잘했어요! 다음 문장: ${guidedContext.nextSentence}`
        : `괜찮아요! '${guidedContext.wordTarget}'는 ${guidedContext.wordMeaning}예요. 다음 문장: ${guidedContext.nextSentence}`;
      const viLead = guidedContext.isCorrect
        ? `Đúng rồi, giỏi lắm! 👏 '${guidedContext.wordTarget}' nghĩa là "${guidedContext.wordMeaning}". Câu tiếp theo: ${guidedContext.nextMeaning}`
        : `Không sao đâu! 😊 '${guidedContext.wordTarget}' nghĩa là "${guidedContext.wordMeaning}". Mình sang câu tiếp theo nhé: ${guidedContext.nextMeaning}`;
      return normalizeTeacherReply({
        ko: koLead,
        vi: viLead,
        roman: romanizeKorean(koLead),
        correction: null,
      }, "vi_to_ko");
    }
  }
  if (directionId === "ko_to_vi") {
    return normalizeTeacherReply(
      {
        vi: "Rất tốt! Bạn nói tiếng Việt tự nhiên lắm. Hôm nay bạn muốn đi đâu chơi?",
        ko: "아주 잘하셨어요! 베트남어 발음이 자연스러워요. 오늘 어디 놀러 가고 싶어요?",
        vi_pron_ko: "젓 똣! 반 노이 띠엥 비엣 뜨 니엔 람. 홈 나이 반 무온 디 더우 쩌이?",
        correction: null,
      },
      "ko_to_vi"
    );
  }
  const msg = String(userText || "").trim();
  if (/커피|아이스|라떼|주스|차|마시|음료/.test(msg)) {
    return normalizeTeacherReply({
      ko: "아, 정말 맛있겠어요! 달게 마시는 걸 좋아해요, 아니면 덜 달게 마셔요?",
      vi: "Ồ, nghe ngon quá! Bạn thích uống ngọt hay uống ít ngọt?",
      roman: "a, jeong-mal ma-sit-ge-sseo-yo! dal-ge ma-si-neun geol jo-a-hae-yo?",
      correction: null,
    }, "vi_to_ko");
  }
  return normalizeTeacherReply({
    ko: "아주 잘 말했어요! 오늘 기분이 좋아요?",
    vi: "Bạn nói rất tốt! Hôm nay bạn thấy vui chứ?",
    roman: "a-ju jal mal-hae-sseo-yo! o-neul gi-bu-ni jo-a-yo?",
    correction: null,
  }, "vi_to_ko");
}

export async function requestTeacherReply({
  directionId = "vi_to_ko",
  topic,
  level,
  memoryProfile,
  history,
  userMessage,
  guidedContext = null,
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

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), APP_CONFIG.proxy.timeoutMs);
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
        content: m.role === "teacher" ? (m.target || m.ko || m.vi || "") : m.text,
      }));

    const isNotebookChatWorker = /\/notebook\/chat\/?(\?.*)?$/i.test(proxyUrl);
    const levelRule =
      directionId === "ko_to_vi"
        ? (level && (level.systemPromptRuleKoToVi || level.systemPromptRule)) || ""
        : (level && level.systemPromptRule) || "";

    const levelBlock = levelRule
      ? `\n[학습자 레벨 규칙 - ${level.labelKo} (${level.labelVi})]:\n${levelRule}`
      : "";
    const memoryBlock = buildMemoryPromptBlock(memoryProfile, directionId);
    const topicHint =
      topic && topic.contextKo
        ? `\n[현재 시작 주제]: ${topic.category_ko} (${topic.contextKo})`
        : "";
    const guidedBlock = buildGuidedPromptBlock(guidedContext, directionId);

    const composedSystemPrompt = [
      dirCfg.systemPrompt,
      levelBlock,
      guidedBlock,
      memoryBlock ? `\n${memoryBlock}` : "",
      topicHint,
    ].join("");

    const requestBody = isNotebookChatWorker
      ? {
          sources_text: composedSystemPrompt,
          history: trimmedHistory,
          question: userMessage,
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
          systemPrompt: composedSystemPrompt,
          maxTokens: APP_CONFIG.llm.maxTokens,
          temperature: APP_CONFIG.llm.temperature,
          history: trimmedHistory,
          userMessage,
        };

    let res;
    try {
      res = await fetch(proxyUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify(requestBody),
      });
    } catch (firstErr) {
      // 모바일 4G/Wi-Fi 순간 끊김 시 1회 자동 재시도 (AbortError 제외)
      if (firstErr && firstErr.name === "AbortError") throw firstErr;
      await new Promise((r) => setTimeout(r, 450));
      res = await fetch(proxyUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify(requestBody),
      });
    }

    if (!res.ok) {
      return { ok: false, mode: "proxy", error: `http_${res.status}` };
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
    if (!parsed || !parsed.target) {
      return { ok: false, mode: "proxy", error: "empty_reply" };
    }
    return {
      ok: true,
      mode: "proxy",
      reply: parsed,
      memPayload,
    };
  } catch (err) {
    const isTimeout = err && err.name === "AbortError";
    return { ok: false, mode: "proxy", error: isTimeout ? "timeout" : "network" };
  } finally {
    clearTimeout(timeoutId);
    clearTimeout(slowId);
  }
}
