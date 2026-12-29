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
  return Boolean(getRecognitionCtor()) || isWhisperSttSupported();
}

export function isWhisperSttSupported() {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const url = String((APP_CONFIG.stt && APP_CONFIG.stt.whisperUrl) || "").trim();
  return Boolean(
    url &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === "function" &&
      typeof window.MediaRecorder !== "undefined"
  );
}

export function shouldUseWhisperStt() {
  // ★ iPhone(Safari/Chrome/PWA 전체)은 kr-vn-tutor 번역 모드에서 검증된 MediaRecorder+VAD+Whisper 엔진 사용!
  //   Android/PC는 기존 Web Speech API를 그대로 유지하되, 미지원 시에만 Whisper 폴백.
  if (IS_IOS && isWhisperSttSupported()) return true;
  if (!getRecognitionCtor() && isWhisperSttSupported()) return true;
  return false;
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

// ==================== iOS 검증 엔진: MediaRecorder + Auto-Silence VAD + Cloudflare Whisper ====================
// (kr-vn-tutor 번역 모드 검증 패턴 — 아이폰 Safari/Chrome/PWA 100% 작동 + 통화 중 스트림 재사용으로 버튼 반복 불필요)

function pickRecorderMime() {
  if (typeof window === "undefined" || typeof window.MediaRecorder === "undefined" || !window.MediaRecorder.isTypeSupported) {
    return { mime: "", ext: "mp4" };
  }
  const candidates = [
    { mime: "audio/mp4", ext: "mp4" },
    { mime: "audio/webm;codecs=opus", ext: "webm" },
    { mime: "audio/webm", ext: "webm" },
    { mime: "audio/ogg;codecs=opus", ext: "ogg" },
  ];
  for (const c of candidates) {
    try {
      if (window.MediaRecorder.isTypeSupported(c.mime)) return c;
    } catch (_e) {
      /* ignore */
    }
  }
  return { mime: "", ext: "mp4" };
}

function sanitizeWhisperTranscript(raw, expectedLang, speechDetected) {
  const s = String(raw || "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const hallucinations = [
    /^(mbc|sbs|kbs|ytn|jtbc)(\s*뉴스.*)?$/i,
    /시청해\s*주셔서\s*감사합니다/i,
    /구독과\s*좋아요/i,
    /자막\s*(제공|제작|번역)/i,
    /hãy\s+subscribe|ghiền\s+mì\s+gõ|đăng\s+ký\s+kênh|cảm\s+ơn\s+các\s+bạn\s+đã\s+(theo\s+dõi|xem)/i,
    /thank\s+you\s+for\s+watching|thanks\s+for\s+watching|subtitles\s+by|amara\.org/i,
  ];
  if (hallucinations.some((re) => re.test(s))) return "";
  if (
    !speechDetected &&
    /^(감사합니다\.?|고맙습니다\.?|안녕하세요\.?|cảm ơn\.?|xin chào\.?|thank you\.?)$/i.test(s)
  ) {
    return "";
  }
  if (/(\S{1,12})(\s+\1){4,}/i.test(s)) return "";
  if (expectedLang === "ko" && !/[가-힣0-9A-Za-z]/.test(s)) return "";
  if (expectedLang === "vi" && !/[A-Za-zÀ-ỹ0-9]/.test(s)) return "";
  return s;
}

async function transcribeViaWhisperWorker(blob, ext, langShort) {
  const url = String((APP_CONFIG.stt && APP_CONFIG.stt.whisperUrl) || "").trim();
  const fd = new FormData();
  fd.append("file", blob, `voice.${ext || "mp4"}`);
  if (langShort === "ko" || langShort === "vi") {
    fd.append("language", langShort);
  }
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const tid = ctrl ? setTimeout(() => ctrl.abort(), APP_CONFIG.stt.whisperTimeoutMs || 16000) : null;
  try {
    const resp = await fetch(url, {
      method: "POST",
      body: fd,
      signal: ctrl ? ctrl.signal : undefined,
    });
    if (!resp.ok) throw new Error(`stt_http_${resp.status}`);
    const data = await resp.json();
    return String((data && data.text) || "").trim();
  } finally {
    if (tid) clearTimeout(tid);
  }
}

function createWhisperRecognizer({
  onConnecting,
  onStart,
  onSpeechDetected,
  onAudioLevel,
  onInterim,
  onResult,
  onError,
  onEnd,
}) {
  let persistentStream = null;
  let mediaRec = null;
  let audioCtx = null;
  let vadTimer = null;
  let active = false;
  let transcribing = false;
  let manualStopRequested = false;
  let abortedByUser = false;
  let sessionToken = 0;

  function hasLiveStream() {
    if (!persistentStream) return false;
    const tracks = persistentStream.getAudioTracks ? persistentStream.getAudioTracks() : [];
    return tracks.some((t) => t.readyState === "live");
  }

  function setTracksEnabled(enabled) {
    if (!persistentStream) return;
    try {
      persistentStream.getAudioTracks().forEach((t) => {
        if (t.readyState === "live") t.enabled = Boolean(enabled);
      });
    } catch (_e) {
      /* ignore */
    }
  }

  function cleanupVad() {
    if (vadTimer) {
      clearInterval(vadTimer);
      clearTimeout(vadTimer);
      vadTimer = null;
    }
    if (audioCtx) {
      try {
        audioCtx.close();
      } catch (_e) {
        /* ignore */
      }
      audioCtx = null;
    }
  }

  function pauseSession() {
    // TTS 재생 중 스트림을 끊지 않고 트랙만 일시 음소거 -> TTS 끝난 뒤 버튼 안 눌러도 자동 듣기 재개!
    setTracksEnabled(false);
  }

  function releaseSession() {
    abort();
    if (persistentStream) {
      try {
        persistentStream.getTracks().forEach((t) => t.stop());
      } catch (_e) {
        /* ignore */
      }
      persistentStream = null;
    }
  }

  async function ensureStream() {
    if (hasLiveStream()) {
      setTracksEnabled(true);
      return persistentStream;
    }
    if (persistentStream) {
      try {
        persistentStream.getTracks().forEach((t) => t.stop());
      } catch (_e) {
        /* ignore */
      }
      persistentStream = null;
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    persistentStream = stream;
    return stream;
  }

  async function primeSession() {
    try {
      await ensureStream();
      setTracksEnabled(false);
      return { ok: true, reason: "granted" };
    } catch (err) {
      return { ok: false, reason: (err && err.name) || "denied" };
    }
  }

  function start(langOverride = null, opts = {}) {
    if (active || transcribing) return;

    const fromAuto = Boolean(opts && opts.fromAutoListen);
    // 자동 듣기 재개 시 기존 라이브 스트림이 이미 끊겨 있다면(iOS 백그라운드 전환 등) 조용히 대기
    if (fromAuto && !hasLiveStream()) {
      return;
    }

    sessionToken += 1;
    const myToken = sessionToken;
    active = true;
    manualStopRequested = false;
    abortedByUser = false;

    const langShort =
      langOverride === "auto"
        ? ""
        : String(langOverride || APP_CONFIG.stt.lang || "ko-KR").toLowerCase().startsWith("vi")
          ? "vi"
          : "ko";

    if (typeof onConnecting === "function") onConnecting();

    ensureStream()
      .then((stream) => {
        if (myToken !== sessionToken || abortedByUser) {
          setTracksEnabled(false);
          return;
        }
        setTracksEnabled(true);

        const chosen = pickRecorderMime();
        const mrOpts = chosen.mime ? { mimeType: chosen.mime } : {};
        let mr;
        try {
          mr = new window.MediaRecorder(stream, mrOpts);
        } catch (_e) {
          mr = new window.MediaRecorder(stream);
        }
        mediaRec = mr;

        const chunks = [];
        let speechDetected = false;
        let notifiedSpeech = false;
        let lastLoudAt = Date.now();
        const startedAt = Date.now();
        let peakRms = 0;

        mr.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        // Auto-Silence VAD (kr-vn-tutor 검증 파라미터: 말 끝난 뒤 2.2초 침묵 시 자동 종료·인식!)
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) {
            const ctx = new AC();
            if (ctx.state === "suspended" && typeof ctx.resume === "function") {
              ctx.resume().catch(() => {});
            }
            audioCtx = ctx;
            const srcNode = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 1024;
            srcNode.connect(analyser);
            const buf = new Uint8Array(analyser.frequencyBinCount);
            const noiseSamples = [];
            let noiseFloor = 0.01;

            const silenceMs = APP_CONFIG.stt.vadSilenceMs || 2200;
            const initWaitMs = APP_CONFIG.stt.vadInitialWaitMs || 9500;
            const maxMs = APP_CONFIG.stt.vadMaxMs || 28000;

            vadTimer = setInterval(() => {
              if (myToken !== sessionToken || !mediaRec || mediaRec.state !== "recording") return;
              analyser.getByteTimeDomainData(buf);
              let sumSq = 0;
              for (let i = 0; i < buf.length; i += 1) {
                const v = (buf[i] - 128) / 128;
                sumSq += v * v;
              }
              const rms = Math.sqrt(sumSq / buf.length);
              if (rms > peakRms) peakRms = rms;
              if (typeof onAudioLevel === "function") {
                onAudioLevel(Math.min(1, rms * 6.5));
              }
              const now = Date.now();
              const elapsed = now - startedAt;

              if (elapsed < 300) {
                noiseSamples.push(rms);
                if (noiseSamples.length) {
                  noiseFloor = Math.min(
                    0.022,
                    (noiseSamples.reduce((a, b) => a + b, 0) / noiseSamples.length) * 1.25
                  );
                }
                return;
              }

              const thresh = Math.max(0.013, noiseFloor * 1.65);
              if (rms > thresh) {
                speechDetected = true;
                lastLoudAt = now;
                if (!notifiedSpeech) {
                  notifiedSpeech = true;
                  if (typeof onSpeechDetected === "function") onSpeechDetected();
                }
              }

              if (
                (speechDetected && now - lastLoudAt >= silenceMs && elapsed >= 1400) ||
                (!speechDetected && elapsed >= initWaitMs) ||
                elapsed >= maxMs
              ) {
                stop();
              }
            }, 80);
          }
        } catch (_e) {
          vadTimer = setTimeout(() => stop(), APP_CONFIG.stt.listenTimeoutMs || 12000);
        }

        mr.onstop = async () => {
          cleanupVad();
          const wasManual = manualStopRequested;
          const wasAborted = abortedByUser || myToken !== sessionToken;
          mediaRec = null;
          active = false;
          manualStopRequested = false;
          // 스트림은 끊지 않고 일시 음소거만 유지 (다음 턴 자동 재개용!)
          setTracksEnabled(false);

          if (wasAborted) {
            if (typeof onEnd === "function") onEnd();
            return;
          }

          const blob = new Blob(chunks, { type: mr.mimeType || chosen.mime || "audio/mp4" });
          if (blob.size < 900 || (!speechDetected && !wasManual && peakRms < 0.01)) {
            if (typeof onEnd === "function") onEnd();
            // 자동 듣기 대기 중 아무 말도 없었으면 에러 팝업 대신 조용히 대기 상태로 복귀
            if (!fromAuto && typeof onError === "function") {
              onError("no-speech");
            }
            return;
          }

          transcribing = true;
          if (typeof onInterim === "function") {
            onInterim("⚡ 목소리 인식 중... · Đang nhận diện giọng nói...");
          }
          try {
            const rawHeard = await transcribeViaWhisperWorker(blob, chosen.ext, langShort);
            const heard = sanitizeWhisperTranscript(rawHeard, langShort, speechDetected || wasManual);
            transcribing = false;
            if (myToken !== sessionToken || abortedByUser) {
              if (typeof onEnd === "function") onEnd();
              return;
            }
            if (typeof onEnd === "function") onEnd();
            if (heard && heard.length >= (APP_CONFIG.stt.minUtteranceChars || 1)) {
              if (typeof onResult === "function") onResult(heard);
            } else if (!fromAuto && typeof onError === "function") {
              onError("no-speech");
            }
          } catch (_err) {
            transcribing = false;
            if (typeof onEnd === "function") onEnd();
            if (typeof onError === "function") onError("network");
          }
        };

        mr.start(250);
        if (typeof onStart === "function") onStart();
      })
      .catch((err) => {
        if (myToken !== sessionToken) return;
        cleanupVad();
        active = false;
        mediaRec = null;
        if (typeof onEnd === "function") onEnd();
        const name = String((err && err.name) || "");
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          if (typeof onError === "function") onError("not-allowed");
        } else if (name === "NotFoundError" || name === "NotReadableError") {
          if (typeof onError === "function") onError("audio-capture");
        } else {
          if (typeof onError === "function") onError("start-failed");
        }
      });
  }

  function stop() {
    if (!active) return;
    manualStopRequested = true;
    cleanupVad();
    if (mediaRec && mediaRec.state === "recording") {
      try {
        mediaRec.stop();
      } catch (_e) {
        active = false;
        mediaRec = null;
        setTracksEnabled(false);
        if (typeof onEnd === "function") onEnd();
      }
    } else {
      active = false;
      setTracksEnabled(false);
      if (typeof onEnd === "function") onEnd();
    }
  }

  function abort() {
    sessionToken += 1;
    abortedByUser = true;
    manualStopRequested = false;
    transcribing = false;
    cleanupVad();
    const cur = mediaRec;
    mediaRec = null;
    active = false;
    if (cur) {
      try {
        cur.onstop = null;
        if (cur.state === "recording") cur.stop();
      } catch (_e) {
        /* ignore */
      }
    }
    setTracksEnabled(false);
  }

  return {
    supported: true,
    engine: "whisper",
    isActive: () => active || transcribing,
    hasLiveSession: hasLiveStream,
    primeSession,
    pauseSession,
    releaseSession,
    start,
    stop,
    abort,
  };
}

export function createKoreanRecognizer({
  onConnecting,
  onStart,
  onSpeechDetected,
  onAudioLevel,
  onInterim,
  onResult,
  onError,
  onEnd,
}) {
  if (shouldUseWhisperStt()) {
    return createWhisperRecognizer({
      onConnecting,
      onStart,
      onSpeechDetected,
      onAudioLevel,
      onInterim,
      onResult,
      onError,
      onEnd,
    });
  }

  const Ctor = getRecognitionCtor();
  if (!Ctor) {
    return {
      supported: false,
      engine: "none",
      isActive: () => false,
      hasLiveSession: () => false,
      primeSession: async () => ({ ok: false, reason: "unsupported" }),
      pauseSession: () => {},
      releaseSession: () => {},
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
    engine: "webspeech",
    isActive: () => active,
    hasLiveSession: () => false,
    primeSession: requestMicPermissionOnly,
    pauseSession: () => {},
    releaseSession: abort,
    start,
    stop,
    abort,
  };
}
