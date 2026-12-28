// ============================================================================
// 🎙️ src/stt.js — 브라우저 내장 무료 한국어 음성인식 (Web Speech API)
// ★ 프라이버시: 오디오 녹음/저장/외부전송 0% (실시간 텍스트 인식 후 즉시 폐기)
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js";

function getRecognitionCtor() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function isSttSupported() {
  return Boolean(getRecognitionCtor());
}

export function createKoreanRecognizer({ onStart, onInterim, onResult, onError, onEnd }) {
  const Ctor = getRecognitionCtor();
  if (!Ctor) {
    return {
      supported: false,
      start: () => {
        if (typeof onError === "function") onError("unsupported");
      },
      stop: () => {},
      abort: () => {},
    };
  }

  let rec = null;
  let active = false;
  let finalText = "";
  let gotResult = false;
  let timer = null;

  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  function start() {
    if (active) return;
    finalText = "";
    gotResult = false;

    try {
      rec = new Ctor();
      rec.lang = APP_CONFIG.stt.lang;
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = APP_CONFIG.stt.maxAlternatives;
    } catch (_e) {
      if (typeof onError === "function") onError("init-failed");
      return;
    }

    active = true;
    clearTimer();
    timer = setTimeout(() => {
      if (active && rec) {
        try {
          rec.stop();
        } catch (_e) {
          /* ignore */
        }
      }
    }, APP_CONFIG.stt.listenTimeoutMs);

    rec.onstart = () => {
      if (typeof onStart === "function") onStart();
    };

    rec.onresult = (event) => {
      let interim = "";
      let combinedFinal = "";
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        const txt = res && res[0] ? String(res[0].transcript || "").trim() : "";
        if (!txt) continue;
        if (res.isFinal) {
          combinedFinal = (combinedFinal + " " + txt).trim();
        } else {
          interim = (interim + " " + txt).trim();
        }
      }

      if (combinedFinal) {
        finalText = combinedFinal;
        gotResult = true;
      }
      if (interim && typeof onInterim === "function") {
        onInterim(interim);
      } else if (finalText && typeof onInterim === "function") {
        onInterim(finalText);
      }
    };

    rec.onerror = (event) => {
      clearTimer();
      const code = (event && event.error) || "unknown";
      if (code === "aborted") return;
      active = false;
      if (typeof onError === "function") onError(code);
    };

    rec.onend = () => {
      clearTimer();
      const wasActive = active;
      active = false;
      if (typeof onEnd === "function") onEnd();

      const cleaned = finalText.trim();
      if (wasActive && gotResult && cleaned.length >= APP_CONFIG.stt.minUtteranceChars) {
        if (typeof onResult === "function") onResult(cleaned);
      } else if (wasActive && !gotResult) {
        if (typeof onError === "function") onError("no-speech");
      }
    };

    try {
      rec.start();
    } catch (_e) {
      clearTimer();
      active = false;
      if (typeof onError === "function") onError("start-failed");
    }
  }

  function stop() {
    clearTimer();
    if (rec && active) {
      try {
        rec.stop();
      } catch (_e) {
        /* ignore */
      }
    }
  }

  function abort() {
    clearTimer();
    active = false;
    if (rec) {
      try {
        rec.abort();
      } catch (_e) {
        /* ignore */
      }
    }
  }

  return {
    supported: true,
    isActive: () => active,
    start,
    stop,
    abort,
  };
}
