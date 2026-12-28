// ============================================================================
// 🔊 src/tts.js — 브라우저 내장 무료 양방향 TTS (한국어 ko-KR / 베트남어 vi-VN)
// ★ iPhone Safari + Samsung Galaxy Chrome/Samsung Internet 무음 버그 수정:
//   - pointerdown 빈 발화 제거 (첫 클릭 시 speak()와 충돌해 소리 삼키는 버그 원인 제거)
//   - 대기 중일 때는 cancel() 생략 + 0ms 동기 speak()로 모바일 사용자 제스처 100% 보존
//   - speechSynthesis.resume() 호출로 Chrome/Android 일시정지 먹통 해제
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js";

const IS_IOS =
  typeof navigator !== "undefined" &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

let speakToken = 0;
let pendingDone = null;
let iosAutoplayPrimed = false;

// iOS Safari에서 await fetch() 이후 비동기 TTS 자동재생이 막히지 않도록
// 사용자가 질문 전송/힌트 탭을 누른 제스처 안에서 1회만 무음 언락 수행
export function primeTtsInGesture() {
  if (!isTtsSupported()) return;
  try {
    if (window.speechSynthesis.paused) window.speechSynthesis.resume();
    if (IS_IOS && !iosAutoplayPrimed && !window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
      iosAutoplayPrimed = true;
      const u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      u.rate = 2;
      window.speechSynthesis.speak(u);
    }
  } catch (_e) {
    /* ignore */
  }
}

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

// 보이스 목록만 안전하게 미리 워밍업 (빈 발화를 speak()하지 않아 첫 클릭 TTS와 충돌 0%)
export function unlockSpeechSynthesis() {
  if (!isTtsSupported()) return;
  try {
    window.speechSynthesis.getVoices();
  } catch (_e) {
    /* ignore */
  }
}

export function bindFirstGestureUnlock() {
  unlockSpeechSynthesis();
  const onFirstGesture = () => {
    unlockSpeechSynthesis();
    document.removeEventListener("touchstart", onFirstGesture, true);
    document.removeEventListener("pointerdown", onFirstGesture, true);
  };
  document.addEventListener("touchstart", onFirstGesture, { capture: true, passive: true });
  document.addEventListener("pointerdown", onFirstGesture, { capture: true, passive: true });
}

// kr-vn-tutor/app.js 발췌 (한국어 / 베트남어 북부 하노이 우선 보이스 선택)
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
  // 로컬 보이스 우선 선호 (모바일 오프라인·지연 시 무음 방지)
  for (const kw of preferred) {
    const hit = matching.find((v) => (v.name || "").toLowerCase().includes(kw));
    if (hit) return hit;
  }
  const localFirst = matching.find((v) => v.localService);
  return localFirst || matching[0];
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
  // iOS Safari 구버전 호환: lookbehind 정규식 미사용!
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

function speakSingleChunk(chunk, lang, slow, baseRate, myToken, hadActiveBefore, skipVoiceObj = false) {
  return new Promise((resolve) => {
    if (!chunk || !isTtsSupported() || myToken !== speakToken) {
      resolve(false);
      return;
    }
    let settled = false;
    let started = false;
    let iosVoiceWatchdog = null;
    const done = (ok = true) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (iosVoiceWatchdog) clearTimeout(iosVoiceWatchdog);
      if (pendingDone === done) pendingDone = null;
      resolve(ok);
    };
    pendingDone = done;
    const timer = setTimeout(() => done(false), APP_CONFIG.tts.utterTimeoutMs);

    let utter;
    let assignedVoice = false;
    try {
      utter = new SpeechSynthesisUtterance(chunk);
      utter.lang = lang || APP_CONFIG.tts.lang;
      if (!skipVoiceObj) {
        const best = pickBestVoice(utter.lang);
        if (best) {
          try {
            utter.voice = best;
            assignedVoice = true;
          } catch (_vErr) {
            /* ignore */
          }
        }
      }
      utter.rate = getTtsRate(slow, baseRate);
      utter.pitch = APP_CONFIG.tts.pitch;
      utter.volume = APP_CONFIG.tts.volume;
      utter.onstart = () => {
        started = true;
        iosAutoplayPrimed = true;
        if (iosVoiceWatchdog) {
          clearTimeout(iosVoiceWatchdog);
          iosVoiceWatchdog = null;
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
        // iOS Safari에서 발화가 시작되지 않으면 1.2초 후 기본 음성 재시도 / 그래도 무응답이면 1.5초 후 빠르게 종료(speaking 고착 방지)
        if (IS_IOS) {
          if (assignedVoice && !skipVoiceObj) {
            iosVoiceWatchdog = setTimeout(() => {
              if (!started && !settled && myToken === speakToken) {
                settled = true;
                clearTimeout(timer);
                if (pendingDone === done) pendingDone = null;
                try { window.speechSynthesis.cancel(); } catch (_e) { /* ignore */ }
                speakSingleChunk(chunk, lang, slow, baseRate, myToken, false, true).then(resolve);
              }
            }, 1200);
          } else {
            iosVoiceWatchdog = setTimeout(() => {
              if (!started && !settled && myToken === speakToken) {
                done(false);
              }
            }, 1500);
          }
        }
      } catch (_e) {
        done(false);
      }
    };

    // ★ 기존 재생을 막 중단한 Android에서만 120ms 대기, 그 외엔 0ms 동기 호출(제스처 보존!)
    if (!IS_IOS && hadActiveBefore) {
      setTimeout(doSpeak, APP_CONFIG.tts.androidPostCancelDelayMs || 120);
    } else {
      doSpeak();
    }
  });
}

export async function speakText(
  text,
  { lang = "ko-KR", slow = false, baseRate = null, onStart, onEnd } = {}
) {
  const hadActive =
    isTtsSupported() &&
    Boolean(window.speechSynthesis.speaking || window.speechSynthesis.pending);

  stopSpeech();
  const chunks = splitTtsChunks(text);
  if (!chunks.length || !isTtsSupported()) {
    if (typeof onEnd === "function") onEnd(false);
    return { ok: false, fallbackVoice: false };
  }

  const myToken = speakToken;
  const fallbackVoice = !hasVoiceForLang(lang);
  if (typeof onStart === "function") onStart();

  let ok = true;
  for (let i = 0; i < chunks.length; i += 1) {
    if (myToken !== speakToken) {
      ok = false;
      break;
    }
    const res = await speakSingleChunk(chunks[i], lang, slow, baseRate, myToken, i === 0 && hadActive);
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
