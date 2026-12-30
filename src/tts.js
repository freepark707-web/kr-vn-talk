// ============================================================================
// 🔊 src/tts.js — Praktika급 무료 Microsoft Edge 뉴럴 TTS + 브라우저 SpeechSynthesis 자동 폴백
// ★ v22.0.0 아키텍처:
//   1) 1순위: Cloudflare Worker /tts (Microsoft Edge Neural: ko-KR-SunHiNeural / vi-VN-HoaiMyNeural)
//      - 이모지·기호 100% 사전 정제(sanitizeTextForTts, Unicode 16.0 전체 커버)
//      - 연속 같은 언어 구간 병합 + 다중 구간 병렬 프리패치 -> 단일 <audio> 0ms 틈 없이 이어 재생
//      - iOS Safari / Zalo WKWebView 자동재생 제스처 잠금 해제 + WebAudio AnalyserNode 립싱크 직결
//   2) 2순위(자동 폴백): /tts 실패·지연·미배포(404) 시 기존 브라우저 SpeechSynthesis로 무중단 폴백
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js?v=24.0.0";

const IS_IOS =
  typeof navigator !== "undefined" &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

const IS_ANDROID =
  typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent || "");

const IS_MOBILE = IS_IOS || IS_ANDROID;

// iOS Safari / Zalo WKWebView 사용자 제스처 내 <audio> 잠금 해제용 44바이트 무음 WAV
const SILENT_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

let speechSynthUnlocked = false;
let audioElementUnlocked = false;
let sharedAudioEl = null;
let activeAudioUrl = null;
let activeFetchControllers = new Set();
let speakToken = 0;
let pendingDone = null;
let voicesCache = [];
let voicesListenerBound = false;
let neural404CooldownUntil = 0;
let lastTtsMeta = { engine: "idle", voice: null, segments: [], fallbackReason: null };
let playbackPhase = "idle"; // "idle" | "fetching" | "playing-neural" | "playing-browser"

export function getTtsPlaybackPhase() {
  return playbackPhase;
}

// LRU 인메모리 MP3 Blob 캐시 (재듣기 0ms 즉시 재생)
const neuralBlobCache = new Map();

function getNeuralCfg() {
  return (APP_CONFIG.tts && APP_CONFIG.tts.neural) || {};
}

export function getActiveNeuralTtsUrl() {
  const nCfg = getNeuralCfg();
  if (nCfg.enabled === false) return "";
  try {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const q = (params.get("tts") || "").trim();
      if (q === "off" || q === "0" || q === "browser") return "";
      if (q && /^https?:\/\//i.test(q)) {
        neural404CooldownUntil = 0;
        return q;
      }
      if (nCfg.storageKey) {
        const saved = (localStorage.getItem(nCfg.storageKey) || "").trim();
        if (saved === "off") return "";
        if (saved && /^https?:\/\//i.test(saved)) return saved;
      }
    }
  } catch (_e) {
    /* ignore */
  }
  return String(nCfg.url || "").trim();
}

export function resolveNeuralVoiceForLang(lang = "ko-KR", { alt = false } = {}) {
  const nCfg = getNeuralCfg();
  const isVi = String(lang || "").toLowerCase().startsWith("vi");
  const key = isVi ? "vi-VN" : "ko-KR";
  const table = alt ? nCfg.altVoices : nCfg.voices;
  if (table && table[key]) return table[key];
  return isVi ? "vi-VN-HoaiMy:DragonLatestNeural" : "ko-KR-Haena:MAI-Voice-2.1-Flash";
}

export function getNeuralVoiceProfile(lang = "ko-KR") {
  const nCfg = getNeuralCfg();
  const isVi = String(lang || "").toLowerCase().startsWith("vi");
  const key = isVi ? "vi-VN" : "ko-KR";
  const prosody = (nCfg.prosody && nCfg.prosody[key]) || {};
  return {
    lang: key,
    voice: resolveNeuralVoiceForLang(key),
    style: String((nCfg.styles && nCfg.styles[key]) || ""),
    rateOffsetPct: Number.isFinite(Number(prosody.rateOffsetPct)) ? Number(prosody.rateOffsetPct) : -6,
    pitch: String(prosody.pitch || (isVi ? "-2%" : "-1%")),
    volume: String(prosody.volume || "-4%"),
  };
}

export function rateToEdgePercent(rateFloat, offsetPct = 0) {
  const num = Number(rateFloat);
  const basePct = Number.isFinite(num) && num > 0 ? Math.round((num - 1.0) * 100) : 0;
  const pct = Math.max(-35, Math.min(35, basePct + (Number(offsetPct) || 0)));
  return `${pct >= 0 ? "+" : ""}${pct}%`;
}

export function getTtsAudioElement() {
  if (typeof document === "undefined") return null;
  if (!sharedAudioEl) {
    sharedAudioEl = document.createElement("audio");
    sharedAudioEl.id = "kr-vn-neural-tts-audio";
    sharedAudioEl.setAttribute("playsinline", "");
    sharedAudioEl.setAttribute("webkit-playsinline", "");
    sharedAudioEl.preload = "auto";
    sharedAudioEl.crossOrigin = "anonymous";
    sharedAudioEl.style.display = "none";
    if (document.body) {
      document.body.appendChild(sharedAudioEl);
    }
  }
  return sharedAudioEl;
}

export function getLastTtsMeta() {
  return { ...lastTtsMeta };
}

function unlockSharedAudioElement() {
  if (audioElementUnlocked) return;
  const el = getTtsAudioElement();
  if (!el) return;
  audioElementUnlocked = true;
  try {
    el.muted = true;
    el.src = SILENT_WAV_DATA_URI;
    const p = el.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        try {
          el.pause();
          el.currentTime = 0;
          el.muted = false;
        } catch (_e) {
          /* ignore */
        }
      }).catch(() => {
        audioElementUnlocked = false;
        try {
          el.muted = false;
        } catch (_e) {
          /* ignore */
        }
      });
    } else {
      el.muted = false;
    }
  } catch (_e) {
    audioElementUnlocked = false;
  }
}

function refreshVoicesCache() {
  if (!isSpeechSynthSupported()) return [];
  try {
    const list = window.speechSynthesis.getVoices() || [];
    if (list.length) voicesCache = list;
    return voicesCache;
  } catch (_e) {
    return voicesCache;
  }
}

function ensureVoicesListener() {
  if (voicesListenerBound || !isSpeechSynthSupported()) return;
  voicesListenerBound = true;
  refreshVoicesCache();
  try {
    if (typeof window.speechSynthesis.addEventListener === "function") {
      window.speechSynthesis.addEventListener("voiceschanged", refreshVoicesCache);
    } else if ("onvoiceschanged" in window.speechSynthesis) {
      window.speechSynthesis.onvoiceschanged = refreshVoicesCache;
    }
  } catch (_e) {
    /* ignore */
  }
}

export function waitForVoicesReady(timeoutMs = 280) {
  ensureVoicesListener();
  const existing = refreshVoicesCache();
  if (existing.length || !isSpeechSynthSupported()) {
    return Promise.resolve(existing);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(refreshVoicesCache());
    };
    const timer = setTimeout(finish, timeoutMs);
    try {
      if (typeof window.speechSynthesis.addEventListener === "function") {
        window.speechSynthesis.addEventListener("voiceschanged", finish, { once: true });
      }
    } catch (_e) {
      /* ignore */
    }
  });
}

export function getTtsRate(slow = false, baseRate = null, lang = "ko-KR", { explicitRate = false } = {}) {
  const cfg = APP_CONFIG.tts;
  const isVi = String(lang || "").toLowerCase().startsWith("vi");

  if (isVi) {
    const viNormalMin = Number(cfg.viMinNormalRate) || 1.0;
    const viSlowMin = Number(cfg.viMinSlowRate) || 0.86;
    if (slow) {
      const requested =
        typeof baseRate === "number" && Number.isFinite(baseRate) && baseRate > 0
          ? baseRate * cfg.slowMultiplier
          : viSlowMin;
      return Number(Math.max(viSlowMin, Math.min(1.0, requested)).toFixed(2));
    }
    if (explicitRate && typeof baseRate === "number" && Number.isFinite(baseRate) && baseRate > 0) {
      return Number(Math.max(0.85, Math.min(1.3, baseRate)).toFixed(2));
    }
    const desired =
      typeof baseRate === "number" && Number.isFinite(baseRate) && baseRate > 0
        ? Math.max(viNormalMin, baseRate)
        : viNormalMin;
    return Number(Math.min(1.2, desired).toFixed(2));
  }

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
  ensureVoicesListener();
  unlockSharedAudioElement();
  if (speechSynthUnlocked || !isSpeechSynthSupported()) return;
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
  unlockSharedAudioElement();
  if (isSpeechSynthSupported()) {
    try {
      if (window.speechSynthesis.paused) window.speechSynthesis.resume();
    } catch (_e) {
      /* ignore */
    }
  }
}

export function bindFirstGestureUnlock() {
  ensureVoicesListener();
  const onFirstGesture = () => {
    unlockSpeechSynthesis();
    unlockSharedAudioElement();
    document.removeEventListener("touchstart", onFirstGesture, true);
    document.removeEventListener("pointerdown", onFirstGesture, true);
  };
  document.addEventListener("touchstart", onFirstGesture, { capture: true, passive: true });
  document.addEventListener("pointerdown", onFirstGesture, { capture: true, passive: true });
}

// ============================================================================
// 🧹 100% 이모지 완전 제거(UI + TTS 공통) & TTS 읽기 전용 정제 (Unicode 16.0 전체 커버)
// ============================================================================
const EMOJI_AND_SYMBOL_RE = (() => {
  try {
    return new RegExp(
      "[\\p{Extended_Pictographic}\\p{Emoji_Presentation}\\p{Regional_Indicator}\\u{1F000}-\\u{1FAFF}\\u{E0020}-\\u{E007F}\\uFE0E\\uFE0F\\u200D\\u20E3\\u2190-\\u21FF\\u2300-\\u23FF\\u2600-\\u27BF\\u2B00-\\u2BFF]",
      "gu"
    );
  } catch (_e) {
    return /[\uD83C-\uDBFF][\uDC00-\uDFFF]|[\u2190-\u21FF\u2300-\u23FF\u2600-\u27BF\u2B00-\u2BFF\uFE0E\uFE0F\u200D\u20E3]/g;
  }
})();

export function stripAllEmojis(rawText) {
  let s = String(rawText || "");
  if (!s) return "";
  try {
    s = s.normalize("NFC");
  } catch (_e) {
    /* ignore */
  }
  s = s
    .replace(EMOJI_AND_SYMBOL_RE, "")
    .replace(/[\uD800-\uDFFF]/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,!?.])/g, "$1")
    .trim();
  return s;
}

export function sanitizeTextForTts(rawText) {
  let s = stripAllEmojis(rawText);
  if (!s) return "";

  s = s
    .replace(/[「」『』【】《》〈〉<>[\](){}""''`“”‘’]/g, " ")
    .replace(/[·•●○◆◇■□▲△▶►★☆※†‡§¶°±×÷=+|\\/_^@#&:;]/g, " ")
    .replace(/[→←↑↓↗↘↖↙↔⇄⇒⇐]/g, " ")
    .replace(/[—–―]/g, ", ")
    .replace(/~+/g, " ")
    .replace(/!{2,}/g, "!")
    .replace(/\?{2,}/g, "?")
    .replace(/\.{2,}/g, ".")
    .replace(/\s*([,!?.])\s*/g, "$1 ")
    .replace(/\s+/g, " ")
    .trim();

  s = s.replace(/^[,.;:!?]+\s*/, "").trim();

  if (!/[가-힣A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF]/.test(s)) {
    return "";
  }
  return s;
}

// ============================================================================
// 🎙️ 1순위: 무료 Microsoft Edge 뉴럴 TTS (Cloudflare Worker /tts)
// ============================================================================
function cachePut(key, blob) {
  const maxEntries = Number(getNeuralCfg().maxCacheEntries) || 48;
  if (neuralBlobCache.has(key)) neuralBlobCache.delete(key);
  neuralBlobCache.set(key, blob);
  while (neuralBlobCache.size > maxEntries) {
    const oldestKey = neuralBlobCache.keys().next().value;
    neuralBlobCache.delete(oldestKey);
  }
}

async function fetchNeuralMp3Blob(text, { lang = "ko-KR", rate = 1.0, myToken } = {}) {
  const url = getActiveNeuralTtsUrl();
  if (!url) return { ok: false, reason: "neural_disabled" };
  if (Date.now() < neural404CooldownUntil) {
    return { ok: false, reason: "neural_404_cooldown" };
  }
  const clean = sanitizeTextForTts(text);
  if (!clean) return { ok: false, reason: "empty_text" };

  const profile = getNeuralVoiceProfile(lang);
  const voice = profile.voice;
  const edgeRate = rateToEdgePercent(rate, profile.rateOffsetPct);
  const cacheKey = `${voice}|${profile.style}|${edgeRate}|${profile.pitch}|${profile.volume}|${clean}`;
  if (neuralBlobCache.has(cacheKey)) {
    return { ok: true, blob: neuralBlobCache.get(cacheKey), voice, cached: true };
  }

  const timeoutMs = Math.max(2500, Number(getNeuralCfg().timeoutMs) || 6500);
  const ctrl = new AbortController();
  activeFetchControllers.add(ctrl);
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: ctrl.signal,
      body: JSON.stringify({
        text: clean,
        lang: profile.lang,
        voice,
        style: profile.style,
        rate: edgeRate,
        pitch: profile.pitch,
        volume: profile.volume,
      }),
    });
    clearTimeout(timer);
    activeFetchControllers.delete(ctrl);

    if (myToken !== speakToken) return { ok: false, reason: "canceled" };

    if (res.status === 404 || res.status === 405) {
      // 원격 워커에 아직 /tts 미배포 시 60초 쿨다운 -> 이후 턴 즉시 폴백
      neural404CooldownUntil = Date.now() + 60000;
      return { ok: false, reason: `http_${res.status}` };
    }
    if (!res.ok) {
      return { ok: false, reason: `http_${res.status}` };
    }
    const ctype = String(res.headers.get("Content-Type") || "").toLowerCase();
    if (!ctype.includes("audio") && !ctype.includes("octet-stream")) {
      return { ok: false, reason: "non_audio_response" };
    }
    const blob = await res.blob();
    if (!blob || blob.size < 256) {
      return { ok: false, reason: "empty_audio_blob" };
    }
    const usedVoice = res.headers.get("X-TTS-Voice") || voice;
    cachePut(cacheKey, blob);
    return { ok: true, blob, voice: usedVoice, cached: false };
  } catch (err) {
    clearTimeout(timer);
    activeFetchControllers.delete(ctrl);
    const reason = err && err.name === "AbortError" ? "timeout" : "network";
    return { ok: false, reason };
  }
}

function playMp3BlobOnSharedAudio(blob, myToken, onBoundary) {
  return new Promise((resolve) => {
    const el = getTtsAudioElement();
    if (!el || !blob || myToken !== speakToken) {
      resolve({ ok: false, reason: "no_audio_el" });
      return;
    }

    let settled = false;
    let boundaryTimer = null;
    const cleanupUrl = () => {
      if (activeAudioUrl) {
        try {
          URL.revokeObjectURL(activeAudioUrl);
        } catch (_e) {
          /* ignore */
        }
        activeAudioUrl = null;
      }
    };
    const done = (ok, reason = null) => {
      if (settled) return;
      settled = true;
      playbackPhase = "idle";
      clearTimeout(safetyTimer);
      if (boundaryTimer) clearInterval(boundaryTimer);
      el.onended = null;
      el.onerror = null;
      try {
        if (!el.paused) el.pause();
      } catch (_e) {
        /* ignore */
      }
      if (pendingDone === done) pendingDone = null;
      cleanupUrl();
      resolve({ ok, reason });
    };
    pendingDone = (flag) => done(Boolean(flag), "stopped");

    const safetyTimer = setTimeout(() => done(true, "safety_timeout"), 30000);

    try {
      el.pause();
      cleanupUrl();
      activeAudioUrl = URL.createObjectURL(blob);
      el.muted = false;
      el.volume = Number(APP_CONFIG.tts.volume ?? 1.0);
      el.playbackRate = 1.0;
      el.src = activeAudioUrl;
      playbackPhase = "playing-neural";

      el.onended = () => done(true, "ended");
      el.onerror = () => done(false, "audio_decode_error");

      if (typeof onBoundary === "function") {
        // AnalyserNode가 없는 일러스트/비오디오 환경에서도 부드러운 자음 펄스 보강
        boundaryTimer = setInterval(() => {
          if (myToken === speakToken && !el.paused && !el.ended) {
            try {
              onBoundary();
            } catch (_e) {
              /* ignore */
            }
          }
        }, 210);
      }

      const playPromise = el.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch((playErr) => {
          done(false, (playErr && playErr.name) || "play_rejected");
        });
      }
    } catch (err) {
      done(false, (err && err.message) || "audio_exception");
    }
  });
}

// ============================================================================
// 🎙️ 2순위(자동 폴백): 브라우저 내장 SpeechSynthesis
// ============================================================================
function scoreVoice(voice, isVi, preferred) {
  const name = String(voice.name || "").toLowerCase();
  const uri = String(voice.voiceURI || "").toLowerCase();
  const lang = String(voice.lang || "").toLowerCase().replace("_", "-");
  const hay = `${name} ${uri}`;
  let score = 0;

  if (isVi) {
    if (lang === "vi-vn") score += 60;
    else if (lang.startsWith("vi")) score += 45;
    else if (/vietnam|tiếng việt|tieng viet|hoaimy|namminh/.test(hay)) score += 35;
  } else {
    if (lang === "ko-kr") score += 60;
    else if (lang.startsWith("ko")) score += 45;
  }

  for (let i = 0; i < preferred.length; i += 1) {
    if (hay.includes(preferred[i])) {
      score += 36 - i * 2;
      break;
    }
  }

  if (IS_MOBILE) {
    if (voice.localService) score += 40;
    if (/local/.test(hay)) score += 18;
    if (/enhanced|premium|siri/.test(hay)) score += 22;
    if (/network/.test(hay) && !voice.localService) score -= 30;
  } else {
    if (/natural|neural|online|enhanced|premium|siri/.test(hay)) score += 24;
    if (voice.localService) score += 4;
  }

  if (/compact|espeak/.test(hay)) score -= 22;
  return score;
}

export function pickBestVoice(lang = "ko-KR") {
  if (!isSpeechSynthSupported()) return null;
  ensureVoicesListener();
  const voices = refreshVoicesCache();
  if (!voices.length) return null;

  const isVi = String(lang || "").toLowerCase().startsWith("vi");
  const prefix = isVi ? "vi" : "ko";
  const preferred = isVi
    ? APP_CONFIG.tts.preferredVoicesVi || [
        "linh (enhanced)",
        "linh",
        "vi-vn-x-gft-local",
        "vi-vn-x-vid-local",
        "vi-vn-x-vie-local",
        "hoaimy",
        "google tiếng việt",
        "google vietnamese",
        "namminh",
        "an",
        "hanoi",
        "north",
        "google",
      ]
    : APP_CONFIG.tts.preferredVoices || ["sunhi", "injoon", "yuna", "sora", "google"];

  const matching = voices.filter((v) => {
    const vLang = String(v.lang || "").toLowerCase().replace("_", "-");
    const vName = String(v.name || "").toLowerCase();
    if (vLang.startsWith(prefix)) return true;
    if (isVi && /vietnam|tiếng việt|tieng viet|hoaimy|namminh/.test(vName)) return true;
    return false;
  });

  if (matching.length) {
    matching.sort((a, b) => scoreVoice(b, isVi, preferred) - scoreVoice(a, isVi, preferred));
    return matching[0];
  }

  return null;
}

export function pickBestKoreanVoice() {
  return pickBestVoice("ko-KR");
}

export function hasVoiceForLang(lang = "ko-KR") {
  if (getActiveNeuralTtsUrl() && Date.now() >= neural404CooldownUntil) return true;
  return Boolean(pickBestVoice(lang));
}

export function hasKoreanVoice() {
  return hasVoiceForLang("ko-KR");
}

export function isSpeechSynthSupported() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function isTtsSupported() {
  return Boolean(getActiveNeuralTtsUrl()) || isSpeechSynthSupported();
}

export function splitTtsChunks(text, maxLen = APP_CONFIG.tts.maxChunkLen || 900) {
  const clean = sanitizeTextForTts(text);
  if (!clean) return [];
  const limit = Math.max(240, Number(maxLen) || 900);
  if (clean.length <= limit) return [clean];

  const sentences = (clean.match(/[^.!?。]+[.!?。]*/g) || [clean])
    .map((s) => s.trim())
    .filter(Boolean);

  const out = [];
  let cur = "";
  for (const s of sentences) {
    const joined = cur ? `${cur} ${s}` : s;
    if (joined.length <= limit) {
      cur = joined;
      continue;
    }
    if (cur) {
      out.push(cur);
      cur = "";
    }
    if (s.length <= limit) {
      cur = s;
    } else {
      let rest = s;
      while (rest.length > limit) {
        let cut = rest.lastIndexOf(" ", limit);
        if (cut < Math.floor(limit * 0.5)) cut = limit;
        out.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      if (rest) cur = rest;
    }
  }
  if (cur) out.push(cur);
  return out.filter(Boolean);
}

export function stopSpeech() {
  speakToken += 1;
  playbackPhase = "idle";
  activeFetchControllers.forEach((ctrl) => {
    try {
      ctrl.abort();
    } catch (_e) {
      /* ignore */
    }
  });
  activeFetchControllers.clear();

  if (sharedAudioEl) {
    try {
      sharedAudioEl.pause();
      sharedAudioEl.currentTime = 0;
    } catch (_e) {
      /* ignore */
    }
  }
  if (activeAudioUrl) {
    try {
      URL.revokeObjectURL(activeAudioUrl);
    } catch (_e) {
      /* ignore */
    }
    activeAudioUrl = null;
  }

  if (pendingDone) {
    const fn = pendingDone;
    pendingDone = null;
    try {
      fn(false);
    } catch (_e) {
      /* ignore */
    }
  }
  if (isSpeechSynthSupported()) {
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

function speakSingleBrowserChunk(
  chunk,
  lang,
  slow,
  baseRate,
  myToken,
  onBoundary,
  { cancelBefore = false, langChanged = false, explicitRate = false } = {}
) {
  return new Promise((resolve) => {
    const spoken = sanitizeTextForTts(chunk);
    if (!spoken || !isSpeechSynthSupported() || myToken !== speakToken) {
      resolve({ ok: !spoken ? true : false, voiceName: null, skipped: !spoken });
      return;
    }
    let settled = false;
    let chosenVoiceName = null;
    const done = (ok = true, voiceName = null) => {
      if (settled) return;
      settled = true;
      playbackPhase = "idle";
      clearTimeout(timer);
      if (pendingDone === done) pendingDone = null;
      resolve({ ok, voiceName, skipped: false });
    };
    pendingDone = done;

    const isVi = String(lang || "").toLowerCase().startsWith("vi");
    const msPerChar = isVi ? 185 : 245;
    const maxTimeout = Math.max(12000, Number(APP_CONFIG.tts.utterTimeoutMs) || 25000);
    const smartTimeoutMs = Math.min(
      maxTimeout,
      Math.max(3500, Math.round(spoken.length * msPerChar + 2400))
    );
    const timer = setTimeout(() => done(true, chosenVoiceName), smartTimeoutMs);

    if (cancelBefore) {
      try {
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
          window.speechSynthesis.cancel();
        }
      } catch (_e) {
        /* ignore */
      }
    }

    let utter;
    try {
      utter = new SpeechSynthesisUtterance(spoken);
      utter.lang = lang || APP_CONFIG.tts.lang;
      const best = pickBestVoice(utter.lang);
      if (best) {
        chosenVoiceName = best.name || null;
        try {
          utter.voice = best;
        } catch (_vErr) {
          /* ignore */
        }
      }
      utter.rate = getTtsRate(slow, baseRate, utter.lang, { explicitRate });
      utter.pitch = APP_CONFIG.tts.pitch;
      utter.volume = APP_CONFIG.tts.volume;
      utter.onboundary = () => {
        if (myToken === speakToken && typeof onBoundary === "function") {
          onBoundary();
        }
      };
      utter.onend = () => done(true, chosenVoiceName);
      utter.onerror = (ev) => {
        const errCode = ev && ev.error ? String(ev.error) : "";
        if (errCode === "canceled" || errCode === "interrupted") {
          done(false, chosenVoiceName);
        } else {
          done(true, chosenVoiceName);
        }
      };
    } catch (_e) {
      done(false, chosenVoiceName);
      return;
    }

    const doSpeak = () => {
      if (myToken !== speakToken || settled) {
        done(false, chosenVoiceName);
        return;
      }
      try {
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
        playbackPhase = "playing-browser";
        window.speechSynthesis.speak(utter);
      } catch (_e) {
        done(false, chosenVoiceName);
      }
    };

    if (IS_ANDROID && langChanged) {
      setTimeout(doSpeak, 80);
    } else if (IS_IOS || !cancelBefore) {
      doSpeak();
    } else {
      setTimeout(doSpeak, 40);
    }
  });
}

// ============================================================================
// 🔊 단일 텍스트 재생 (1순위: Edge Neural MP3 1개 통째 재생 -> 2순위: 브라우저 폴백)
// ============================================================================
export async function speakText(
  text,
  { lang = "ko-KR", slow = false, baseRate = null, explicitRate = false, onStart, onBoundary, onEnd } = {}
) {
  stopSpeech();
  const sanitized = sanitizeTextForTts(text);
  const chunks = splitTtsChunks(sanitized);
  if (!chunks.length || !isTtsSupported()) {
    if (typeof onEnd === "function") onEnd(false);
    return { ok: false, engine: "none", fallbackVoice: false, spokenChunks: [] };
  }

  unlockSpeechSynthesis();
  const myToken = speakToken;
  if (typeof onStart === "function") onStart();

  const effRate = getTtsRate(slow, baseRate, lang, { explicitRate });
  let usedNeural = false;
  let fallbackReason = null;

  // 1순위: Microsoft Edge 무료 뉴럴 TTS (단일 MP3 통째 재생)
  if (getActiveNeuralTtsUrl() && Date.now() >= neural404CooldownUntil) {
    playbackPhase = "fetching";
    const neuralRes = await fetchNeuralMp3Blob(sanitized, { lang, rate: effRate, myToken });
    if (myToken !== speakToken) {
      return { ok: false, engine: "canceled", fallbackVoice: false, spokenChunks: [] };
    }
    if (neuralRes.ok && neuralRes.blob) {
      const playRes = await playMp3BlobOnSharedAudio(neuralRes.blob, myToken, onBoundary);
      if (myToken !== speakToken) {
        return { ok: false, engine: "canceled", fallbackVoice: false, spokenChunks: [] };
      }
      if (playRes.ok) {
        usedNeural = true;
        lastTtsMeta = {
          engine: "edge-neural",
          voice: neuralRes.voice,
          segments: [{ lang, text: sanitized, voice: neuralRes.voice, engine: "edge-neural" }],
          fallbackReason: null,
        };
        if (typeof onEnd === "function") onEnd(true);
        return {
          ok: true,
          engine: "edge-neural",
          voice: neuralRes.voice,
          fallbackVoice: false,
          spokenChunks: [sanitized],
        };
      }
      fallbackReason = playRes.reason || "audio_play_failed";
    } else {
      fallbackReason = neuralRes.reason || "neural_failed";
    }
  }

  // 2순위: 브라우저 SpeechSynthesis 자동 폴백 (무중단)
  if (!isSpeechSynthSupported()) {
    if (myToken === speakToken && typeof onEnd === "function") onEnd(false);
    return { ok: false, engine: "none", fallbackVoice: true, spokenChunks: [] };
  }

  await waitForVoicesReady(250);
  const fallbackVoice = !pickBestVoice(lang);
  let ok = true;
  const spokenChunks = [];
  for (let i = 0; i < chunks.length; i += 1) {
    if (myToken !== speakToken) {
      ok = false;
      break;
    }
    const chunk = chunks[i];
    spokenChunks.push(chunk);
    const res = await speakSingleBrowserChunk(chunk, lang, slow, baseRate, myToken, onBoundary, {
      cancelBefore: i === 0,
      langChanged: false,
      explicitRate,
    });
    if (!res.ok) {
      ok = false;
      break;
    }
  }

  lastTtsMeta = {
    engine: usedNeural ? "edge-neural" : "browser-fallback",
    voice: pickBestVoice(lang)?.name || null,
    segments: spokenChunks.map((c) => ({ lang, text: c, engine: "browser-fallback" })),
    fallbackReason,
  };

  if (myToken === speakToken && typeof onEnd === "function") {
    onEnd(ok);
  }
  return { ok, engine: "browser-fallback", fallbackVoice, fallbackReason, spokenChunks };
}

export async function speakKorean(text, opts = {}) {
  return speakText(text, { ...opts, lang: "ko-KR" });
}

// ============================================================================
// 🌐 혼합 언어(베트남어 + 한국어) 자연 병합 분절 + 병렬 프리패치 뉴럴 TTS
// ============================================================================
const KO_CHAR_RE = /[가-힣]/;
const VI_LATIN_RE = /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/;

export function splitMixedLanguageSegments(text, { defaultLang = "vi-VN" } = {}) {
  const clean = sanitizeTextForTts(text);
  if (!clean) return [];

  const hasKo = KO_CHAR_RE.test(clean);
  const hasVi = VI_LATIN_RE.test(clean);
  if (hasKo && !hasVi) return [{ lang: "ko-KR", text: clean }];
  if (hasVi && !hasKo) return [{ lang: "vi-VN", text: clean }];
  if (!hasKo && !hasVi) return [{ lang: defaultLang, text: clean }];

  const pieces =
    clean.match(/[가-힣]+|[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]+|[^가-힣A-Za-z\u00C0-\u024F\u1E00-\u1EFF]+/g) ||
    [clean];

  const rawSegs = [];
  let curLang = null;
  let curBuf = "";

  const flush = () => {
    const trimmed = curBuf.replace(/\s+/g, " ").trim();
    if (trimmed) {
      rawSegs.push({ lang: curLang || defaultLang, text: trimmed });
    }
    curBuf = "";
  };

  for (const part of pieces) {
    const isKo = KO_CHAR_RE.test(part);
    const isVi = VI_LATIN_RE.test(part);
    if (!isKo && !isVi) {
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

  const merged = [];
  for (const seg of rawSegs) {
    const cleanedSeg = sanitizeTextForTts(seg.text);
    if (!cleanedSeg) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.lang === seg.lang) {
      prev.text = `${prev.text} ${cleanedSeg}`.replace(/\s+/g, " ").trim();
    } else {
      merged.push({ lang: seg.lang, text: cleanedSeg });
    }
  }
  return merged;
}

function joinSmoothTexts(a, b) {
  const left = String(a || "").trim();
  const right = String(b || "").trim();
  if (!left) return right;
  if (!right) return left;
  if (/[.!?]$/.test(left)) return `${left} ${right}`;
  return `${left}. ${right}`;
}

export function buildMergedSpeechPlan(rawSegments, { slow = false, baseRate = null } = {}) {
  const expanded = [];
  (Array.isArray(rawSegments) ? rawSegments : []).forEach((seg) => {
    if (!seg || !seg.text) return;
    const baseLang = seg.lang || "ko-KR";
    const role = seg.role || "target";
    const subParts = splitMixedLanguageSegments(seg.text, { defaultLang: baseLang });
    subParts.forEach((sp) => {
      if (!sp.text) return;
      expanded.push({
        lang: sp.lang || baseLang,
        text: sp.text,
        role,
        slow: Boolean(slow && role !== "coach"),
      });
    });
  });

  const merged = [];
  for (const item of expanded) {
    const prev = merged[merged.length - 1];
    const canMergeSameLang = prev && prev.lang === item.lang && prev.slow === item.slow;
    if (canMergeSameLang) {
      prev.text = joinSmoothTexts(prev.text, item.text);
      if (item.role === "target") prev.role = "target";
    } else {
      merged.push({ ...item });
    }
  }

  return merged.map((seg) => {
    const isVi = String(seg.lang || "").toLowerCase().startsWith("vi");
    const segRate = isVi
      ? Math.max(Number(APP_CONFIG.tts.viMinNormalRate) || 1.0, Number(baseRate || 1.0))
      : seg.role === "coach"
        ? Math.max(0.92, Number(baseRate || APP_CONFIG.tts.normalRate))
        : baseRate;
    return {
      ...seg,
      rate: segRate,
      chunks: splitTtsChunks(seg.text),
    };
  });
}

export async function speakMixedSegments(
  rawSegments,
  { slow = false, baseRate = null, explicitRate = false, onStart, onSegmentStart, onBoundary, onEnd } = {}
) {
  stopSpeech();
  const plan = buildMergedSpeechPlan(rawSegments, { slow, baseRate });

  if (!plan.length || !isTtsSupported()) {
    if (typeof onEnd === "function") onEnd(false);
    return { ok: false, engine: "none", fallbackVoice: false, spokenSegments: [] };
  }

  unlockSpeechSynthesis();
  const myToken = speakToken;
  if (typeof onStart === "function") onStart();

  const tryNeural = Boolean(getActiveNeuralTtsUrl() && Date.now() >= neural404CooldownUntil);
  // ★ 슬라이딩 윈도우 프리패치(최대 동시 2개): 현재 구간 재생 중 바로 다음 구간을 미리 받아 0ms 틈 없이 이어 재생!
  //   (6개 이상 동시 WebSocket 폭주로 Microsoft Edge가 지연/스로틀링하는 현상 원천 방지)
  const prefetchSlots = new Array(plan.length).fill(null);
  const ensurePrefetch = (idx) => {
    if (!tryNeural || idx < 0 || idx >= plan.length || prefetchSlots[idx]) return;
    const seg = plan[idx];
    const effRate = getTtsRate(seg.slow, seg.rate, seg.lang, { explicitRate });
    prefetchSlots[idx] = fetchNeuralMp3Blob(seg.text, { lang: seg.lang, rate: effRate, myToken });
  };
  ensurePrefetch(0);
  ensurePrefetch(1);

  let fallbackVoice = false;
  let neuralCount = 0;
  let browserCount = 0;
  let lastFallbackReason = null;
  let browserUtterIndex = 0;
  let prevBrowserLang = null;
  let voicesWarmed = false;
  const spokenSegments = [];
  let ok = true;

  for (let i = 0; i < plan.length; i += 1) {
    if (myToken !== speakToken) {
      ok = false;
      break;
    }
    ensurePrefetch(i);
    ensurePrefetch(i + 1);
    const seg = plan[i];
    if (typeof onSegmentStart === "function") {
      onSegmentStart(seg, i);
    }

    if (tryNeural) playbackPhase = "fetching";
    const neuralRes = tryNeural
      ? await prefetchSlots[i]
      : { ok: false, reason: "neural_skipped" };
    if (myToken !== speakToken) {
      ok = false;
      break;
    }

    if (neuralRes.ok && neuralRes.blob) {
      lastTtsMeta = {
        engine: "edge-neural",
        voice: neuralRes.voice,
        segments: spokenSegments.concat([
          { lang: seg.lang, role: seg.role, text: seg.text, voiceName: neuralRes.voice, engine: "edge-neural" },
        ]),
        fallbackReason: null,
      };
      const playRes = await playMp3BlobOnSharedAudio(neuralRes.blob, myToken, onBoundary);
      if (myToken !== speakToken) {
        ok = false;
        break;
      }
      if (playRes.ok) {
        neuralCount += 1;
        spokenSegments.push({
          lang: seg.lang,
          role: seg.role,
          text: seg.text,
          voiceName: neuralRes.voice,
          engine: "edge-neural",
        });
        continue;
      }
      lastFallbackReason = playRes.reason || "audio_play_failed";
    } else if (neuralRes.reason && neuralRes.reason !== "neural_skipped") {
      lastFallbackReason = neuralRes.reason;
    }

    // ★ 자동 폴백: 이 구간만 브라우저 SpeechSynthesis로 매끄럽게 이어 재생!
    if (!isSpeechSynthSupported()) {
      ok = false;
      break;
    }
    if (!voicesWarmed) {
      voicesWarmed = true;
      await waitForVoicesReady(250);
    }
    if (!pickBestVoice(seg.lang)) fallbackVoice = true;

    for (const chunk of seg.chunks) {
      if (myToken !== speakToken) {
        ok = false;
        break;
      }
      const langChanged = Boolean(prevBrowserLang && prevBrowserLang !== seg.lang);
      const res = await speakSingleBrowserChunk(chunk, seg.lang, seg.slow, seg.rate, myToken, onBoundary, {
        cancelBefore: browserUtterIndex === 0,
        langChanged,
        explicitRate,
      });
      prevBrowserLang = seg.lang;
      browserUtterIndex += 1;
      browserCount += 1;
      spokenSegments.push({
        lang: seg.lang,
        role: seg.role,
        text: chunk,
        voiceName: res.voiceName || null,
        engine: "browser-fallback",
      });
      if (!res.ok) {
        ok = false;
        break;
      }
    }
    if (!ok) break;
  }

  const finalEngine =
    neuralCount > 0 && browserCount === 0
      ? "edge-neural"
      : neuralCount > 0 && browserCount > 0
        ? "mixed"
        : "browser-fallback";

  lastTtsMeta = {
    engine: finalEngine,
    voice: spokenSegments[0]?.voiceName || null,
    segments: spokenSegments,
    fallbackReason: lastFallbackReason,
  };

  if (myToken === speakToken && typeof onEnd === "function") {
    onEnd(ok);
  }
  return { ok, engine: finalEngine, fallbackVoice, fallbackReason: lastFallbackReason, spokenSegments };
}
