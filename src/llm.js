// ============================================================================
// 🧠 src/llm.js — Cloudflare Workers 프록시 경유 양방향 AI 대화 클라이언트
// ★ 키 보안: 프론트엔드에는 API 키가 절대 존재하지 않습니다.
// ★ 베→한(vi_to_ko) / 한→베(ko_to_vi) 양방향 JSON 응답 정규화 + <<MEM>> 완전 제거.
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js?v=12.0.0";
import { romanizeKorean } from "./romanize.js?v=12.0.0";
import { viPhraseToHanoiHangul } from "./viet_tone.js?v=12.0.0";
import {
  buildMemoryPromptBlock,
  extractMemoryFromRaw,
  stripMemoryTags,
} from "./memory.js?v=12.0.0";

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

function detectInputLangKind(text, directionId = "vi_to_ko") {
  const s = String(text || "");
  const koCount = (s.match(/[가-힣]/g) || []).length;
  const viCount = (s.match(/[A-Za-zÀ-ỹđĐ]/g) || []).length;
  if (koCount === 0 && viCount === 0) return "unknown";
  const spoken = koCount >= viCount ? "ko" : "vi";
  if (directionId === "ko_to_vi") {
    return spoken === "ko" ? "native" : "target";
  }
  return spoken === "vi" ? "native" : "target";
}

function buildSpeechSegments({ coach, coachLang, target, targetLang }) {
  const segs = [];
  if (coach) segs.push({ lang: coachLang, text: coach, role: "coach" });
  if (target) segs.push({ lang: targetLang, text: target, role: "target" });
  return segs;
}

function normalizeTeacherReply(rawObj, directionId = "vi_to_ko", fallbackText = "") {
  const isKoToVi = directionId === "ko_to_vi";
  const correction = normalizeCorrection(rawObj && rawObj.correction);
  const rawCoach = stripMemoryTags((rawObj && (rawObj.coach || rawObj.explanation || rawObj.feedback)) || "");
  const nextTurnExpect =
    rawObj && (rawObj.next_turn_expect === "native" || rawObj.next_turn_expect === "target")
      ? rawObj.next_turn_expect
      : "target";

  if (isKoToVi) {
    const target = stripMemoryTags((rawObj && rawObj.vi) || fallbackText || "");
    const translation = stripMemoryTags((rawObj && rawObj.ko) || "");
    const rawPron = stripMemoryTags((rawObj && (rawObj.vi_pron_ko || rawObj.pron)) || "");
    // ★ kr-vn-tutor 북부 하노이 음차 엔진 우선 사용(라틴 문자 섞임/오표기 방지 + 6성조 칩과 100% 일관성 유지)
    const hanoiPron = viPhraseToHanoiHangul(target);
    const hasLatin = /[A-Za-zÀ-ỹđĐ]/.test(rawPron);
    const isPlaceholder = !rawPron || hasLatin || /하노이\s*북부\s*기준|한글\s*음차/i.test(rawPron);
    const pron = hanoiPron || (isPlaceholder ? "" : rawPron);
    const coach = rawCoach || "";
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
  const target = stripMemoryTags((rawObj && rawObj.ko) || fallbackText || "");
  const translation = stripMemoryTags((rawObj && rawObj.vi) || "");
  const rawRoman = stripMemoryTags((rawObj && rawObj.roman) || "");
  const isPlaceholder = !rawRoman || /eum-jeol-da-ni|lo-ma-ja|로마자|음절/i.test(rawRoman);
  const pron = isPlaceholder ? romanizeKorean(target) : rawRoman;
  const coach = rawCoach || "";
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
    const memoryBlock = buildMemoryPromptBlock(memoryProfile, directionId);
    const topicHint =
      topic && topic.contextKo
        ? `\n[현재 시작 주제]: ${topic.category_ko} (${topic.contextKo})`
        : "";
    const inputKind = detectInputLangKind(userMessage, directionId);
    const turnCue =
      inputKind === "native"
        ? "\n[이번 턴 감지]: 학습자가 네이티브 언어로 질문/대화했습니다. 네이티브(coach)로 친절히 설명하고, 바로 따라 할 타겟 1문장을 제시해 연습을 유도하세요."
        : inputKind === "target"
          ? "\n[이번 턴 감지]: 학습자가 타겟 언어로 연습/발화했습니다. 네이티브(coach)로 따뜻한 칭찬 + 고칠 점 1개만 정성 피드백(점수 금지) 후, 자연스러운 다음 타겟 표현/후속 질문을 이어가세요."
          : "";
    const guidedBlock = buildGuidedPromptBlock(guidedContext, directionId);

    const composedSystemPrompt = [
      dirCfg.systemPrompt,
      levelBlock,
      turnCue,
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
