// ============================================================================
// 🔊 src/tts.js — 브라우저 내장 무료 양방향 TTS (한국어 ko-KR / 베트남어 vi-VN)
// ★ v20.0.0 개선:
//   1) 이모지·그림문자 100% 제거 공용 함수(stripAllEmojis) + TTS 전용 정제(sanitizeTextForTts)
//   2) 베트남어 단음절 뚝뚝 끊김 근본 해결:
//      - vi-VN 자연 속도 하한 보장(normal >= 1.0, slow >= 0.86, iOS 0.92 감속 미적용)
//      - 모바일(Android/iOS)에서 끊기는 -network 스트리밍 보이스 대신 localService 온디바이스 보이스 최우선
//      - 연속 같은 언어 1 utterance 병합 + 언어 전환 시에만 깔끔한 80ms 엔진 전환 안정화
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js?v=20.0.0";

const IS_IOS =
  typeof navigator !== "undefined" &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

const IS_ANDROID =
  typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent || "");

const IS_MOBILE = IS_IOS || IS_ANDROID;

let speechSynthUnlocked = false;
let speakToken = 0;
let pendingDone = null;
let voicesCache = [];
let voicesListenerBound = false;

function refreshVoicesCache() {
  if (!isTtsSupported()) return [];
  try {
    const list = window.speechSynthesis.getVoices() || [];
    if (list.length) voicesCache = list;
    return voicesCache;
  } catch (_e) {
    return voicesCache;
  }
}

function ensureVoicesListener() {
  if (voicesListenerBound || !isTtsSupported()) return;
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
  if (existing.length || !isTtsSupported()) {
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

// ★ 베트남어(단음절 고립어)는 rate < 0.96으로 낮추면 음절마다 끊겨(뚝-뚝-뚝) 들림!
//   -> vi-VN은 normal >= 1.0, slow >= 0.86 자연 유창 하한을 보장하고 iOS 0.92 추가 감속을 적용하지 않음.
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
  ensureVoicesListener();
  const onFirstGesture = () => {
    unlockSpeechSynthesis();
    document.removeEventListener("touchstart", onFirstGesture, true);
    document.removeEventListener("pointerdown", onFirstGesture, true);
  };
  document.addEventListener("touchstart", onFirstGesture, { capture: true, passive: true });
  document.addEventListener("pointerdown", onFirstGesture, { capture: true, passive: true });
}

// ============================================================================
// 🧹 100% 이모지 완전 제거(UI + TTS 공통) & TTS 읽기 전용 정제
// ============================================================================
const EMOJI_AND_SYMBOL_RE = (() => {
  try {
    return new RegExp(
      "[\\p{Extended_Pictographic}\\p{Emoji_Presentation}\\p{Regional_Indicator}\\uFE0E\\uFE0F\\u200D\\u20E3\\u2600-\\u27BF\\u2B00-\\u2BFF\\u2300-\\u23FF]",
      "gu"
    );
  } catch (_e) {
    return /[\uD83C-\uDBFF][\uDC00-\uDFFF]|[\u2600-\u27BF\u2B00-\u2BFF\u2300-\u23FF\uFE0E\uFE0F\u200D\u20E3]/g;
  }
})();

// 화면 표시용 텍스트에서도 모든 이모지·그림문자를 100% 제거 (문장부호·따옴표는 유지)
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

  // TTS가 어색하게 읽거나 멈추는 괄호·기호·장식문자를 자연스러운 공백으로 정리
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
// 🎙️ 한국어 / 베트남어 최적 보이스 선택
// ★ 모바일(Android/iOS)에서는 네트워크 스트리밍(-network) 끊김을 막기 위해
//   localService 온디바이스 보이스(vi-vn-x-*-local / Linh Enhanced / Linh)를 최우선 선택!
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
    // 모바일에서는 온디바이스 로컬 보이스가 네트워크 버퍼링 뚝뚝 끊김이 0%!
    if (voice.localService) score += 40;
    if (/local/.test(hay)) score += 18;
    if (/enhanced|premium|siri/.test(hay)) score += 22;
    if (/network/.test(hay) && !voice.localService) score -= 30;
  } else {
    // 데스크탑(Windows/Edge/Mac)에서는 Natural/Neural/Enhanced 우선
    if (/natural|neural|online|enhanced|premium|siri/.test(hay)) score += 24;
    if (voice.localService) score += 4;
  }

  if (/compact|espeak/.test(hay)) score -= 22;
  return score;
}

export function pickBestVoice(lang = "ko-KR") {
  if (!isTtsSupported()) return null;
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
  return Boolean(pickBestVoice(lang));
}

export function hasKoreanVoice() {
  return hasVoiceForLang("ko-KR");
}

export function isTtsSupported() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function splitTtsChunks(text, maxLen = APP_CONFIG.tts.maxChunkLen || 320) {
  const clean = sanitizeTextForTts(text);
  if (!clean) return [];
  const limit = Math.max(120, Number(maxLen) || 320);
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

function speakSingleChunk(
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
    if (!spoken || !isTtsSupported() || myToken !== speakToken) {
      resolve({ ok: !spoken ? true : false, voiceName: null, skipped: !spoken });
      return;
    }
    let settled = false;
    let chosenVoiceName = null;
    const done = (ok = true, voiceName = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (pendingDone === done) pendingDone = null;
      resolve({ ok, voiceName, skipped: false });
    };
    pendingDone = done;

    const isVi = String(lang || "").toLowerCase().startsWith("vi");
    const msPerChar = isVi ? 185 : 245;
    const maxTimeout = Math.max(12000, Number(APP_CONFIG.tts.utterTimeoutMs) || 16000);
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
        window.speechSynthesis.speak(utter);
      } catch (_e) {
        done(false, chosenVoiceName);
      }
    };

    // Android에서 ko-KR <-> vi-VN 보이스 전환 직후 첫 음절 짤림 방지용 80ms 안정화
    if (IS_ANDROID && langChanged) {
      setTimeout(doSpeak, 80);
    } else if (IS_IOS || !cancelBefore) {
      doSpeak();
    } else {
      setTimeout(doSpeak, 40);
    }
  });
}

export async function speakText(
  text,
  { lang = "ko-KR", slow = false, baseRate = null, explicitRate = false, onStart, onBoundary, onEnd } = {}
) {
  stopSpeech();
  const chunks = splitTtsChunks(text);
  if (!chunks.length || !isTtsSupported()) {
    if (typeof onEnd === "function") onEnd(false);
    return { ok: false, fallbackVoice: false, spokenChunks: [] };
  }

  unlockSpeechSynthesis();
  await waitForVoicesReady(250);
  const myToken = speakToken;
  const fallbackVoice = !hasVoiceForLang(lang);
  if (typeof onStart === "function") onStart();

  let ok = true;
  const spokenChunks = [];
  for (let i = 0; i < chunks.length; i += 1) {
    if (myToken !== speakToken) {
      ok = false;
      break;
    }
    const chunk = chunks[i];
    spokenChunks.push(chunk);
    const res = await speakSingleChunk(chunk, lang, slow, baseRate, myToken, onBoundary, {
      cancelBefore: i === 0,
      langChanged: false,
      explicitRate,
    });
    if (!res.ok) {
      ok = false;
      break;
    }
  }

  if (myToken === speakToken && typeof onEnd === "function") {
    onEnd(ok);
  }
  return { ok, fallbackVoice, spokenChunks };
}

export async function speakKorean(text, opts = {}) {
  return speakText(text, { ...opts, lang: "ko-KR" });
}

// ============================================================================
// 🌐 혼합 언어(베트남어 + 한국어) 자연 병합 분절 TTS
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
    return { ok: false, fallbackVoice: false, spokenSegments: [] };
  }

  unlockSpeechSynthesis();
  await waitForVoicesReady(250);
  const myToken = speakToken;
  let fallbackVoice = false;
  const spokenSegments = [];
  if (typeof onStart === "function") onStart();

  let ok = true;
  let utteranceIndex = 0;
  let prevLang = null;
  for (let i = 0; i < plan.length; i += 1) {
    if (myToken !== speakToken) {
      ok = false;
      break;
    }
    const seg = plan[i];
    if (!hasVoiceForLang(seg.lang)) fallbackVoice = true;

    if (typeof onSegmentStart === "function") {
      onSegmentStart(seg, i);
    }

    for (const chunk of seg.chunks) {
      if (myToken !== speakToken) {
        ok = false;
        break;
      }
      const langChanged = Boolean(prevLang && prevLang !== seg.lang);
      const res = await speakSingleChunk(chunk, seg.lang, seg.slow, seg.rate, myToken, onBoundary, {
        cancelBefore: utteranceIndex === 0,
        langChanged,
        explicitRate,
      });
      prevLang = seg.lang;
      utteranceIndex += 1;
      spokenSegments.push({
        lang: seg.lang,
        role: seg.role,
        text: chunk,
        voiceName: res.voiceName || null,
      });
      if (!res.ok) {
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
