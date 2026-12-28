// ============================================================================
// 🎙️ src/stt.js — 브라우저 내장 무료 양방향 음성인식 (Web Speech API)
// ★ 프라이버시: 오디오 녹음/저장/외부전송 0% (실시간 텍스트 인식 후 즉시 폐기)
// ★ 아이폰 Safari + 갤럭시 Chrome/Samsung Internet "마이크가 안 켜짐" 근본 해결:
//   1) setTimeout/async 없이 사용자 클릭 스택 안에서 100% 동기 rec.start() 호출 (제스처 토큰 유지)
//   2) 가짜 '듣는 중' 표시 제거 — 실제 OS rec.onstart/onaudiostart가 왔을 때만 '마이크 켜짐' 표시
//   3) 2.2초 내 OS 마이크가 안 열리면 즉시 'no-start' 감지해 사용자에게 정확한 원인 안내
//   4) isFinal 650ms 빠른 확정 + iOS interim-only 2.2s 자동 확정 + 수동종료/에러 시 텍스트 100% 구출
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

// iOS의 Chrome(CriOS)/Firefox(FxiOS)/Edge(EdgiOS) 등 WKWebView 기반 브라우저는
// 애플 정책상 Web Speech API가 차단되거나 무응답이므로 즉시 키보드 받아쓰기로 안내
export function isIosNonSafari() {
  if (!IS_IOS || typeof navigator === "undefined") return false;
  return /CriOS|FxiOS|EdgiOS|OPiOS|KAKAOTALK|Zalo/i.test(navigator.userAgent || "");
}

// iOS Safari에서 OS 마이크 권한 팝업 유도 및 AVAudioSession(.playback -> .playAndRecord) 깨우기
// (스트림 획득 후 1ms 내 즉시 트랙 종료 — 녹음/저장/전송 0%)
export async function requestMicPermissionOnly() {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== "function"
  ) {
    return { ok: false, reason: "no-media-devices" };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((tr) => tr.stop());
    return { ok: true, reason: "granted" };
  } catch (err) {
    return { ok: false, reason: (err && err.name) || "denied" };
  }
}

function detachRec(r) {
  if (!r) return;
  try {
    r.onstart = null;
    r.onaudiostart = null;
    r.onspeechstart = null;
    r.onresult = null;
    r.onerror = null;
    r.onend = null;
  } catch (_e) {
    /* ignore */
  }
}

export function createKoreanRecognizer({
  onConnecting,
  onStart,
  onSpeechDetected,
  onInterim,
  onResult,
  onError,
  onEnd,
}) {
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
  let hardwareStarted = false;
  let sessionToken = 0;
  let finalText = "";
  let lastInterim = "";

  let maxTimer = null;
  let silenceTimer = null;
  let finalCommitTimer = null;
  let startWatchdog = null;

  const clearTimers = () => {
    [maxTimer, silenceTimer, finalCommitTimer, startWatchdog].forEach((t) => {
      if (t) clearTimeout(t);
    });
    maxTimer = null;
    silenceTimer = null;
    finalCommitTimer = null;
    startWatchdog = null;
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
    const delay = APP_CONFIG.stt.silenceAutoStopMs || 2200;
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

  function markHardwareStarted(myToken) {
    if (myToken !== sessionToken || hardwareStarted) return;
    hardwareStarted = true;
    if (startWatchdog) {
      clearTimeout(startWatchdog);
      startWatchdog = null;
    }
    if (typeof onStart === "function") onStart();
  }

  // ★ 반드시 사용자 클릭 핸들러 안에서 100% 동기로 호출되어야 함!
  function start(langOverride = null) {
    if (active) return;

    // 이전 잔여 인스턴스 완전 정리 (Android/Samsung state leak 방지)
    if (rec) {
      detachRec(rec);
      try {
        rec.abort();
      } catch (_e) {
        /* ignore */
      }
      rec = null;
    }

    sessionToken += 1;
    const myToken = sessionToken;
    active = true;
    abortedByUser = false;
    delivered = false;
    hardwareStarted = false;
    finalText = "";
    lastInterim = "";
    clearTimers();

    let instance;
    try {
      instance = new Ctor();
      instance.lang = langOverride || APP_CONFIG.stt.lang;
      instance.interimResults = true;
      instance.continuous = false;
      instance.maxAlternatives = APP_CONFIG.stt.maxAlternatives || 1;
    } catch (_e) {
      active = false;
      if (typeof onError === "function") onError("init-failed");
      return;
    }

    rec = instance;
    if (typeof onConnecting === "function") onConnecting();

    // 실제 OS 마이크가 2.2초 내 열리지 않으면 가짜 '듣는 중' 상태를 멈추고 정확히 안내
    startWatchdog = setTimeout(() => {
      if (myToken !== sessionToken || !active || hardwareStarted || delivered) return;
      const cur = rec;
      rec = null;
      active = false;
      clearTimers();
      if (cur) {
        detachRec(cur);
        try {
          cur.abort();
        } catch (_e) {
          /* ignore */
        }
      }
      if (typeof onEnd === "function") onEnd();
      if (typeof onError === "function") onError("no-start");
    }, APP_CONFIG.stt.startWatchdogMs || 2200);

    // 최대 듣기 타임아웃 (12초)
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

    instance.onstart = () => markHardwareStarted(myToken);
    instance.onaudiostart = () => markHardwareStarted(myToken);
    instance.onspeechstart = () => {
      markHardwareStarted(myToken);
      if (myToken === sessionToken && typeof onSpeechDetected === "function") {
        onSpeechDetected();
      }
    };

    instance.onresult = (event) => {
      if (myToken !== sessionToken || abortedByUser || delivered) return;
      markHardwareStarted(myToken);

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

      if (hasFinal) {
        armFinalCommit(myToken);
      }
      armSilenceAutoStop(myToken);
    };

    instance.onerror = (event) => {
      if (!active || myToken !== sessionToken || abortedByUser || delivered) return;
      const code = (event && event.error) || "unknown";

      // ★ 이미 잡힌 말이 있으면 어떤 에러가 떠도 절대 버리지 않고 즉시 구출!
      if (getCapturedText()) {
        finishAndDeliver(myToken);
        return;
      }

      clearTimers();
      active = false;
      detachRec(instance);
      rec = null;
      if (typeof onEnd === "function") onEnd();
      if (typeof onError === "function") onError(code);
    };

    instance.onend = () => {
      if (!active || myToken !== sessionToken || abortedByUser || delivered) return;

      if (getCapturedText()) {
        finishAndDeliver(myToken);
        return;
      }

      const wasStarted = hardwareStarted;
      clearTimers();
      active = false;
      detachRec(instance);
      rec = null;
      if (typeof onEnd === "function") onEnd();
      if (typeof onError === "function") onError(wasStarted ? "no-speech" : "no-start");
    };

    try {
      instance.start();
    } catch (_e) {
      clearTimers();
      active = false;
      rec = null;
      if (typeof onEnd === "function") onEnd();
      if (typeof onError === "function") onError("start-failed");
    }
  }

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
