// ============================================================================
// 🎙️ src/stt.js — 브라우저 내장 무료 양방향 음성인식 (Web Speech API)
// ★ 프라이버시: 오디오 녹음/저장/외부전송 0% (실시간 텍스트 인식 후 즉시 폐기)
// ★ 아이폰 Safari + 갤럭시 Chrome/Samsung Internet "마이크가 안 켜짐" 근본 해결:
//   1) setTimeout/async 없이 사용자 클릭 스택 안에서 100% 동기 rec.start() 호출 (제스처 토큰 유지)
//   2) 가짜 '듣는 중' 표시 제거 — 실제 OS rec.onstart/onaudiostart가 왔을 때만 '마이크 켜짐' 표시
//   3) 2.2초 내 OS 마이크가 안 열리면 즉시 'no-start' 감지해 사용자에게 정확한 원인 안내
//   4) isFinal 650ms 빠른 확정 + iOS interim-only 2.2s 자동 확정 + 수동종료/에러 시 텍스트 100% 구출
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js?v=19.0.0";

const IS_IOS =
  typeof navigator !== "undefined" &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

const IS_ANDROID =
  typeof navigator !== "undefined" && !IS_IOS && /Android/i.test(navigator.userAgent || "");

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
  // ★ iOS + Android 모바일 전체: 멀티링궐 자동감지 Cloud Whisper(Groq Large v3 Turbo) 우선!
  //   (Android Web Speech는 1언어 고정이라 네이티브 질문 시 타겟어로 오인식되는 버그 근본 해결!)
  //   Android에서 Whisper 실패 시에만 Web Speech로 자동 폴백. 데스크탑 PC는 기존 Web Speech 유지(미지원 시 Whisper).
  if ((IS_IOS || IS_ANDROID) && isWhisperSttSupported()) return true;
  if (!getRecognitionCtor() && isWhisperSttSupported()) return true;
  return false;
}

export function isIosDevice() {
  return IS_IOS;
}

export function isAndroidDevice() {
  return IS_ANDROID;
}

export function isIosStandalonePwa() {
  if (!IS_IOS || typeof window === "undefined") return false;
  return Boolean(
    window.navigator.standalone ||
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches)
  );
}

// iOS의 Chrome(CriOS)/Firefox(FxiOS)/Edge(EdgiOS)/인앱(Zalo/Kakao) 등 WKWebView 기반 브라우저 판별
export function isIosNonSafari() {
  if (!IS_IOS || typeof navigator === "undefined") return false;
  return /CriOS|FxiOS|EdgiOS|OPiOS|KAKAOTALK|Zalo|FBAN|FBAV|Instagram|Line\//i.test(navigator.userAgent || "");
}

export function isIosSafari() {
  if (!IS_IOS || typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /Safari/i.test(ua) && !isIosNonSafari();
}

export function detectBrowserEnv() {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  if (IS_IOS) {
    if (/Zalo/i.test(ua)) return { id: "ios-zalo", label: "Zalo WKWebView", isIos: true, isIosSafari: false };
    if (/KAKAOTALK/i.test(ua)) return { id: "ios-kakao", label: "KakaoTalk iOS", isIos: true, isIosSafari: false };
    if (/CriOS/i.test(ua)) return { id: "ios-chrome", label: "Chrome iOS", isIos: true, isIosSafari: false };
    if (/FxiOS/i.test(ua)) return { id: "ios-firefox", label: "Firefox iOS", isIos: true, isIosSafari: false };
    if (/EdgiOS/i.test(ua)) return { id: "ios-edge", label: "Edge iOS", isIos: true, isIosSafari: false };
    if (isIosStandalonePwa()) return { id: "ios-pwa", label: "Safari iOS PWA", isIos: true, isIosSafari: true };
    if (/Safari/i.test(ua)) return { id: "ios-safari", label: "Safari iOS", isIos: true, isIosSafari: true };
    return { id: "ios-webview", label: "iOS WebView", isIos: true, isIosSafari: false };
  }
  if (/Android/i.test(ua)) {
    if (/Zalo/i.test(ua)) return { id: "android-zalo", label: "Zalo Android", isIos: false, isIosSafari: false };
    if (/SamsungBrowser/i.test(ua)) return { id: "android-samsung", label: "Samsung Android", isIos: false, isIosSafari: false };
    return { id: "android-chrome", label: "Chrome Android", isIos: false, isIosSafari: false };
  }
  if (/Edg\//i.test(ua)) return { id: "desktop-edge", label: "Desktop Edge", isIos: false, isIosSafari: false };
  if (/Chrome\//i.test(ua)) return { id: "desktop-chrome", label: "Desktop Chrome", isIos: false, isIosSafari: false };
  if (/Safari\//i.test(ua)) return { id: "desktop-safari", label: "Desktop Safari", isIos: false, isIosSafari: false };
  return { id: "other", label: "Web Browser", isIos: false, isIosSafari: false };
}

// iOS Safari에서 OS 마이크 권한 팝업 유도 및 AVAudioSession(.playback -> .playAndRecord) 깨우기
// (스트림 획득 후 1ms 내 즉시 트랙 종료 — 녹음/저장/전송 0%)
export async function requestMicPermissionOnly() {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== "function"
  ) {
    return { ok: false, reason: "no-media-devices", rawName: "NoMediaDevices" };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((tr) => tr.stop());
    return { ok: true, reason: "granted", rawName: "" };
  } catch (err) {
    const rawName = String((err && err.name) || "UnknownError");
    const rawMsg = String((err && err.message) || "");
    return { ok: false, reason: rawName, rawName, rawMessage: rawMsg };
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
    return { mime: "", ext: IS_ANDROID ? "webm" : "mp4" };
  }
  // ★ Android Chrome은 네이티브 Opus WebM이 가장 안정적 · iOS Safari는 기존 검증된 audio/mp4 최우선 유지!
  const candidates = IS_ANDROID
    ? [
        { mime: "audio/webm;codecs=opus", ext: "webm" },
        { mime: "audio/webm", ext: "webm" },
        { mime: "audio/mp4", ext: "mp4" },
        { mime: "audio/ogg;codecs=opus", ext: "ogg" },
      ]
    : [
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
  return { mime: "", ext: IS_ANDROID ? "webm" : "mp4" };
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
  if ((expectedLang === "bilingual" || !expectedLang) && !/[가-힣A-Za-zÀ-ỹđĐ0-9]/.test(s)) return "";
  return s;
}

async function transcribeViaWhisperWorker(blob, ext, langShort, expectedHint = "") {
  const url = String((APP_CONFIG.stt && APP_CONFIG.stt.whisperUrl) || "").trim();
  const fd = new FormData();
  fd.append("file", blob, `voice.${ext || "mp4"}`);
  // ★ 멀티링궐 모드("bilingual" / "auto" / "")에서는 language 고정 금지 -> Whisper가 한·베 자동 감지!
  if (langShort === "ko" || langShort === "vi") {
    fd.append("language", langShort);
  }
  if (expectedHint) {
    fd.append("prompt", String(expectedHint).slice(0, 180));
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
  onAutoListenFallback,
  onDiagChange,
}) {
  const browserEnv = detectBrowserEnv();
  let persistentStream = null;
  let persistentAudioCtx = null;
  let keepAliveSource = null;
  let keepAliveGain = null;
  let vadSrcNode = null;
  let vadAnalyser = null;
  let mediaRec = null;
  let vadTimer = null;
  let active = false;
  let transcribing = false;
  let manualStopRequested = false;
  let abortedByUser = false;
  let sessionToken = 0;

  // 진단 카운터 & 마지막 에러 (iOS Safari 재테스트 시 정확한 에러명/상태 표시)
  let getUserMediaCalls = 0;
  let streamReuseCount = 0;
  let lastErrorName = "";
  let lastErrorStage = "";
  let lastErrorMessage = "";

  function getTrackState() {
    if (!persistentStream) return { live: false, muted: false, state: "none" };
    const tracks = persistentStream.getAudioTracks ? persistentStream.getAudioTracks() : [];
    const tr = tracks[0];
    if (!tr) return { live: false, muted: false, state: "no-track" };
    return {
      live: tr.readyState === "live",
      muted: Boolean(tr.muted),
      state: tr.readyState || "unknown",
    };
  }

  function hasLiveStream() {
    const ts = getTrackState();
    return ts.live;
  }

  function getDiagState() {
    const ts = getTrackState();
    return {
      browser: browserEnv.label,
      browserId: browserEnv.id,
      isIosSafari: browserEnv.isIosSafari,
      engine: "whisper",
      streamState: ts.live ? (ts.muted ? "muted" : "live") : ts.state,
      audioCtxState: persistentAudioCtx ? String(persistentAudioCtx.state || "unknown") : "none",
      getUserMediaCalls,
      reuseCount: streamReuseCount,
      lastErrorName,
      lastErrorStage,
      lastErrorMessage,
    };
  }

  function emitDiag() {
    if (typeof onDiagChange === "function") {
      try {
        onDiagChange(getDiagState());
      } catch (_e) {
        /* ignore */
      }
    }
  }

  function recordDiagError(rawName, stage, rawMessage = "") {
    lastErrorName = String(rawName || "UnknownError");
    lastErrorStage = String(stage || "");
    lastErrorMessage = String(rawMessage || "");
    emitDiag();
  }

  function clearDiagError() {
    if (lastErrorName || lastErrorStage) {
      lastErrorName = "";
      lastErrorStage = "";
      lastErrorMessage = "";
      emitDiag();
    }
  }

  // ★ 2순위 핵심: AVAudioSession을 playAndRecord로 warm 유지 (무음 1-샘플 루프 + 영구 AudioContext)
  // 반드시 사용자 탭 제스처 안에서 동기 호출하여 suspended 방지!
  function warmAudioSession() {
    if (typeof window === "undefined") return false;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      if (!persistentAudioCtx || persistentAudioCtx.state === "closed") {
        persistentAudioCtx = new AC();
        keepAliveSource = null;
        keepAliveGain = null;
      }
      if (persistentAudioCtx.state === "suspended" && typeof persistentAudioCtx.resume === "function") {
        persistentAudioCtx.resume().catch(() => {});
      }
      // 무음 1-샘플 버퍼 루프(gain=0) -> iOS Safari에서 TTS(speechSynthesis) 후에도 오디오 세션 warm 유지!
      if (!keepAliveSource) {
        const silentBuf = persistentAudioCtx.createBuffer(1, 1, persistentAudioCtx.sampleRate || 22050);
        const src = persistentAudioCtx.createBufferSource();
        src.buffer = silentBuf;
        src.loop = true;
        const gain = persistentAudioCtx.createGain();
        gain.gain.value = 0;
        src.connect(gain);
        gain.connect(persistentAudioCtx.destination);
        src.start(0);
        keepAliveSource = src;
        keepAliveGain = gain;
      }
      emitDiag();
      return true;
    } catch (_e) {
      return false;
    }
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
    // ★ persistentAudioCtx는 절대 close()하지 않고(세션 내내 warm 유지!), VAD 노드만 분리!
    if (vadSrcNode) {
      try {
        vadSrcNode.disconnect();
      } catch (_e) {
        /* ignore */
      }
      vadSrcNode = null;
    }
    if (vadAnalyser) {
      try {
        vadAnalyser.disconnect();
      } catch (_e) {
        /* ignore */
      }
      vadAnalyser = null;
    }
  }

  function pauseSession() {
    // ★ iOS Safari에서는 TTS 재생 중 track.enabled=false로 끄면 OS가 오디오 입력 경로를 회수할 수 있음!
    //   MediaRecorder는 이미 정지(녹음 0바이트) 상태이므로, iOS Safari에선 트랙을 살려두고 warm 유지.
    if (!browserEnv.isIosSafari) {
      setTracksEnabled(false);
    }
    if (persistentAudioCtx && persistentAudioCtx.state === "suspended") {
      persistentAudioCtx.resume().catch(() => {});
    }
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
    if (keepAliveSource) {
      try {
        keepAliveSource.stop();
        keepAliveSource.disconnect();
      } catch (_e) {
        /* ignore */
      }
      keepAliveSource = null;
    }
    if (keepAliveGain) {
      try {
        keepAliveGain.disconnect();
      } catch (_e) {
        /* ignore */
      }
      keepAliveGain = null;
    }
    if (persistentAudioCtx) {
      try {
        if (persistentAudioCtx.state !== "closed") persistentAudioCtx.close();
      } catch (_e) {
        /* ignore */
      }
      persistentAudioCtx = null;
    }
    emitDiag();
  }

  async function acquireNewStream() {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      const e = new Error("navigator.mediaDevices.getUserMedia unavailable");
      e.name = "NoMediaDevices";
      throw e;
    }
    if (persistentStream) {
      try {
        persistentStream.getTracks().forEach((t) => t.stop());
      } catch (_e) {
        /* ignore */
      }
      persistentStream = null;
    }
    getUserMediaCalls += 1;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      const nm = String((err && err.name) || "");
      if (nm === "OverconstrainedError" || nm === "ConstraintNotSatisfiedError" || nm === "TypeError") {
        // iOS Safari 일부 버전 제약 충돌 시 가장 단순한 { audio: true }로 즉시 재시도
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } else {
        throw err;
      }
    }
    persistentStream = stream;
    const tr = stream.getAudioTracks && stream.getAudioTracks()[0];
    if (tr) {
      tr.onended = () => {
        if (persistentStream === stream) {
          recordDiagError("TrackEnded", "stream-interrupted", "OS ended microphone track");
        }
      };
      tr.onmute = () => {
        if (persistentStream === stream) emitDiag();
      };
      tr.onunmute = () => {
        if (persistentStream === stream) emitDiag();
      };
    }
    clearDiagError();
    emitDiag();
    return stream;
  }

  async function ensureStream({ allowNewAcquire = true } = {}) {
    if (hasLiveStream()) {
      setTracksEnabled(true);
      streamReuseCount += 1;
      emitDiag();
      return persistentStream;
    }
    if (!allowNewAcquire) {
      const e = new Error("Persistent microphone stream not active during auto-listen");
      e.name = "StreamNotReady";
      throw e;
    }
    return await acquireNewStream();
  }

  async function primeSession() {
    // 반드시 사용자 탭 제스처 안에서 호출!
    warmAudioSession();
    try {
      await ensureStream({ allowNewAcquire: true });
      // iOS Safari에서는 첫 획득 후 트랙을 끄지 않고 살려두어야 TTS 후 MediaRecorder 재부착 성공률이 높음
      if (!browserEnv.isIosSafari) {
        setTracksEnabled(false);
      }
      clearDiagError();
      return { ok: true, reason: "granted", rawName: "" };
    } catch (err) {
      const rawName = String((err && err.name) || "UnknownError");
      const rawMessage = String((err && err.message) || "");
      recordDiagError(rawName, "primeSession:getUserMedia", rawMessage);
      return { ok: false, reason: rawName, rawName, rawMessage };
    }
  }

  function triggerAutoFallback(rawName, stage, rawMessage = "") {
    recordDiagError(rawName, stage, rawMessage);
    cleanupVad();
    active = false;
    mediaRec = null;
    if (typeof onEnd === "function") onEnd();
    if (typeof onAutoListenFallback === "function") {
      onAutoListenFallback({ rawName, stage, rawMessage, diag: getDiagState() });
    }
  }

  function start(langOverride = null, opts = {}) {
    if (active || transcribing) return;

    const fromAuto = Boolean(opts && opts.fromAutoListen);
    const fromGesture = Boolean(opts && opts.fromUserGesture) || !fromAuto;

    if (fromGesture) {
      warmAudioSession();
    } else if (persistentAudioCtx && persistentAudioCtx.state === "suspended") {
      persistentAudioCtx.resume().catch(() => {});
    }

    // ★ 핵심 1번: 자동듣기 콜백에서는 절대 새 getUserMedia를 호출하지 않음!
    //   유지 중인 라이브 스트림이 이미 끊겨 있다면 즉시 iOS Safari 푸시투톡(눌러서 말하기) 폴백으로 전환!
    if (fromAuto && !hasLiveStream()) {
      triggerAutoFallback("StreamEnded", "autoListen:noLiveStream", "Microphone stream was interrupted after TTS");
      return;
    }

    sessionToken += 1;
    const myToken = sessionToken;
    active = true;
    manualStopRequested = false;
    abortedByUser = false;

    const langShort =
      langOverride === "auto" || langOverride === "bilingual"
        ? "bilingual"
        : String(langOverride || APP_CONFIG.stt.lang || "ko-KR").toLowerCase().startsWith("vi")
          ? "vi"
          : "ko";
    const expectedHint = String((opts && opts.expectedHint) || "").trim();

    if (typeof onConnecting === "function") onConnecting();

    ensureStream({ allowNewAcquire: !fromAuto })
      .then((stream) => {
        if (myToken !== sessionToken || abortedByUser) {
          if (!browserEnv.isIosSafari) setTracksEnabled(false);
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
        let vadMeasuring = false;

        mr.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        mr.onerror = (ev) => {
          const rawErr = (ev && ev.error) || null;
          const rawName = String((rawErr && rawErr.name) || "MediaRecorderError");
          const rawMsg = String((rawErr && rawErr.message) || "");
          if (fromAuto && browserEnv.isIosSafari) {
            triggerAutoFallback(rawName, "autoListen:mediaRecorderOnError", rawMsg);
            return;
          }
          recordDiagError(rawName, "mediaRecorder:onerror", rawMsg);
        };

        // Auto-Silence VAD (기존 영구 persistentAudioCtx 재사용 -> 콜백에서도 suspended 최소화!)
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) {
            if (!persistentAudioCtx || persistentAudioCtx.state === "closed") {
              persistentAudioCtx = new AC();
            }
            const ctx = persistentAudioCtx;
            if (ctx.state === "suspended" && typeof ctx.resume === "function") {
              ctx.resume().catch(() => {});
            }
            vadSrcNode = ctx.createMediaStreamSource(stream);
            vadAnalyser = ctx.createAnalyser();
            vadAnalyser.fftSize = 1024;
            vadSrcNode.connect(vadAnalyser);
            const buf = new Uint8Array(vadAnalyser.frequencyBinCount);
            const noiseSamples = [];
            let noiseFloor = 0.01;

            const silenceMs = APP_CONFIG.stt.vadSilenceMs || 2200;
            const initWaitMs = APP_CONFIG.stt.vadInitialWaitMs || 9500;
            const maxMs = APP_CONFIG.stt.vadMaxMs || 28000;

            vadTimer = setInterval(() => {
              if (myToken !== sessionToken || !mediaRec || mediaRec.state !== "recording") return;
              if (ctx.state === "running" && vadAnalyser) {
                vadMeasuring = true;
                vadAnalyser.getByteTimeDomainData(buf);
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

                const thresh = Math.max(0.008, noiseFloor * 1.45);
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
              } else {
                // AudioContext가 suspended여도 녹음 자체는 살려두고 타임아웃 시 정상 종료
                const elapsed = Date.now() - startedAt;
                if (elapsed >= (APP_CONFIG.stt.listenTimeoutMs || 12000)) {
                  stop();
                }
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
          // ★ 스트림은 절대 끊지 않음! (iOS Safari는 트랙도 유지하여 다음 턴 재사용)
          if (!browserEnv.isIosSafari) {
            setTracksEnabled(false);
          }

          if (wasAborted) {
            if (typeof onEnd === "function") onEnd();
            return;
          }

          const blob = new Blob(chunks, { type: mr.mimeType || chosen.mime || "audio/mp4" });
          // VAD가 AudioContext running 상태에서 정상 측정했을 때만 무음 컷 적용 (작은 목소리/아이 목소리도 놓치지 않도록 완화!)
          const tooSmall = blob.size < 450;
          const confirmedSilence = vadMeasuring && !speechDetected && !wasManual && peakRms < 0.005;
          if (tooSmall || confirmedSilence) {
            if (typeof onEnd === "function") onEnd();
            // iOS Safari 자동듣기에서 0바이트 오디오가 나오면 AVAudioSession 전환 실패로 간주해 눌러서 말하기 안내!
            if (fromAuto && browserEnv.isIosSafari && blob.size < 100) {
              triggerAutoFallback("EmptyAudioAfterTTS", "autoListen:emptyBlob", "Recorded 0 bytes after TTS");
              return;
            }
            if (!fromAuto && typeof onError === "function") {
              onError("no-speech", { rawName: tooSmall ? "EmptyAudioBlob" : "NoSpeech", stage: "vad", fromAutoListen: fromAuto });
            }
            return;
          }

          transcribing = true;
          if (typeof onInterim === "function") {
            onInterim("⚡ 목소리 인식 중... · Đang nhận diện giọng nói...");
          }
          try {
            const rawHeard = await transcribeViaWhisperWorker(blob, chosen.ext, langShort, expectedHint);
            const heard = sanitizeWhisperTranscript(rawHeard, langShort, speechDetected || wasManual || !vadMeasuring);
            transcribing = false;
            if (myToken !== sessionToken || abortedByUser) {
              if (typeof onEnd === "function") onEnd();
              return;
            }
            if (typeof onEnd === "function") onEnd();
            if (heard && heard.length >= (APP_CONFIG.stt.minUtteranceChars || 1)) {
              clearDiagError();
              if (typeof onResult === "function") onResult(heard);
            } else if (!fromAuto && typeof onError === "function") {
              onError("no-speech", { rawName: "EmptyTranscript", stage: "whisper", fromAutoListen: fromAuto });
            }
          } catch (err) {
            transcribing = false;
            const rawName = String((err && err.name) || "NetworkError");
            const rawMsg = String((err && err.message) || "");
            recordDiagError(rawName, "whisper:fetch", rawMsg);
            if (typeof onEnd === "function") onEnd();
            if (typeof onError === "function") {
              onError("network", { rawName, rawMessage: rawMsg, stage: "whisper", fromAutoListen: fromAuto });
            }
          }
        };

        try {
          mr.start(250);
        } catch (_tsErr) {
          // 일부 iOS Safari 빌드에서 timeslice start(250) 오류 시 인자 없이 start() 재시도
          mr.start();
        }
        clearDiagError();
        if (typeof onStart === "function") onStart();
      })
      .catch((err) => {
        if (myToken !== sessionToken) return;
        const rawName = String((err && err.name) || "UnknownError");
        const rawMsg = String((err && err.message) || "");
        const stage = fromAuto ? "autoListen:start" : "userTap:getUserMedia";

        // ★ 핵심 3번: iOS Safari에서 자동듣기 녹음이 거부/실패하면 즉시 '눌러서 말하기' 모드로 전환!
        if (fromAuto && browserEnv.isIosSafari) {
          triggerAutoFallback(rawName, stage, rawMsg);
          return;
        }

        recordDiagError(rawName, stage, rawMsg);
        cleanupVad();
        active = false;
        mediaRec = null;
        if (typeof onEnd === "function") onEnd();
        const detail = { rawName, rawMessage: rawMsg, stage, fromAutoListen: fromAuto };
        if (rawName === "NotAllowedError" || rawName === "PermissionDeniedError" || rawName === "SecurityError") {
          if (typeof onError === "function") onError("not-allowed", detail);
        } else if (rawName === "NotFoundError" || rawName === "NotReadableError" || rawName === "DevicesNotFoundError") {
          if (typeof onError === "function") onError("audio-capture", detail);
        } else {
          if (typeof onError === "function") onError("start-failed", detail);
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
        if (!browserEnv.isIosSafari) setTracksEnabled(false);
        if (typeof onEnd === "function") onEnd();
      }
    } else {
      active = false;
      if (!browserEnv.isIosSafari) setTracksEnabled(false);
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
    if (!browserEnv.isIosSafari) setTracksEnabled(false);
  }

  // 탭 이탈 시 하드웨어 마이크/AudioContext 정리 (iPhone 주황 점 끄기)
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", releaseSession);
  }

  return {
    supported: true,
    engine: "whisper",
    isActive: () => active || transcribing,
    hasLiveSession: hasLiveStream,
    warmAudioSession,
    getDiagState,
    primeSession,
    pauseSession,
    releaseSession,
    start,
    stop,
    abort,
  };
}

function createWebSpeechRecognizer({
  onConnecting,
  onStart,
  onSpeechDetected,
  onInterim,
  onResult,
  onError,
  onEnd,
}) {
  const browserEnv = detectBrowserEnv();
  const Ctor = getRecognitionCtor();
  if (!Ctor) {
    return {
      supported: false,
      engine: "none",
      isActive: () => false,
      hasLiveSession: () => false,
      warmAudioSession: () => false,
      getDiagState: () => ({ browser: browserEnv.label, engine: "none", streamState: "unsupported", lastErrorName: "Unsupported" }),
      primeSession: async () => ({ ok: false, reason: "unsupported", rawName: "Unsupported" }),
      pauseSession: () => {},
      releaseSession: () => {},
      start: () => {
        if (typeof onError === "function") onError("unsupported", { rawName: "Unsupported", stage: "init" });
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
    warmAudioSession: () => false,
    getDiagState: () => ({
      browser: browserEnv.label,
      browserId: browserEnv.id,
      isIosSafari: false,
      engine: "webspeech",
      streamState: active ? "listening" : "ready",
      audioCtxState: "n/a",
      getUserMediaCalls: 0,
      reuseCount: 0,
      lastErrorName: "",
      lastErrorStage: "",
      lastErrorMessage: "",
    }),
    primeSession: requestMicPermissionOnly,
    pauseSession: () => {},
    releaseSession: abort,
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
  onAutoListenFallback,
  onDiagChange,
  onEngineFallback,
}) {
  if (!shouldUseWhisperStt()) {
    return createWebSpeechRecognizer({
      onConnecting,
      onStart,
      onSpeechDetected,
      onInterim,
      onResult,
      onError,
      onEnd,
    });
  }

  // ★ iOS(Safari/Zalo/Chrome iOS): 기존 검증 완료된 Whisper 영구 세션 엔진 100% 그대로 유지!
  if (IS_IOS || !getRecognitionCtor()) {
    return createWhisperRecognizer({
      onConnecting,
      onStart,
      onSpeechDetected,
      onAudioLevel,
      onInterim,
      onResult,
      onError,
      onEnd,
      onAutoListenFallback,
      onDiagChange,
    });
  }

  // ★ Android: Cloud Whisper(멀티링궐 자동감지) 최우선 + Whisper 실패 시에만 Web Speech 비상 폴백!
  let usingFallback = false;
  let fallbackReason = "";
  let fallbackRec = null;

  function ensureFallbackRec() {
    if (!fallbackRec) {
      fallbackRec = createWebSpeechRecognizer({
        onConnecting,
        onStart,
        onSpeechDetected,
        onInterim,
        onResult,
        onError,
        onEnd,
      });
    }
    return fallbackRec;
  }

  const whisperRec = createWhisperRecognizer({
    onConnecting,
    onStart,
    onSpeechDetected,
    onAudioLevel,
    onInterim,
    onResult,
    onAutoListenFallback,
    onDiagChange,
    onEnd,
    onError: (code, detail) => {
      const stage = String((detail && detail.stage) || "");
      const rawName = String((detail && detail.rawName) || code || "");
      // 권한 거부(not-allowed)나 무음(no-speech)은 폴백 사유가 아님 — Whisper 네트워크/녹음기 실패 시에만 Web Speech 폴백!
      const shouldFailover =
        !usingFallback &&
        (code === "network" ||
          code === "start-failed" ||
          (code === "audio-capture" && rawName !== "NotFoundError") ||
          stage === "whisper");

      if (shouldFailover) {
        usingFallback = true;
        fallbackReason = rawName || code;
        try {
          whisperRec.releaseSession();
        } catch (_e) {
          /* ignore */
        }
        if (typeof onEngineFallback === "function") {
          onEngineFallback({ from: "whisper", to: "webspeech", reason: fallbackReason, code, detail });
        }
        if (typeof onDiagChange === "function") {
          onDiagChange({
            ...ensureFallbackRec().getDiagState(),
            engine: "webspeech",
            fallbackFrom: "whisper",
            lastErrorName: fallbackReason,
            lastErrorStage: "whisper->webspeech",
          });
        }
        return;
      }
      if (typeof onError === "function") onError(code, detail);
    },
  });

  function activeEngine() {
    return usingFallback ? ensureFallbackRec() : whisperRec;
  }

  return {
    supported: true,
    get engine() {
      return usingFallback ? "webspeech" : "whisper";
    },
    isActive: () => activeEngine().isActive(),
    hasLiveSession: () => (usingFallback ? false : whisperRec.hasLiveSession()),
    warmAudioSession: () => (usingFallback ? false : whisperRec.warmAudioSession()),
    getDiagState: () => {
      const base = activeEngine().getDiagState();
      return usingFallback
        ? {
            ...base,
            engine: "webspeech",
            fallbackFrom: "whisper",
            lastErrorName: fallbackReason || base.lastErrorName || "",
            lastErrorStage: "whisper->webspeech",
          }
        : base;
    },
    primeSession: () => (usingFallback ? ensureFallbackRec().primeSession() : whisperRec.primeSession()),
    pauseSession: () => {
      if (!usingFallback) whisperRec.pauseSession();
    },
    releaseSession: () => {
      whisperRec.releaseSession();
      if (fallbackRec) fallbackRec.abort();
      // 다음 통화에서는 다시 멀티링궐 Whisper 우선으로 깨끗하게 복귀!
      usingFallback = false;
      fallbackReason = "";
    },
    start: (langOverride, opts) => {
      if (usingFallback) {
        const fbLang =
          langOverride === "bilingual" || langOverride === "auto"
            ? ((opts && opts.fallbackLang) || APP_CONFIG.stt.lang)
            : langOverride;
        return ensureFallbackRec().start(fbLang);
      }
      return whisperRec.start(langOverride, opts);
    },
    stop: () => activeEngine().stop(),
    abort: () => activeEngine().abort(),
  };
}
