// ============================================================================
// 🔊 src/tts.js — 브라우저 내장 무료 양방향 TTS (한국어 ko-KR / 베트남어 vi-VN)
// ★ freepark707-web/kr-vn-tutor/app.js (L661~730, L793~842) 검증 완료 원본 로직 그대로 복구
//   (아이폰 Safari에서 검증된 unlockSpeechSynthesis + 동기 speak() + 40ms Android 딜레이)
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js?v=18.0.0";

const IS_IOS =
  typeof navigator !== "undefined" &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

let speechSynthUnlocked = false;
let speakToken = 0;
let pendingDone = null;

export function getTtsRate(slow = false, baseRate = null) {
  const cfg = APP_CONFIG.tts;
  const normal =
    typeof baseRate === "number" && Number.isFinite(baseRate) && baseRate > 0
      ? baseRate
      : cfg.normalRate;
  const base = slow
    ? Math.max(cfg.minSlowRate, Number((normal * cfg.slowMultiplier).toFixed(2)))
    : Number(normal.toFixed(2));
  return IS_IOS
    ? Math.max(cfg.minIosRate, Number((base * cfg.iosRateFactor).toFixed(2)))
    : base;
}

export function unlockSpeechSynthesis() {
  if (speechSynthUnlocked || !isTtsSupported()) return;
  speechSynthUnlocked = true;
  try {
    const silent = new SpeechSynthesisUtterance("");
    silent.volume = 0;
    window.speechSynthesis.speak(silent);
  } catch (_e) {
    /* ignore */
  }
}

export function primeTtsInGesture() {
  unlockSpeechSynthesis();
  if (isTtsSupported()) {
    try {
      if (window.speechSynthesis.paused) window.speechSynthesis.resume();
    } catch (_e) {
      /* ignore */
    }
  }
}

export function bindFirstGestureUnlock() {
  const onFirstGesture = () => {
    unlockSpeechSynthesis();
    document.removeEventListener("touchstart", onFirstGesture, true);
    document.removeEventListener("pointerdown", onFirstGesture, true);
  };
  document.addEventListener("touchstart", onFirstGesture, { capture: true, passive: true });
  document.addEventListener("pointerdown", onFirstGesture, { capture: true, passive: true });
}

// kr-vn-tutor/app.js L696~711 발췌 (한국어 / 베트남어 북부 하노이 우선 보이스 선택)
export function pickBestVoice(lang = "ko-KR") {
  if (!isTtsSupported()) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  const isVi = String(lang || "").toLowerCase().startsWith("vi");
  const prefix = isVi ? "vi" : "ko";
  const preferred = isVi
    ? (APP_CONFIG.tts.preferredVoicesVi || ["google", "an", "hanoi", "north", "linh"])
    : (APP_CONFIG.tts.preferredVoices || ["sunhi", "injoon", "yuna", "sora", "google"]);

  const matching = voices.filter((v) =>
    (v.lang || "").toLowerCase().startsWith(prefix)
  );
  if (!matching.length) return null;
  for (const kw of preferred) {
    const hit = matching.find((v) => (v.name || "").toLowerCase().includes(kw));
    if (hit) return hit;
  }
  return matching[0];
}

export function pickBestKoreanVoice() {
  return pickBestVoice("ko-KR");
}

export function hasVoiceForLang(lang = "ko-KR") {
  return Boolean(pickBestVoice(lang));
}

export function hasKoreanVoice() {
  return hasVoiceForLang("ko-KR");
}

export function isTtsSupported() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function splitTtsChunks(text, maxLen = APP_CONFIG.tts.maxChunkLen) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  // iOS Safari 전 버전 호환 문장 분할 (lookbehind 미사용)
  const parts = (clean.match(/[^.!?。,;]+[.!?。,;]*/g) || [clean])
    .map((s) => s.trim())
    .filter(Boolean);
  const out = [];
  let cur = "";
  for (const p of parts) {
    if ((cur + " " + p).trim().length <= maxLen) {
      cur = (cur + " " + p).trim();
    } else {
      if (cur) out.push(cur);
      cur = p.slice(0, maxLen);
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function stopSpeech() {
  speakToken += 1;
  if (pendingDone) {
    const fn = pendingDone;
    pendingDone = null;
    try {
      fn(false);
    } catch (_e) {
      /* ignore */
    }
  }
  if (isTtsSupported()) {
    try {
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        window.speechSynthesis.cancel();
      }
    } catch (_e) {
      /* ignore */
    }
  }
}

export function stopKoreanSpeech() {
  stopSpeech();
}

function speakSingleChunk(chunk, lang, slow, baseRate, myToken, onBoundary) {
  return new Promise((resolve) => {
    if (!chunk || !isTtsSupported() || myToken !== speakToken) {
      resolve(false);
      return;
    }
    let settled = false;
    const done = (ok = true) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (pendingDone === done) pendingDone = null;
      resolve(ok);
    };
    pendingDone = done;
    // iOS Safari가 간헐적으로 utter.onend를 누락해도 문장 길이에 맞춰 자연스럽게 종료->자동듣기 연결
    const smartTimeoutMs = Math.min(
      APP_CONFIG.tts.utterTimeoutMs,
      Math.max(3000, Math.round(String(chunk).length * 240 + 1800))
    );
    const timer = setTimeout(() => done(true), smartTimeoutMs);

    try {
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        window.speechSynthesis.cancel();
      }
    } catch (_e) {
      /* ignore */
    }

    let utter;
    try {
      utter = new SpeechSynthesisUtterance(chunk);
      utter.lang = lang || APP_CONFIG.tts.lang;
      const best = pickBestVoice(utter.lang);
      if (best) {
        try {
          utter.voice = best;
        } catch (_vErr) {
          /* ignore */
        }
      }
      utter.rate = getTtsRate(slow, baseRate);
      utter.pitch = APP_CONFIG.tts.pitch;
      utter.volume = APP_CONFIG.tts.volume;
      utter.onboundary = () => {
        if (myToken === speakToken && typeof onBoundary === "function") {
          onBoundary();
        }
      };
      utter.onend = () => done(true);
      utter.onerror = () => done(false);
    } catch (_e) {
      done(false);
      return;
    }

    const doSpeak = () => {
      if (myToken !== speakToken || settled) {
        done(false);
        return;
      }
      try {
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
        window.speechSynthesis.speak(utter);
      } catch (_e) {
        done(false);
      }
    };

    if (IS_IOS) {
      doSpeak();
    } else {
      setTimeout(doSpeak, 40);
    }
  });
}

export async function speakText(
  text,
  { lang = "ko-KR", slow = false, baseRate = null, onStart, onBoundary, onEnd } = {}
) {
  stopSpeech();
  const chunks = splitTtsChunks(text);
  if (!chunks.length || !isTtsSupported()) {
    if (typeof onEnd === "function") onEnd(false);
    return { ok: false, fallbackVoice: false };
  }

  unlockSpeechSynthesis();
  const myToken = speakToken;
  const fallbackVoice = !hasVoiceForLang(lang);
  if (typeof onStart === "function") onStart();

  let ok = true;
  for (const chunk of chunks) {
    if (myToken !== speakToken) {
      ok = false;
      break;
    }
    const res = await speakSingleChunk(chunk, lang, slow, baseRate, myToken, onBoundary);
    if (!res) {
      ok = false;
      break;
    }
  }

  if (myToken === speakToken && typeof onEnd === "function") {
    onEnd(ok);
  }
  return { ok, fallbackVoice };
}

export async function speakKorean(text, opts = {}) {
  return speakText(text, { ...opts, lang: "ko-KR" });
}

// ============================================================================
// 🌐 혼합 언어(베트남어 + 한국어) 분절 TTS — 구간별 언어·보이스 자동 전환
// ★ 비세임/립싱크(onStart / onBoundary / onEnd)를 전체 구간에 걸쳐 끊김 없이 유지!
// ============================================================================
export function splitMixedLanguageSegments(text, { defaultLang = "vi-VN" } = {}) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];

  const hasKo = /[가-힣]/.test(clean);
  const hasVi = /[A-Za-zÀ-ỹđĐ]/.test(clean);
  if (hasKo && !hasVi) return [{ lang: "ko-KR", text: clean }];
  if (hasVi && !hasKo) return [{ lang: "vi-VN", text: clean }];
  if (!hasKo && !hasVi) return [{ lang: defaultLang, text: clean }];

  // 문자 스크립트 경계까지 분절 (예: '"làm ơn"을' -> '"làm ơn"' [vi-VN] + '을' [ko-KR])
  const pieces =
    clean.match(/[가-힣]+|[A-Za-zÀ-ỹđĐ]+|[^가-힣A-Za-zÀ-ỹđĐ]+/g) || [clean];
  const segments = [];
  let curLang = null;
  let curBuf = "";

  const flush = () => {
    const trimmed = curBuf.trim();
    if (trimmed) {
      segments.push({ lang: curLang || defaultLang, text: trimmed });
    }
    curBuf = "";
  };

  for (const part of pieces) {
    const isKo = /[가-힣]/.test(part);
    const isVi = /[A-Za-zÀ-ỹđĐ]/.test(part);
    if (!isKo && !isVi) {
      // 공백·구두점·따옴표는 현재 구간에 자연스럽게 붙임
      curBuf += part;
      continue;
    }
    const nextLang = isKo ? "ko-KR" : "vi-VN";
    if (curLang && nextLang !== curLang && curBuf.trim()) {
      flush();
    }
    curLang = nextLang;
    curBuf += part;
  }
  flush();
  return segments;
}

export async function speakMixedSegments(
  rawSegments,
  { slow = false, baseRate = null, onStart, onSegmentStart, onBoundary, onEnd } = {}
) {
  stopSpeech();
  const normalized = [];
  (Array.isArray(rawSegments) ? rawSegments : []).forEach((seg) => {
    if (!seg || !seg.text) return;
    const baseLang = seg.lang || "ko-KR";
    const subParts = splitMixedLanguageSegments(seg.text, { defaultLang: baseLang });
    subParts.forEach((sp) => {
      if (sp.text) {
        normalized.push({
          lang: sp.lang || baseLang,
          text: sp.text,
          role: seg.role || "target",
        });
      }
    });
  });

  if (!normalized.length || !isTtsSupported()) {
    if (typeof onEnd === "function") onEnd(false);
    return { ok: false, fallbackVoice: false, spokenSegments: [] };
  }

  unlockSpeechSynthesis();
  const myToken = speakToken;
  let fallbackVoice = false;
  const spokenSegments = [];
  if (typeof onStart === "function") onStart();

  let ok = true;
  for (let i = 0; i < normalized.length; i += 1) {
    if (myToken !== speakToken) {
      ok = false;
      break;
    }
    const seg = normalized[i];
    if (!hasVoiceForLang(seg.lang)) fallbackVoice = true;
    const segSlow = Boolean(slow && seg.role !== "coach");
    const segRate = seg.role === "coach" ? Math.max(0.92, Number(baseRate || APP_CONFIG.tts.normalRate)) : baseRate;
    const chunks = splitTtsChunks(seg.text);

    if (typeof onSegmentStart === "function") {
      onSegmentStart(seg, i);
    }
    spokenSegments.push({ lang: seg.lang, role: seg.role, text: seg.text });

    for (const chunk of chunks) {
      if (myToken !== speakToken) {
        ok = false;
        break;
      }
      const res = await speakSingleChunk(chunk, seg.lang, segSlow, segRate, myToken, onBoundary);
      if (!res) {
        ok = false;
        break;
      }
    }
    if (!ok) break;
  }

  if (myToken === speakToken && typeof onEnd === "function") {
    onEnd(ok);
  }
  return { ok, fallbackVoice, spokenSegments };
}
