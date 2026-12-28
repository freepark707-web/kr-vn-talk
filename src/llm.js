// ============================================================================
// 🧠 src/llm.js — Cloudflare Workers 프록시 경유 Grok 대화 클라이언트
// ★ 키 보안: 프론트엔드에는 API 키가 절대 존재하지 않습니다.
//   오직 APP_CONFIG.proxy.url (또는 사용자 설정 Worker URL)로만 텍스트 대화 요청.
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js";
import { romanizeKorean } from "./romanize.js";
import {
  buildMemoryPromptBlock,
  extractMemoryFromRaw,
  stripMemoryTags,
} from "./memory.js";

export function getActiveProxyUrl() {
  // 1) URL 파라미터 ?proxy=https://... (테스트 편의)
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = (params.get("proxy") || "").trim();
    if (fromQuery && /^https?:\/\//i.test(fromQuery)) return fromQuery;
  } catch (_e) {
    /* ignore */
  }
  // 2) 로컬 저장소 설정값
  try {
    const saved = (localStorage.getItem(APP_CONFIG.ui.proxyStorageKey) || "").trim();
    if (saved && /^https?:\/\//i.test(saved)) return saved;
  } catch (_e) {
    /* ignore */
  }
  // 3) config/app_config.js 기본값
  return String(APP_CONFIG.proxy.url || "").trim();
}

export function saveProxyUrl(url) {
  const clean = String(url || "").trim();
  try {
    if (!clean) {
      localStorage.removeItem(APP_CONFIG.ui.proxyStorageKey);
    } else {
      localStorage.setItem(APP_CONFIG.ui.proxyStorageKey, clean);
    }
  } catch (_e) {
    /* ignore */
  }
}

function normalizeTeacherReply(rawObj, fallbackKo = "") {
  const ko = stripMemoryTags((rawObj && rawObj.ko) || fallbackKo || "");
  const vi = stripMemoryTags((rawObj && rawObj.vi) || "");
  const rawRoman = stripMemoryTags((rawObj && rawObj.roman) || "");
  const isPlaceholderRoman =
    !rawRoman ||
    /eum-jeol-da-ni|lo-ma-ja|로마자|음절/i.test(rawRoman);
  const roman = isPlaceholderRoman ? romanizeKorean(ko) : rawRoman;

  let correction = null;
  if (rawObj && rawObj.correction) {
    if (typeof rawObj.correction === "object") {
      const nat = stripMemoryTags(rawObj.correction.natural || "");
      const tipVi = stripMemoryTags(rawObj.correction.tip_vi || "");
      const orig = stripMemoryTags(rawObj.correction.original || "");
      if (nat || tipVi) {
        correction = { original: orig, natural: nat, tip_vi: tipVi };
      }
    } else if (typeof rawObj.correction === "string" && stripMemoryTags(rawObj.correction)) {
      correction = { original: "", natural: stripMemoryTags(rawObj.correction), tip_vi: "" };
    }
  }

  return { ko, vi, roman, correction };
}

function tryParseJsonReply(text) {
  const clean = String(text || "").trim();
  if (!clean) return null;

  // 순수 JSON 또는 ```json ... ``` 코드블록 대응
  const stripped = clean
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(stripped);
    if (parsed && typeof parsed === "object" && parsed.ko) {
      return normalizeTeacherReply(parsed);
    }
  } catch (_e) {
    // 본문 안에 JSON 객체가 섞여 있을 경우 추출
    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        const sliced = JSON.parse(stripped.slice(start, end + 1));
        if (sliced && typeof sliced === "object" && sliced.ko) {
          return normalizeTeacherReply(sliced);
        }
      } catch (_e2) {
        /* ignore */
      }
    }
  }

  // JSON 파싱 실패 시에도 크래시 없이 평문 한국어 그대로 표시
  return normalizeTeacherReply({ ko: stripped, vi: "" });
}

// 프록시 URL 미설정 시 로컬/오프라인 체험용 초급1 응답 생성기
function buildLocalDemoReply(topic, userText) {
  const msg = String(userText || "").trim();
  const topicId = topic ? topic.id : "greeting";

  if (/커피|아이스|라떼|주스|차|마시|음료/.test(msg)) {
    return normalizeTeacherReply({
      ko: "아, 정말 맛있겠어요! 달게 마시는 걸 좋아해요, 아니면 덜 달게 마셔요?",
      vi: "Ồ, nghe ngon quá! Bạn thích uống ngọt hay uống ít ngọt?",
      roman: "a, jeong-mal ma-sit-ge-sseo-yo! dal-ge ma-si-neun geol jo-a-hae-yo, a-ni-myeon deol dal-ge ma-syeo-yo?",
      correction: null,
    });
  }
  if (/사과|얼마|주세요|빵|물|사고|비싸|싸/.test(msg)) {
    return normalizeTeacherReply({
      ko: "네, 아주 잘 말했어요! 사과 세 개는 오천 원이에요. 다른 것도 필요해요?",
      vi: "Vâng, bạn nói rất tốt! Ba quả táo là 5.000 won. Bạn có cần mua thêm gì nữa không?",
      roman: "ne, a-ju jal mal-hae-sseo-yo! sa-gwa se gae-neun o-cheon wo-ni-e-yo. da-reun geot-do pil-yo-hae-yo?",
      correction: null,
    });
  }
  if (/가족|남편|아이|딸|아들|엄마|아빠|집|밥|먹/.test(msg)) {
    return normalizeTeacherReply({
      ko: "우와, 따뜻하고 좋아요! 가족하고 주말에 보통 무엇을 해요?",
      vi: "Ồ, thật ấm áp và vui quá! Cuối tuần bạn thường làm gì cùng gia đình?",
      roman: "u-wa, tta-tteut-ha-go jo-a-yo! ga-jo-ka-go ju-ma-re bo-tong mu-eo-seul hae-yo?",
      correction: null,
    });
  }
  if (/안녕|반가|좋아|베트남|공부|이름/.test(msg)) {
    return normalizeTeacherReply({
      ko: "정말 잘하셨어요! 한국어 발음이 아주 좋아요. 오늘 점심에 뭐 먹고 싶어요?",
      vi: "Bạn làm tốt lắm! Phát âm tiếng Hàn của bạn rất hay. Trưa nay bạn muốn ăn gì?",
      roman: "jeong-mal jal-ha-syeo-sseo-yo! han-gu-geo ba-reu-mi a-ju jo-a-yo. o-neul jeom-si-me mwo meok-go si-peo-yo?",
      correction: null,
    });
  }

  const byTopic = {
    greeting: {
      ko: "아주 잘 말했어요! 오늘 날씨가 어때요? 기분이 좋아요?",
      vi: "Bạn nói rất tốt! Hôm nay thời tiết thế nào? Bạn thấy vui chứ?",
      roman: "a-ju jal mal-hae-sseo-yo! o-neul nal-ssi-ga eo-ttae-yo? gi-bu-ni jo-a-yo?",
    },
    cafe: {
      ko: "좋아요! 여기서 마실 거예요, 아니면 가지고 갈 거예요?",
      vi: "Tốt lắm! Bạn sẽ uống ở quán hay mang về?",
      roman: "jo-a-yo! yeo-gi-seo ma-sil geo-ye-yo, a-ni-myeon ga-ji-go gal geo-ye-yo?",
    },
    shopping: {
      ko: "잘 말했어요! 카드로 계산할까요, 현금으로 할까요?",
      vi: "Bạn nói tốt lắm! Bạn muốn thanh toán bằng thẻ hay tiền mặt?",
      roman: "jal mal-hae-sseo-yo! ka-deu-ro gye-san-hal-kka-yo, hyeon-geu-meu-ro hal-kka-yo?",
    },
    daily: {
      ko: "그렇군요! 오늘 저녁에는 무엇을 할 거예요?",
      vi: "Ra vậy! Tối nay bạn định làm gì?",
      roman: "geu-reo-kun-yo! o-neul jeo-nyeo-ge-neun mu-eo-seul hal geo-ye-yo?",
    },
  };

  return normalizeTeacherReply(byTopic[topicId] || byTopic.greeting);
}

export async function requestTeacherReply({ topic, level, memoryProfile, history, userMessage, onSlow }) {
  const proxyUrl = getActiveProxyUrl();

  // 프록시 미연결 시 안전하게 체험 모드 응답 반환 (크래시 0%)
  if (!proxyUrl) {
    await new Promise((r) => setTimeout(r, 420));
    return {
      ok: true,
      mode: "demo",
      reply: buildLocalDemoReply(topic, userMessage),
      memPayload: null,
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), APP_CONFIG.proxy.timeoutMs);
  const slowId = setTimeout(() => {
    if (typeof onSlow === "function") onSlow();
  }, APP_CONFIG.proxy.slowNoticeMs);

  try {
    const trimmedHistory = (history || [])
      .slice(-APP_CONFIG.proxy.maxHistoryTurns)
      .map((m) => ({
        role: m.role === "teacher" ? "assistant" : "user",
        content: m.role === "teacher" ? m.ko : m.text,
      }));

    const isNotebookChatWorker = /\/notebook\/chat\/?(\?.*)?$/i.test(proxyUrl);
    const levelBlock =
      level && level.systemPromptRule
        ? `\n[학습자 레벨 규칙 - ${level.labelKo} (${level.labelVi})]:\n${level.systemPromptRule}`
        : "";
    const memoryBlock = buildMemoryPromptBlock(memoryProfile);
    const topicHint =
      topic && topic.contextKo
        ? `\n[현재 시작 주제]: ${topic.category_ko} (${topic.contextKo})`
        : "";
    const composedSystemPrompt = [
      APP_CONFIG.llm.systemPrompt,
      levelBlock,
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
          topic: topic
            ? {
                id: topic.id,
                category_ko: topic.category_ko,
                category_vi: topic.category_vi,
                contextKo: topic.contextKo,
              }
            : null,
          level: level
            ? {
                id: level.id,
                labelKo: level.labelKo,
                labelVi: level.labelVi,
              }
            : null,
          systemPrompt: composedSystemPrompt,
          maxTokens: APP_CONFIG.llm.maxTokens,
          temperature: APP_CONFIG.llm.temperature,
          history: trimmedHistory,
          userMessage,
        };

    const res = await fetch(proxyUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify(requestBody),
    });

    if (!res.ok) {
      return {
        ok: false,
        mode: "proxy",
        error: `http_${res.status}`,
      };
    }

    const data = await res.json();
    // Worker 응답 형식 모두 지원: { reply }, { answer }(/notebook/chat), { content }(/chat), OpenAI choices
    if (data && data.reply && data.reply.ko) {
      const { memPayload } = extractMemoryFromRaw(String(data.reply.ko));
      return {
        ok: true,
        mode: "proxy",
        reply: normalizeTeacherReply(data.reply),
        memPayload: data.memPayload || memPayload,
      };
    }
    const rawContent =
      (data &&
        (data.answer ||
          data.content ||
          (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content))) ||
      "";
    const { cleanText, memPayload } = extractMemoryFromRaw(rawContent);
    const parsed = tryParseJsonReply(cleanText);
    if (!parsed || !parsed.ko) {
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
    return {
      ok: false,
      mode: "proxy",
      error: isTimeout ? "timeout" : "network",
    };
  } finally {
    clearTimeout(timeoutId);
    clearTimeout(slowId);
  }
}
