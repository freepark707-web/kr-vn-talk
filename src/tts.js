// ============================================================================
// 🔊 src/tts.js — 브라우저 내장 무료 한국어 TTS (일반 / 천천히)
// ★ freepark707-web/kr-vn-tutor/app.js (L595~603, L661~730, L793~842)의
//   검증된 TTS 로직을 복사·발췌하여 kr-vn-talk 전용 모듈로 정리했습니다.
//   (외부 유료 TTS API 0% — 100% 브라우저 SpeechSynthesis ko-KR 무료 사용)
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js";

const IS_IOS =
  typeof navigator !== "undefined" &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

let speechSynthUnlocked = false;
let speakToken = 0;
let pendingDone = null;

// kr-vn-tutor/app.js L595~603 발췌 (레벨별 기본 속도 + 천천히 배율 + iOS 보정)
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

// kr-vn-tutor/app.js L664~694 발췌 (iOS Safari 첫 사용자 제스처 언락)
export function unlockSpeechSynthesis() {
  if (speechSynthUnlocked || !("speechSynthesis" in window)) return;
  speechSynthUnlocked = true;
  try {
    const silent = new SpeechSynthesisUtterance("");
    silent.volume = 0;
    window.speechSynthesis.speak(silent);
  } catch (_e) {
    /* ignore */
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

// kr-vn-tutor/app.js L696~711 발췌 (한국어 최적 보이스 우선 선택)
export function pickBestKoreanVoice() {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  const matching = voices.filter((v) =>
    (v.lang || "").toLowerCase().startsWith("ko")
  );
  if (!matching.length) return null;
  for (const kw of APP_CONFIG.tts.preferredVoices) {
    const hit = matching.find((v) => (v.name || "").toLowerCase().includes(kw));
    if (hit) return hit;
  }
  return matching[0];
}

export function hasKoreanVoice() {
  return Boolean(pickBestKoreanVoice());
}

export function isTtsSupported() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

// kr-vn-tutor/app.js L713~730 발췌 (긴 문장 자연 분절)
export function splitTtsChunks(text, maxLen = APP_CONFIG.tts.maxChunkLen) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const parts = clean.split(/(?<=[.!?。,;])\s+/);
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

export function stopKoreanSpeech() {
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

// kr-vn-tutor/app.js L793~842 발췌 (단일 청크 발화 + Android 40ms 딜레이 / iOS 동기 실행)
function speakSingleChunk(chunk, slow, baseRate, myToken) {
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
    const timer = setTimeout(() => done(false), APP_CONFIG.tts.utterTimeoutMs);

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
      utter.lang = APP_CONFIG.tts.lang;
      const best = pickBestKoreanVoice();
      if (best) {
        try {
          utter.voice = best;
        } catch (_vErr) {
          /* ignore incompatible voice object */
        }
      }
      utter.rate = getTtsRate(slow, baseRate);
      utter.pitch = APP_CONFIG.tts.pitch;
      utter.volume = APP_CONFIG.tts.volume;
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
        window.speechSynthesis.speak(utter);
      } catch (_e) {
        done(false);
      }
    };

    if (IS_IOS) {
      doSpeak();
    } else {
      setTimeout(doSpeak, APP_CONFIG.tts.androidPostCancelDelayMs);
    }
  });
}

export async function speakKorean(text, { slow = false, baseRate = null, onStart, onEnd } = {}) {
  stopKoreanSpeech();
  const chunks = splitTtsChunks(text);
  if (!chunks.length || !isTtsSupported()) {
    if (typeof onEnd === "function") onEnd(false);
    return { ok: false, fallbackVoice: false };
  }

  unlockSpeechSynthesis();
  const myToken = speakToken;
  const fallbackVoice = !hasKoreanVoice();
  if (typeof onStart === "function") onStart();

  let ok = true;
  for (const chunk of chunks) {
    if (myToken !== speakToken) {
      ok = false;
      break;
    }
    const res = await speakSingleChunk(chunk, slow, baseRate, myToken);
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
