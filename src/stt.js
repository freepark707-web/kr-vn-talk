// ============================================================================
// 🎙️ src/stt.js — 브라우저 내장 무료 한국어 음성인식 (Web Speech API)
// ★ 프라이버시: 오디오 녹음/저장/외부전송 0% (실시간 텍스트 인식 후 즉시 폐기)
// ★ iOS Safari 대응:
//   - iOS Safari는 isFinal=true를 보내지 않고 interim만 남긴 채 onend가 뜨는 경우가 많아
//     finalText가 비어도 lastInterim을 자동 채택해 '계속 다시 말하세요' 루프를 방지합니다.
//   - 말이 멈춘 뒤 2.2초 무음 시 자동 종료(silence auto-stop)로 아이폰 사용성 개선.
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
      isActive: () => false,
      start: () => {
        if (typeof onError === "function") onError("unsupported");
      },
      stop: () => {},
      abort: () => {},
    };
  }

  let rec = null;
  let active = false;
  let abortedByUser = false;
  let delivered = false;
  let finalText = "";
  let lastInterim = "";
  let maxTimer = null;
  let silenceTimer = null;

  const clearTimers = () => {
    if (maxTimer) {
      clearTimeout(maxTimer);
      maxTimer = null;
    }
    if (silenceTimer) {
      clearTimeout(silenceTimer);
      silenceTimer = null;
    }
  };

  function deliverIfReady() {
    if (delivered || abortedByUser) return false;
    const cleaned = (finalText || lastInterim).trim();
    if (cleaned.length >= APP_CONFIG.stt.minUtteranceChars) {
      delivered = true;
      if (typeof onResult === "function") onResult(cleaned);
      return true;
    }
    return false;
  }

  function armSilenceAutoStop() {
    if (silenceTimer) clearTimeout(silenceTimer);
    // 말이 잡힌 뒤 2.2초간 새 음절이 없으면 자동 종료해 iOS에서 멈추는 현상 방지
    silenceTimer = setTimeout(() => {
      if (active && rec && (finalText || lastInterim)) {
        try {
          rec.stop();
        } catch (_e) {
          /* ignore */
        }
      }
    }, 2200);
  }

  function start() {
    if (active) return;
    finalText = "";
    lastInterim = "";
    abortedByUser = false;
    delivered = false;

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
    clearTimers();
    maxTimer = setTimeout(() => {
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
      }
      const mergedDisplay = [combinedFinal, interim].filter(Boolean).join(" ").trim();
      if (mergedDisplay) {
        lastInterim = mergedDisplay;
        if (typeof onInterim === "function") onInterim(mergedDisplay);
        armSilenceAutoStop();
      }
    };

    rec.onerror = (event) => {
      clearTimers();
      const code = (event && event.error) || "unknown";
      if (abortedByUser || code === "aborted") {
        active = false;
        return;
      }
      // iOS Safari: 이미 음성이 잡혀 있는데 no-speech 에러가 뒤따르면 버리지 않고 결과 채택!
      if ((code === "no-speech" || code === "audio-capture") && (finalText || lastInterim)) {
        active = false;
        if (typeof onEnd === "function") onEnd();
        deliverIfReady();
        return;
      }
      active = false;
      if (typeof onEnd === "function") onEnd();
      if (typeof onError === "function") onError(code);
    };

    rec.onend = () => {
      clearTimers();
      const wasActive = active;
      active = false;
      if (typeof onEnd === "function") onEnd();

      if (!wasActive || abortedByUser || delivered) return;
      const ok = deliverIfReady();
      if (!ok && typeof onError === "function") {
        onError("no-speech");
      }
    };

    try {
      rec.start();
    } catch (_e) {
      clearTimers();
      active = false;
      if (typeof onError === "function") onError("start-failed");
    }
  }

  function stop() {
    clearTimers();
    if (rec && active) {
      try {
        rec.stop();
      } catch (_e) {
        /* ignore */
      }
    }
  }

  function abort() {
    clearTimers();
    abortedByUser = true;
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
