// ============================================================================
// 🎙️ src/stt.js — 브라우저 내장 무료 양방향 음성인식 (Web Speech API)
// ★ 프라이버시: 오디오 녹음/저장/외부전송 0% (실시간 텍스트 인식 후 즉시 폐기)
// ★ 모바일(iOS Safari + Android Chrome) '다시 말해 주세요' 루프 완전 대응:
//   1) isFinal 수신 시 650ms 빠른 확정(finalCommitTimer) — onend 지연/유실 방지
//   2) iOS Safari interim-only 구조 대응 — finalText 비어도 lastInterim 자동 채택
//   3) 수동 종료(stop) 및 onerror(aborted/no-speech/audio-capture) 시 캡처된 텍스트 즉시 구출
//   4) iOS TTS 직후 AVAudioSession 데드락 대응 — 1.6s watchdog + getUserMedia 즉시해제 프라이밍 + 단축언어(ko/vi) 재시도
//   5) Android Chrome 초기 1~2초 조기 no-speech 자동 재시작(최대 2회) + 중복 세그먼트 필터링
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js";

const IS_IOS =
  typeof navigator !== "undefined" &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

function getRecognitionCtor() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function isSttSupported() {
  return Boolean(getRecognitionCtor());
}

export function isIosDevice() {
  return IS_IOS;
}

export function isIosStandalonePwa() {
  if (!IS_IOS || typeof window === "undefined") return false;
  return Boolean(
    window.navigator.standalone ||
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches)
  );
}

// iOS Safari에서 TTS 재생 직후 AVAudioSession이 playback에 묶여 마이크가 먹통이 되는 현상 해제
// (스트림을 1ms 열어 오디오 세션만 전환하고 즉시 트랙 종료 — 녹음/저장 0%)
async function primeIosAudioSessionForMic() {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== "function"
  ) {
    return false;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((tr) => tr.stop());
    return true;
  } catch (_e) {
    return false;
  }
}

function detachRec(r) {
  if (!r) return;
  try {
    r.onstart = null;
    r.onresult = null;
    r.onerror = null;
    r.onend = null;
  } catch (_e) {
    /* ignore */
  }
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
  let sessionToken = 0;
  let sessionStartedAt = 0;
  let activeLang = APP_CONFIG.stt.lang;
  let retryCount = 0;
  let iosPrimedInSession = false;
  let didStartNotified = false;
  let finalText = "";
  let lastInterim = "";

  let maxTimer = null;
  let silenceTimer = null;
  let finalCommitTimer = null;
  let iosStartWatchdog = null;
  let retryDelayTimer = null;

  const clearTimers = () => {
    [maxTimer, silenceTimer, finalCommitTimer, iosStartWatchdog, retryDelayTimer].forEach((t) => {
      if (t) clearTimeout(t);
    });
    maxTimer = null;
    silenceTimer = null;
    finalCommitTimer = null;
    iosStartWatchdog = null;
    retryDelayTimer = null;
  };

  function getCapturedText() {
    return (finalText || lastInterim || "").trim();
  }

  function finishAndDeliver(myToken) {
    if (myToken !== sessionToken || delivered || abortedByUser) return false;
    const cleaned = getCapturedText();
    if (cleaned.length < (APP_CONFIG.stt.minUtteranceChars || 1)) return false;

    delivered = true;
    active = false;
    clearTimers();
    const cur = rec;
    rec = null;
    if (cur) {
      detachRec(cur);
      try {
        cur.stop();
      } catch (_e) {
        try {
          cur.abort();
        } catch (_e2) {
          /* ignore */
        }
      }
    }
    if (typeof onEnd === "function") onEnd();
    if (typeof onResult === "function") onResult(cleaned);
    return true;
  }

  function armSilenceAutoStop(myToken) {
    if (silenceTimer) clearTimeout(silenceTimer);
    const delay = APP_CONFIG.stt.silenceAutoStopMs || 2000;
    silenceTimer = setTimeout(() => {
      if (myToken !== sessionToken || !active || delivered) return;
      if (getCapturedText()) {
        finishAndDeliver(myToken);
      }
    }, delay);
  }

  function armFinalCommit(myToken) {
    if (finalCommitTimer) clearTimeout(finalCommitTimer);
    const delay = APP_CONFIG.stt.finalCommitDelayMs || 650;
    finalCommitTimer = setTimeout(() => {
      if (myToken !== sessionToken || !active || delivered) return;
      if (getCapturedText()) {
        finishAndDeliver(myToken);
      }
    }, delay);
  }

  function launchAttempt(myToken, useShortLang = false) {
    if (myToken !== sessionToken || !active || abortedByUser || delivered) return;

    if (rec) {
      detachRec(rec);
      try {
        rec.abort();
      } catch (_e) {
        /* ignore */
      }
      rec = null;
    }

    let instance;
    try {
      instance = new Ctor();
      const shortLang = String(activeLang || "ko-KR").split("-")[0];
      instance.lang = useShortLang ? shortLang : activeLang;
      instance.interimResults = true;
      instance.continuous = false;
      instance.maxAlternatives = APP_CONFIG.stt.maxAlternatives || 1;
    } catch (_e) {
      clearTimers();
      active = false;
      if (typeof onEnd === "function") onEnd();
      if (typeof onError === "function") onError("init-failed");
      return;
    }

    rec = instance;
    let instanceStarted = false;

    const triggerIosRecovery = async (reasonCode) => {
      if (myToken !== sessionToken || !active || abortedByUser || delivered) return;
      if (getCapturedText()) {
        finishAndDeliver(myToken);
        return;
      }
      if (IS_IOS && !iosPrimedInSession) {
        iosPrimedInSession = true;
        detachRec(instance);
        try {
          instance.abort();
        } catch (_e) {
          /* ignore */
        }
        rec = null;
        await primeIosAudioSessionForMic();
        if (myToken !== sessionToken || !active || abortedByUser || delivered) return;
        retryDelayTimer = setTimeout(() => {
          launchAttempt(myToken, true);
        }, 180);
        return;
      }
      clearTimers();
      active = false;
      rec = null;
      if (typeof onEnd === "function") onEnd();
      if (typeof onError === "function") onError(reasonCode || "no-speech");
    };

    const canSilentRetryOnAndroid = (code) => {
      if (IS_IOS) return false;
      const maxRetries = APP_CONFIG.stt.maxSilentRetries ?? 2;
      const windowMs = APP_CONFIG.stt.androidRetryWindowMs || 5500;
      const elapsed = Date.now() - sessionStartedAt;
      const retryableCode = code === "no-speech" || code === "audio-capture" || code === "aborted" || code === "end-empty";
      return retryableCode && retryCount < maxRetries && elapsed < windowMs && !getCapturedText();
    };

    if (IS_IOS) {
      if (iosStartWatchdog) clearTimeout(iosStartWatchdog);
      iosStartWatchdog = setTimeout(() => {
        if (myToken !== sessionToken || !active || delivered) return;
        if (!instanceStarted && !getCapturedText()) {
          triggerIosRecovery("audio-capture");
        }
      }, APP_CONFIG.stt.iosStartWatchdogMs || 1600);
    }

    instance.onstart = () => {
      if (myToken !== sessionToken) return;
      instanceStarted = true;
      if (iosStartWatchdog) {
        clearTimeout(iosStartWatchdog);
        iosStartWatchdog = null;
      }
      if (!didStartNotified) {
        didStartNotified = true;
        if (typeof onStart === "function") onStart();
      }
    };

    instance.onresult = (event) => {
      if (myToken !== sessionToken || abortedByUser || delivered) return;
      instanceStarted = true;
      if (iosStartWatchdog) {
        clearTimeout(iosStartWatchdog);
        iosStartWatchdog = null;
      }
      if (!didStartNotified) {
        didStartNotified = true;
        if (typeof onStart === "function") onStart();
      }

      const pieces = [];
      let hasFinal = false;
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        const txt = res && res[0] ? String(res[0].transcript || "").trim() : "";
        if (!txt) continue;
        if (res.isFinal) hasFinal = true;
        // Android Chrome 간헐적 동일 세그먼트 중복 방지
        if (pieces.length && pieces[pieces.length - 1] === txt) continue;
        pieces.push(txt);
      }

      const merged = pieces.join(" ").trim();
      if (!merged) return;

      lastInterim = merged;
      if (hasFinal) {
        finalText = merged;
      }
      if (typeof onInterim === "function") onInterim(merged);

      // isFinal 수신 시 650ms 후 빠르게 확정(onend 지연·유실 방지), interim만 있으면 2초 무음 확정
      if (hasFinal) {
        armFinalCommit(myToken);
      }
      armSilenceAutoStop(myToken);
    };

    instance.onerror = (event) => {
      if (myToken !== sessionToken || abortedByUser || delivered) return;
      const code = (event && event.error) || "unknown";

      // ★ 이미 인식된 음성이 있으면 어떤 에러(aborted/no-speech/audio-capture)가 떠도 절대 버리지 않고 즉시 채택!
      if (getCapturedText()) {
        finishAndDeliver(myToken);
        return;
      }

      // 권한 거부·네트워크 오류는 즉시 사용자에게 안내
      if (code === "not-allowed" || code === "service-not-allowed" || code === "network") {
        clearTimers();
        active = false;
        rec = null;
        if (typeof onEnd === "function") onEnd();
        if (typeof onError === "function") onError(code);
        return;
      }

      // iOS TTS 직후 오디오 세션 충돌 시 1회 자동 프라이밍·재시도
      if (
        IS_IOS &&
        !iosPrimedInSession &&
        (code === "no-speech" || code === "audio-capture" || code === "aborted" || code === "language-not-supported")
      ) {
        triggerIosRecovery(code);
        return;
      }

      // Android Chrome 초기 1~2초 조기 no-speech 자동 재시작(끊김 방지)
      if (canSilentRetryOnAndroid(code)) {
        retryCount += 1;
        detachRec(instance);
        rec = null;
        retryDelayTimer = setTimeout(() => {
          launchAttempt(myToken, false);
        }, 120);
        return;
      }

      clearTimers();
      active = false;
      rec = null;
      if (typeof onEnd === "function") onEnd();
      if (typeof onError === "function") onError(code);
    };

    instance.onend = () => {
      if (myToken !== sessionToken || abortedByUser || delivered) return;

      if (getCapturedText()) {
        finishAndDeliver(myToken);
        return;
      }

      // iOS에서 start 직후 바로 onend로 떨어지는 오디오 세션 데드락 구출
      if (IS_IOS && !iosPrimedInSession && Date.now() - sessionStartedAt < 3500) {
        triggerIosRecovery("no-speech");
        return;
      }

      // Android에서 말 시작 전 조기 onend 시 자동 재시작
      if (canSilentRetryOnAndroid("end-empty")) {
        retryCount += 1;
        rec = null;
        retryDelayTimer = setTimeout(() => {
          launchAttempt(myToken, false);
        }, 120);
        return;
      }

      clearTimers();
      active = false;
      rec = null;
      if (typeof onEnd === "function") onEnd();
      if (typeof onError === "function") onError("no-speech");
    };

    try {
      instance.start();
    } catch (_e) {
      if (IS_IOS && !iosPrimedInSession) {
        triggerIosRecovery("start-failed");
        return;
      }
      clearTimers();
      active = false;
      rec = null;
      if (typeof onEnd === "function") onEnd();
      if (typeof onError === "function") onError("start-failed");
    }
  }

  function start(langOverride = null) {
    if (active) return;
    sessionToken += 1;
    const myToken = sessionToken;
    active = true;
    abortedByUser = false;
    delivered = false;
    sessionStartedAt = Date.now();
    activeLang = langOverride || APP_CONFIG.stt.lang;
    retryCount = 0;
    iosPrimedInSession = false;
    didStartNotified = false;
    finalText = "";
    lastInterim = "";
    clearTimers();

    // 즉시 UI를 듣는 중 상태로 전환(모바일에서 onstart가 약간 늦어도 체감 반응 즉각)
    didStartNotified = true;
    if (typeof onStart === "function") onStart();

    maxTimer = setTimeout(() => {
      if (myToken !== sessionToken || !active || delivered) return;
      if (getCapturedText()) {
        finishAndDeliver(myToken);
      } else {
        const cur = rec;
        rec = null;
        active = false;
        clearTimers();
        if (cur) {
          detachRec(cur);
          try {
            cur.stop();
          } catch (_e) {
            /* ignore */
          }
        }
        if (typeof onEnd === "function") onEnd();
        if (typeof onError === "function") onError("no-speech");
      }
    }, APP_CONFIG.stt.listenTimeoutMs || 12000);

    launchAttempt(myToken, false);
  }

  // 사용자가 마이크 버튼을 다시 눌러 수동 종료할 때:
  // 이미 인식된 음성이 있으면 onend 기다리지 않고 즉시 채택! (없으면 조용히 대기 복귀)
  function stop() {
    if (!active) return;
    const myToken = sessionToken;
    if (getCapturedText()) {
      finishAndDeliver(myToken);
      return;
    }
    abortedByUser = true;
    active = false;
    clearTimers();
    const cur = rec;
    rec = null;
    if (cur) {
      detachRec(cur);
      try {
        cur.stop();
      } catch (_e) {
        try {
          cur.abort();
        } catch (_e2) {
          /* ignore */
        }
      }
    }
    if (typeof onEnd === "function") onEnd();
  }

  function abort() {
    sessionToken += 1;
    clearTimers();
    abortedByUser = true;
    active = false;
    const cur = rec;
    rec = null;
    if (cur) {
      detachRec(cur);
      try {
        cur.abort();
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
