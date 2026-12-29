// ============================================================================
// 🔊 src/tts.js — 브라우저 내장 무료 양방향 TTS (한국어 ko-KR / 베트남어 vi-VN)
// ★ v19.0.0 개선:
//   1) 연속된 같은 언어 구간은 1개 utterance로 병합 (단어/음절/쉼표 쪼개짐·cancel 끊김 제거)
//   2) 이모지·읽지 못하는 기호는 TTS 읽기용 텍스트에서만 제거 (화면 표시 100% 유지)
//   3) 베트남어 보이스 우선순위(HoaiMy/Linh/Google tiếng Việt/An) + 콜드스타트 대기 + 자연 폴백
// ============================================================================

import { APP_CONFIG } from "../config/app_config.js?v=19.0.0";

const IS_IOS =
  typeof navigator !== "undefined" &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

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

// Android Chrome / Safari 콜드스타트에서 getVoices()가 빈 배열인 순간을 짧게 보완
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
// 🧹 TTS 읽기 전용 텍스트 정제 (이모지·말 못하는 기호 제거 — 화면 표시 텍스트는 건드리지 않음!)
// ============================================================================
const EMOJI_AND_SYMBOL_RE = (() => {
  try {
    return new RegExp(
      "[\\p{Extended_Pictographic}\\p{Regional_Indicator}\\uFE0E\\uFE0F\\u200D\\u20E3\\u2600-\\u27BF\\u2B00-\\u2BFF\\u2300-\\u23FF]",
      "gu"
    );
  } catch (_e) {
    // 구형 WebView 폴백 (서로게이트 페어 이모지 + 기호 블록)
    return /[\uD83C-\uDBFF][\uDC00-\uDFFF]|[\u2600-\u27BF\u2B00-\u2BFF\u2300-\u23FF\uFE0E\uFE0F\u200D\u20E3]/g;
  }
})();

export function sanitizeTextForTts(rawText) {
  let s = String(rawText || "");
  if (!s) return "";
  try {
    s = s.normalize("NFC");
  } catch (_e) {
    /* ignore */
  }

  // 1) 이모지·국기·변형 선택자·ZWJ·특수 기호 제거
  s = s.replace(EMOJI_AND_SYMBOL_RE, " ");
  // 남은 서로게이트 조각(혹시 모를 깨진 이모지) 정리
  s = s.replace(/[\uD800-\uDFFF]/g, " ");

  // 2) TTS가 어색하게 읽거나 멈추는 괄호·화살표·특수문자를 자연스러운 공백/쉼으로 변환
  s = s
    .replace(/[「」『』【】《》〈〉<>[\](){}""''`“”‘’]/g, " ")
    .replace(/[·•●○◆◇■□▲△▶►★☆※†‡§¶°±×÷=+|\\/_^@#&]/g, " ")
    .replace(/[→←↑↓↗↘↖↙↔⇄⇒⇐]/g, " ")
    .replace(/[—–―]/g, ", ")
    .replace(/~+/g, " ")
    .replace(/!{2,}/g, "!")
    .replace(/\?{2,}/g, "?")
    .replace(/\.{2,}/g, ".")
    .replace(/\s*([,!?.])\s*/g, "$1 ")
    .replace(/\s+/g, " ")
    .trim();

  // 앞쪽 고아 구두점 정리
  s = s.replace(/^[,.;:!?]+\s*/, "").trim();

  // 읽을 수 있는 글자나 숫자가 하나도 없으면 빈 문자열 반환 (이모지 전용 구간 스킵!)
  if (!/[가-힣A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF]/.test(s)) {
    return "";
  }
  return s;
}

// ============================================================================
// 🎙️ 한국어 / 베트남어 최적 보이스 선택 (자연스러운 Neural/Enhanced 우선 + 깔끔한 폴백)
// ============================================================================
function scoreVoice(voice, isVi, preferred) {
  const name = String(voice.name || "").toLowerCase();
  const lang = String(voice.lang || "").toLowerCase().replace("_", "-");
  let score = 0;

  if (isVi) {
    if (lang === "vi-vn") score += 60;
    else if (lang.startsWith("vi")) score += 45;
    else if (/vietnam|tiếng việt|tieng viet|hoaimy|namminh/.test(name)) score += 35;
  } else {
    if (lang === "ko-kr") score += 60;
    else if (lang.startsWith("ko")) score += 45;
  }

  for (let i = 0; i < preferred.length; i += 1) {
    if (name.includes(preferred[i])) {
      score += 40 - i * 3;
      break;
    }
  }

  // 자연스러운 고품질 보이스 가산점 (로봇형 compact보다 우선)
  if (/natural|neural|online|enhanced|premium|siri/.test(name)) score += 18;
  if (/compact|espeak/.test(name)) score -= 20;
  if (voice.localService) score += 2;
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
        "hoaimy",
        "linh (enhanced)",
        "linh",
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

  // ★ 해당 언어 보이스가 기기에 없을 때:
  // 잘못된 타 언어 보이스(예: 한국어 보이스로 베트남어 강제 읽기)를 억지로 묶지 않고
  // null을 반환해 OS 자체 lang="vi-VN" 엔진 폴백을 유도 (단, default 보이스가 있다면 자연스럽게 OS 위임)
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

// ★ 문장/단어 쪼개짐 최소화: maxChunkLen(기본 320자) 이하면 무조건 1 utterance!
//   초과 시에도 쉼표·단어 단위로 쪼개지 않고 오직 문장 종결(.!?) 기준으로만 분할 + 절대 잘라버리지 않음.
export function splitTtsChunks(text, maxLen = APP_CONFIG.tts.maxChunkLen || 320) {
  const clean = sanitizeTextForTts(text);
  if (!clean) return [];
  const limit = Math.max(120, Number(maxLen) || 320);
  if (clean.length <= limit) return [clean];

  // 문장 종결 부호(.!?) 기준으로만 분할 (쉼표·단어·음절 단위 분할 금지!)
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
      // 극단적으로 긴 단일 문장만 공백 경계로 안전 분할 (텍스트 유실 0%)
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

function speakSingleChunk(chunk, lang, slow, baseRate, myToken, onBoundary, { cancelBefore = false } = {}) {
  return new Promise((resolve) => {
    const spoken = sanitizeTextForTts(chunk);
    if (!spoken || !isTtsSupported() || myToken !== speakToken) {
      resolve({ ok: !spoken ? true : false, voiceName: null, skipped: !spoken });
      return;
    }
    let settled = false;
    const done = (ok = true, voiceName = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (pendingDone === done) pendingDone = null;
      resolve({ ok, voiceName, skipped: false });
    };
    pendingDone = done;

    // 베트남어는 음절당 글자 수가 많아 여유 있는 타임아웃 계산
    const isVi = String(lang || "").toLowerCase().startsWith("vi");
    const msPerChar = isVi ? 190 : 250;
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
    let chosenVoiceName = null;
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
      utter.rate = getTtsRate(slow, baseRate);
      utter.pitch = APP_CONFIG.tts.pitch;
      utter.volume = APP_CONFIG.tts.volume;
      utter.onboundary = () => {
        if (myToken === speakToken && typeof onBoundary === "function") {
          onBoundary();
        }
      };
      utter.onend = () => done(true, chosenVoiceName);
      utter.onerror = (ev) => {
        // interrupted/canceled는 정상 중단, 그 외 일시 오류는 다음 발화가 막히지 않도록 soft-fail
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

    // 같은 세션 내 연속 구간에서는 불필요한 40ms 정지 없이 자연스럽게 이어 재생
    if (IS_IOS || !cancelBefore) {
      doSpeak();
    } else {
      setTimeout(doSpeak, 40);
    }
  });
}

export async function speakText(
  text,
  { lang = "ko-KR", slow = false, baseRate = null, onStart, onBoundary, onEnd } = {}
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
// ★ 핵심 원칙:
//   - 이모지·읽기 방해 기호를 먼저 정제(sanitizeTextForTts)
//   - 연속된 같은 언어는 무조건 한 덩어리(1 utterance)로 묶음 (단어/음절 분할 0%)
//   - 오직 한국어(한글) ↔ 베트남어(라틴+성조) 전환 지점에서만 보이스 교체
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

  // 한글 덩어리 / 베트남어(라틴+확장 성조 전체) 덩어리 / 중립 문자(공백·숫자·구두점)로 토큰화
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
      // 공백·숫자·구두점은 언어 전환을 유발하지 않고 현재 언어 덩어리에 그대로 이어 붙임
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

  // 2차 안전 병합: 혹시 같은 언어 세그먼트가 인접해 있으면 1개 utterance로 합침
  const merged = [];
  for (const seg of rawSegs) {
    const cleanedSeg = sanitizeTextForTts(seg.text);
    if (!cleanedSeg) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.lang === seg.lang) {
      const sep = /[.!?,]$/.test(prev.text) ? " " : " ";
      prev.text = `${prev.text}${sep}${cleanedSeg}`.replace(/\s+/g, " ").trim();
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

  // ★ 연속된 같은 언어 구간은 1 utterance로 통합 (단, 느리게(slow) 요청 시 target과 coach 속도 차이는 유지)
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
    const segRate =
      seg.role === "coach"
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
  { slow = false, baseRate = null, onStart, onSegmentStart, onBoundary, onEnd } = {}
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
      const res = await speakSingleChunk(chunk, seg.lang, seg.slow, seg.rate, myToken, onBoundary, {
        cancelBefore: utteranceIndex === 0,
      });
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
