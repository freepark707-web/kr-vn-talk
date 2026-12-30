// ============================================================================
// 👄 src/lipsync_overlay.js — 재사용 가능한 립싱크 & 표정 구동 엔진 (3D 비세임 + 2D 오버레이 겸용)
// ★ 핵심 구동 로직(createLipsyncDriver):
//    1) 1순위: WebAudio AnalyserNode (오디오 엘리먼트 연결 시 실시간 음량 RMS 분석)
//    2) 폴백: 자연스러운 말하기 음절 파형(syllable sine) + onboundary 단어 펄스 싱크
// ★ 출력 대상 분리:
//    - 3D 비세임 출력 (Ready Player Me / Oculus Visemes + ARKit morphTargetInfluences):
//        · smoothOpen(음절 파형) → viseme_aa (턱 벌림) + 미세 모음 변화(viseme_O/E)
//        · onboundary 펄스 → 자음 비세임(viseme_PP/FF/CH/DD/SS) 짧게 톡!
//        · 쉴 때 → viseme_sil (입 다묾)
//        · 표정 → happy(mouthSmile + cheekSquint), encourage(browInnerUp + 부드러운 미소)
//        · 자연 눈깜빡임 → eyeBlinkLeft / eyeBlinkRight
//    - 2D SVG 오버레이 출력 (createFaceLipsyncOverlay): 모프타겟 없는 3D/꼬룡이 모델용 하위 호환 유지
// ============================================================================

export const DEFAULT_LIPSYNC_CONFIG = {
  enabled: true,
  mode: "viseme3d", // "viseme3d" | "overlay2d" | "auto"
  visemeStrength: 0.88,
  consonantStrength: 0.68,
  syllableHz: 6.4,
  secondaryHz: 11.8,
  pauseCycleHz: 1.4,
  boundaryBoost: 0.9,
  boundaryDecayPerSec: 6.4,
  expressionsEnabled: true,
  expressionDurationMs: 2800,
  blinkEnabled: true,
  // 2D 오버레이 폴백 전용 옵션
  anchorWorldPos: { x: 0.0, y: 1.495, z: 0.105 },
  scaleMultiplier: 1.0,
  halfThreshold: 0.24,
  wideThreshold: 0.6,
  colors: {
    lipStroke: "#7f3c36",
    mouthFill: "#7b2d34",
    tongueFill: "#eb7c86",
    teethFill: "#fff9f5",
    blushFill: "#f48c96",
    browStroke: "#3b2c25",
  },
};

const CONSONANT_VISEMES = ["viseme_PP", "viseme_FF", "viseme_CH", "viseme_DD", "viseme_SS"];

// ============================================================================
// 0. 공용 WebAudio AnalyserNode 싱글톤 (일러스트 + 3D 공용 — createMediaElementSource 1회 보장)
//    ★ HTMLMediaElement는 브라우저당 createMediaElementSource를 1번만 호출할 수 있으므로
//      일러스트와 3D가 동일한 AnalyserNode를 공유해 모드 전환 시 InvalidStateError 0% 보장!
// ============================================================================
const sharedAudioTap = {
  audioCtx: null,
  source: null,
  analyser: null,
  data: null,
  audioEl: null,
  lastRms: 0,
  lastSampleTs: 0,
};

export function resumeSharedAudioContext() {
  if (sharedAudioTap.audioCtx && sharedAudioTap.audioCtx.state === "suspended") {
    sharedAudioTap.audioCtx.resume().catch(() => {});
  }
}

export function attachSharedAudioElement(audioEl) {
  if (!audioEl || typeof window === "undefined") return false;
  if (sharedAudioTap.audioEl === audioEl && sharedAudioTap.analyser) {
    resumeSharedAudioContext();
    return true;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  try {
    if (!sharedAudioTap.audioCtx) sharedAudioTap.audioCtx = new AC();
    resumeSharedAudioContext();
    const src = sharedAudioTap.audioCtx.createMediaElementSource(audioEl);
    const analyser = sharedAudioTap.audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.55;
    src.connect(analyser);
    analyser.connect(sharedAudioTap.audioCtx.destination);
    sharedAudioTap.source = src;
    sharedAudioTap.analyser = analyser;
    sharedAudioTap.data = new Uint8Array(analyser.frequencyBinCount);
    sharedAudioTap.audioEl = audioEl;
    return true;
  } catch (_e) {
    return Boolean(sharedAudioTap.analyser);
  }
}

export function isSharedAudioActivelyPlaying() {
  const el = sharedAudioTap.audioEl;
  if (!el) return false;
  if (el.muted || el.paused || el.ended) return false;
  // 무음 WAV 해제 구간(data:audio/wav)이나 아직 재생 시작 전(currentTime === 0 & readyState < 2) 제외
  const src = String(el.currentSrc || el.src || "");
  if (!src || src.startsWith("data:audio/wav")) return false;
  return el.readyState >= 2 || el.currentTime > 0;
}

export function sampleSharedAudioRms() {
  if (!sharedAudioTap.analyser || !sharedAudioTap.data) return null;
  if (!isSharedAudioActivelyPlaying()) {
    sharedAudioTap.lastRms = 0;
    return 0;
  }
  const now = performance.now();
  if (now - sharedAudioTap.lastSampleTs < 8) {
    return sharedAudioTap.lastRms;
  }
  try {
    sharedAudioTap.analyser.getByteTimeDomainData(sharedAudioTap.data);
    let sumSq = 0;
    for (let i = 0; i < sharedAudioTap.data.length; i += 1) {
      const v = (sharedAudioTap.data[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / sharedAudioTap.data.length);
    sharedAudioTap.lastRms = Math.min(1, rms * 6.0);
    sharedAudioTap.lastSampleTs = now;
    return sharedAudioTap.lastRms;
  } catch (_e) {
    return null;
  }
}

export function getSharedAudioTapDebug() {
  return {
    hasAudioAnalyser: Boolean(sharedAudioTap.analyser),
    audioCtxState: sharedAudioTap.audioCtx ? sharedAudioTap.audioCtx.state : "none",
    audioPlaying: isSharedAudioActivelyPlaying(),
    lastAudioRms: Number(sharedAudioTap.lastRms.toFixed(3)),
  };
}

// ============================================================================
// 1. 공용 립싱크 구동 엔진 (로직 100% 재사용 — 3D 비세임 / 2D 오버레이 모두 이 엔진으로 구동)
// ============================================================================
export function createLipsyncDriver(userConfig = {}) {
  const cfg = {
    ...DEFAULT_LIPSYNC_CONFIG,
    ...(userConfig || {}),
    colors: {
      ...DEFAULT_LIPSYNC_CONFIG.colors,
      ...((userConfig && userConfig.colors) || {}),
    },
  };

  let lastLiveRms = 0;

  let time = 0;
  let openness = 0;
  let boundaryPulse = 0;
  let consonantIndex = 0;
  let activeConsonant = CONSONANT_VISEMES[0];
  let expression = "neutral"; // "neutral" | "happy" | "encourage"
  let expressionUntil = 0;

  // 자연스러운 눈깜빡임 타이머
  let blinkTimer = 0;
  let nextBlinkAt = 2.6;
  let blinkAmount = 0;

  let lastFrame = {
    openness: 0,
    boundaryPulse: 0,
    speaking: false,
    expression: "neutral",
    activeConsonant: CONSONANT_VISEMES[0],
    blink: 0,
    visemes: {
      viseme_sil: 1,
      viseme_aa: 0,
      viseme_O: 0,
      viseme_E: 0,
      viseme_PP: 0,
      viseme_FF: 0,
      viseme_CH: 0,
      viseme_DD: 0,
      viseme_SS: 0,
      jawOpen: 0,
    },
    expressions: {
      mouthSmile: 0.16,
      mouthSmileLeft: 0.14,
      mouthSmileRight: 0.14,
      cheekSquintLeft: 0.05,
      cheekSquintRight: 0.05,
      eyeSquintLeft: 0.04,
      eyeSquintRight: 0.04,
      browInnerUp: 0,
      browOuterUpLeft: 0,
      browOuterUpRight: 0,
    },
  };

  function attachAudioElement(audioEl) {
    return attachSharedAudioElement(audioEl);
  }

  function sampleAudioRms() {
    const val = sampleSharedAudioRms();
    if (val !== null) lastLiveRms = val;
    return val;
  }

  function pulseBoundary() {
    consonantIndex = (consonantIndex + 1) % CONSONANT_VISEMES.length;
    activeConsonant = CONSONANT_VISEMES[consonantIndex];
    boundaryPulse = Math.min(1.0, Math.max(boundaryPulse, cfg.boundaryBoost));
  }

  function setExpression(nextExpr = "neutral", durationMs = cfg.expressionDurationMs) {
    if (cfg.expressionsEnabled === false) {
      expression = "neutral";
      expressionUntil = 0;
      return;
    }
    expression = nextExpr === "happy" || nextExpr === "encourage" ? nextExpr : "neutral";
    expressionUntil =
      expression === "neutral"
        ? 0
        : performance.now() + Math.max(800, Number(durationMs) || 2600);
  }

  function updateBlink(dt) {
    if (cfg.blinkEnabled === false) {
      blinkAmount = 0;
      return;
    }
    blinkTimer += dt;
    const blinkDur = 0.15;
    if (blinkTimer >= nextBlinkAt) {
      const p = (blinkTimer - nextBlinkAt) / blinkDur;
      if (p >= 1) {
        blinkAmount = 0;
        blinkTimer = 0;
        // 다음 깜빡임: 2.8~5.2초 사이 자연 주기
        nextBlinkAt = 2.8 + (Math.sin(time * 3.7) * 0.5 + 0.5) * 2.4;
      } else {
        blinkAmount = Math.sin(p * Math.PI);
      }
    } else {
      blinkAmount = 0;
    }
  }

  function update(dt, { speaking = false } = {}) {
    time += dt;
    updateBlink(dt);

    if (expression !== "neutral" && expressionUntil > 0 && performance.now() > expressionUntil) {
      expression = "neutral";
      expressionUntil = 0;
    }

    // onboundary 단어 펄스 자연 감쇠
    if (boundaryPulse > 0) {
      boundaryPulse = Math.max(0, boundaryPulse - dt * cfg.boundaryDecayPerSec);
    }

    let targetOpen = 0;
    if (cfg.enabled !== false && speaking) {
      const liveRms = sampleAudioRms();
      const audioPlaying = isSharedAudioActivelyPlaying();
      if (liveRms !== null && (liveRms > 0.015 || audioPlaying)) {
        // 1순위: 실제 Edge-TTS 오디오 WebAudio AnalyserNode 진폭으로 비세임 구동!
        targetOpen = liveRms > 0.015 ? Math.min(1, liveRms + boundaryPulse * 0.25) : 0.04;
      } else {
        // 폴백: 자연스러운 말하기 리듬 (음절 파형 + 미세 쉼 + onboundary 펄스 보강)
        const syl1 = Math.max(0, Math.sin(time * Math.PI * 2 * (cfg.syllableHz * 0.5)));
        const syl2 = 0.5 + 0.5 * Math.sin(time * Math.PI * 2 * (cfg.secondaryHz * 0.5) + 1.1);
        const pauseGate = Math.sin(time * Math.PI * 2 * (cfg.pauseCycleHz * 0.5)) > -0.74 ? 1.0 : 0.14;
        const rhythm = (0.24 + 0.62 * syl1 * (0.45 + 0.55 * syl2)) * pauseGate;
        targetOpen = Math.min(1, Math.max(rhythm, boundaryPulse * 0.72));
      }
    } else {
      targetOpen = 0;
      boundaryPulse = 0;
    }

    const lerpRate = speaking ? 18.0 : 12.0;
    openness += (targetOpen - openness) * Math.min(1, dt * lerpRate);
    if (!speaking && openness < 0.025) openness = 0;

    // ★ 3D Oculus Visemes 매핑
    const vStr = Number(cfg.visemeStrength ?? 0.88);
    const cStr = Number(cfg.consonantStrength ?? 0.68);
    const consWeight = speaking ? Math.min(0.85, boundaryPulse * cStr) : 0;
    // 자음 펄스가 치고 들어올 때는 viseme_aa를 살짝 낮춰 입술이 톡 닿는 변화감 연출
    const aaDamp = 1 - consWeight * 0.55;
    const vowelWave = 0.5 + 0.5 * Math.sin(time * 4.3);

    const visemes = {
      viseme_sil: speaking ? Math.max(0, 1 - openness * 2.4 - consWeight) : 1,
      viseme_aa: speaking ? Math.min(1, openness * vStr * aaDamp) : 0,
      viseme_O: speaking ? Math.min(0.45, openness * vStr * 0.34 * vowelWave * aaDamp) : 0,
      viseme_E: speaking ? Math.min(0.38, openness * vStr * 0.28 * (1 - vowelWave) * aaDamp) : 0,
      viseme_PP: 0,
      viseme_FF: 0,
      viseme_CH: 0,
      viseme_DD: 0,
      viseme_SS: 0,
      jawOpen: speaking ? Math.min(0.48, openness * vStr * 0.36 * aaDamp) : 0,
    };

    if (speaking && consWeight > 0.01) {
      visemes[activeConsonant] = consWeight;
    }

    // ★ ARKit 표정 매핑 (config.expressionsEnabled로 on/off)
    const exprOn = cfg.expressionsEnabled !== false;
    const expressions = {
      mouthSmile: exprOn ? (speaking ? 0.14 : 0.22) : 0,
      mouthSmileLeft: exprOn ? (speaking ? 0.12 : 0.2) : 0,
      mouthSmileRight: exprOn ? (speaking ? 0.12 : 0.2) : 0,
      cheekSquintLeft: exprOn ? 0.06 : 0,
      cheekSquintRight: exprOn ? 0.06 : 0,
      eyeSquintLeft: exprOn ? 0.04 : 0,
      eyeSquintRight: exprOn ? 0.04 : 0,
      browInnerUp: 0,
      browOuterUpLeft: exprOn && speaking ? Math.max(0, Math.sin(time * 2.1)) * 0.16 : 0,
      browOuterUpRight: exprOn && speaking ? Math.max(0, Math.sin(time * 2.1)) * 0.16 : 0,
    };

    if (exprOn && expression === "happy") {
      expressions.mouthSmile = speaking ? 0.45 : 0.72;
      expressions.mouthSmileLeft = speaking ? 0.42 : 0.68;
      expressions.mouthSmileRight = speaking ? 0.42 : 0.68;
      expressions.cheekSquintLeft = 0.44;
      expressions.cheekSquintRight = 0.44;
      expressions.eyeSquintLeft = 0.26;
      expressions.eyeSquintRight = 0.26;
      expressions.browOuterUpLeft = 0.22;
      expressions.browOuterUpRight = 0.22;
    } else if (exprOn && expression === "encourage") {
      expressions.browInnerUp = 0.56;
      expressions.mouthSmile = speaking ? 0.22 : 0.34;
      expressions.mouthSmileLeft = speaking ? 0.2 : 0.3;
      expressions.mouthSmileRight = speaking ? 0.2 : 0.3;
      expressions.eyeSquintLeft = 0.14;
      expressions.eyeSquintRight = 0.14;
    }

    lastFrame = {
      openness,
      boundaryPulse,
      speaking: Boolean(speaking),
      expression,
      activeConsonant,
      blink: blinkAmount,
      visemes,
      expressions,
    };
    return lastFrame;
  }

  function getDebugInfo() {
    return {
      enabled: cfg.enabled !== false,
      mode: cfg.mode || "viseme3d",
      openness: Number(openness.toFixed(2)),
      boundaryPulse: Number(boundaryPulse.toFixed(2)),
      activeConsonant,
      expression,
      expressionsEnabled: cfg.expressionsEnabled !== false,
      syllableHz: cfg.syllableHz,
      visemeStrength: cfg.visemeStrength,
      hasAudioAnalyser: Boolean(sharedAudioTap.analyser),
      lastAudioRms: Number(lastLiveRms.toFixed(3)),
      visemes: {
        viseme_sil: Number(lastFrame.visemes.viseme_sil.toFixed(2)),
        viseme_aa: Number(lastFrame.visemes.viseme_aa.toFixed(2)),
        viseme_O: Number(lastFrame.visemes.viseme_O.toFixed(2)),
        [activeConsonant]: Number((lastFrame.visemes[activeConsonant] || 0).toFixed(2)),
        jawOpen: Number(lastFrame.visemes.jawOpen.toFixed(2)),
      },
      expressions: {
        mouthSmile: Number(lastFrame.expressions.mouthSmile.toFixed(2)),
        browInnerUp: Number(lastFrame.expressions.browInnerUp.toFixed(2)),
        blink: Number(lastFrame.blink.toFixed(2)),
      },
    };
  }

  return {
    config: cfg,
    attachAudioElement,
    pulseBoundary,
    setExpression,
    update,
    getDebugInfo,
  };
}

// ============================================================================
// 2. 2D SVG 얼굴 오버레이 (모프타겟 없는 3D 모델·꼬룡이 등 폴백/재사용용)
// ============================================================================
function buildFaceSvgMarkup(colors) {
  const c = { ...DEFAULT_LIPSYNC_CONFIG.colors, ...(colors || {}) };
  return `
    <svg class="lipsync-svg" viewBox="0 0 120 90" width="120" height="90" aria-hidden="true">
      <g class="ls-blush" opacity="0.26">
        <ellipse cx="37" cy="46" rx="7.2" ry="4.2" fill="${c.blushFill}" />
        <ellipse cx="83" cy="46" rx="7.2" ry="4.2" fill="${c.blushFill}" />
      </g>
      <g class="ls-expr-happy-eyes" opacity="0">
        <circle cx="34" cy="44" r="1.8" fill="#ffffff" opacity="0.85" />
        <circle cx="86" cy="44" r="1.8" fill="#ffffff" opacity="0.85" />
      </g>
      <g class="ls-expr-encourage-brows" opacity="0">
        <path d="M 33 17 Q 40 14 46 12" fill="none" stroke="${c.browStroke}" stroke-width="2.4" stroke-linecap="round" />
        <path d="M 87 17 Q 80 14 74 12" fill="none" stroke="${c.browStroke}" stroke-width="2.4" stroke-linecap="round" />
      </g>
      <g class="ls-mouth-group" transform="translate(60 58)">
        <g class="ls-mouth ls-mouth-closed">
          <path d="M -12 -1 Q 0 7 12 -1" fill="none" stroke="${c.lipStroke}" stroke-width="3.2" stroke-linecap="round" />
        </g>
        <g class="ls-mouth ls-mouth-half" opacity="0">
          <ellipse cx="0" cy="2" rx="11.2" ry="6.8" fill="${c.mouthFill}" stroke="${c.lipStroke}" stroke-width="2.4" />
          <path d="M -7 -2 Q 0 -0.4 7 -2" fill="none" stroke="${c.teethFill}" stroke-width="2.5" stroke-linecap="round" />
          <ellipse cx="0" cy="5.2" rx="5.2" ry="2.2" fill="${c.tongueFill}" />
        </g>
        <g class="ls-mouth ls-mouth-wide" opacity="0">
          <path d="M -14 -2.5 Q 0 -5.5 14 -2.5 Q 15 12.5 0 13.5 Q -15 12.5 -14 -2.5 Z" fill="${c.mouthFill}" stroke="${c.lipStroke}" stroke-width="2.4" stroke-linejoin="round" />
          <path d="M -9.5 -2 Q 0 -0.2 9.5 -2 L 8.6 1.2 Q 0 2.3 -8.6 1.2 Z" fill="${c.teethFill}" />
          <ellipse cx="0" cy="8.8" rx="7.2" ry="3.3" fill="${c.tongueFill}" />
        </g>
        <g class="ls-mouth ls-mouth-happy" opacity="0">
          <path d="M -14 -2 Q 0 13 14 -2 Z" fill="${c.mouthFill}" stroke="${c.lipStroke}" stroke-width="2.4" stroke-linejoin="round" />
          <path d="M -10 -1.2 L 10 -1.2 L 8.8 1.6 Q 0 2.5 -8.8 1.6 Z" fill="${c.teethFill}" />
          <ellipse cx="0" cy="5.0" rx="5.2" ry="2.1" fill="${c.tongueFill}" />
        </g>
        <g class="ls-mouth ls-mouth-encourage" opacity="0">
          <path d="M -9 3 Q 0 -1 9 3" fill="none" stroke="${c.lipStroke}" stroke-width="3.0" stroke-linecap="round" />
        </g>
      </g>
    </svg>
  `;
}

export function createFaceLipsyncOverlay(containerEl, userConfig = {}) {
  const driver = createLipsyncDriver(userConfig);
  const cfg = driver.config;

  let wrap = containerEl.querySelector(".teacher-lipsync-overlay");
  if (!wrap) {
    wrap = document.createElement("div");
    wrap.className = "teacher-lipsync-overlay";
    wrap.setAttribute("aria-hidden", "true");
    containerEl.appendChild(wrap);
  }
  wrap.innerHTML = buildFaceSvgMarkup(cfg.colors);

  const mouthEls = {
    closed: wrap.querySelector(".ls-mouth-closed"),
    half: wrap.querySelector(".ls-mouth-half"),
    wide: wrap.querySelector(".ls-mouth-wide"),
    happy: wrap.querySelector(".ls-mouth-happy"),
    encourage: wrap.querySelector(".ls-mouth-encourage"),
  };
  const mouthGroup = wrap.querySelector(".ls-mouth-group");
  const blushEl = wrap.querySelector(".ls-blush");
  const happyEyesEl = wrap.querySelector(".ls-expr-happy-eyes");
  const encourageBrowsEl = wrap.querySelector(".ls-expr-encourage-brows");

  let activeMouthState = "closed";
  let lastScreenPos = { x: 0, y: 0, scale: 1, visible: false };

  function update(dt, { speaking = false } = {}) {
    if (cfg.enabled === false) {
      wrap.classList.add("hidden");
      return;
    }
    const frame = driver.update(dt, { speaking });
    let mouthKey = "closed";
    if (speaking) {
      if (frame.openness >= cfg.wideThreshold) mouthKey = "wide";
      else if (frame.openness >= cfg.halfThreshold) mouthKey = "half";
      else mouthKey = "closed";
    } else if (frame.expression === "happy") {
      mouthKey = "happy";
    } else if (frame.expression === "encourage") {
      mouthKey = "encourage";
    }
    activeMouthState = mouthKey;
    Object.keys(mouthEls).forEach((k) => {
      if (mouthEls[k]) mouthEls[k].setAttribute("opacity", k === mouthKey ? "1" : "0");
    });
    if (mouthGroup) {
      const sx = 1 + frame.openness * 0.08;
      const sy = 1 + frame.openness * 0.14;
      mouthGroup.setAttribute("transform", `translate(60 58) scale(${sx.toFixed(3)} ${sy.toFixed(3)})`);
    }
    if (happyEyesEl) happyEyesEl.setAttribute("opacity", frame.expression === "happy" ? "0.92" : "0");
    if (encourageBrowsEl) encourageBrowsEl.setAttribute("opacity", frame.expression === "encourage" ? "0.85" : "0");
    if (blushEl) {
      const blushOp =
        frame.expression === "happy" ? "0.52" : frame.expression === "encourage" ? "0.34" : frame.openness > 0.15 ? "0.32" : "0.22";
      blushEl.setAttribute("opacity", blushOp);
    }
  }

  function updateScreenPosition(px, py, pixelScale = 1, rollRad = 0, visible = true) {
    lastScreenPos = {
      x: Math.round(px),
      y: Math.round(py),
      scale: Number(pixelScale.toFixed(2)),
      visible: Boolean(visible && cfg.enabled !== false),
    };
    if (!visible || cfg.enabled === false) {
      wrap.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");
    const sc = Math.max(0.28, Math.min(2.2, pixelScale * (cfg.scaleMultiplier || 1.0)));
    const deg = -(rollRad * 180) / Math.PI;
    wrap.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -64.4%) rotate(${deg.toFixed(1)}deg) scale(${sc.toFixed(3)})`;
  }

  function hide() {
    wrap.classList.add("hidden");
  }

  return {
    attachAudioElement: driver.attachAudioElement,
    pulseBoundary: driver.pulseBoundary,
    setExpression: driver.setExpression,
    update,
    updateScreenPosition,
    hide,
    getDebugInfo: () => ({
      ...driver.getDebugInfo(),
      mouthState: activeMouthState,
      screenPos: lastScreenPos,
    }),
  };
}

// ============================================================================
// 3. 일러스트 모드 전용 실시간 음량(RMS) 기반 립싱크 컨트롤러
// ★ 3D와 동일한 공용 WebAudio AnalyserNode(RMS)를 직결해 픽셀 정렬된
//   teacher_idle.jpg(입 다묾) + teacher_speaking.jpg(입 벌림) 레이어를 60fps로 블렌딩!
// ★ 타이밍 보장:
//   - fetch 대기 중(아직 오디오 미재생) -> 입 다묾 (0)
//   - 오디오 재생 중 -> 실시간 RMS 음량 높으면 열림(1), 낮으면 다묾(0) 자연 반복!
//   - 오디오 종료(ended/pause/onEnd) -> 즉시 입 다묾 (0) — 끝난 뒤 벌어짐 0%!
//   - listening 상태 -> teacher_listening.jpg 유지 + 입 레이어 0!
// ============================================================================
export function createIllustLipsyncController({
  baseImgEl,
  speakImgEl,
  wideImgEl = null,
  isBrowserFallbackSpeaking = () => false,
} = {}) {
  let active = true;
  let state = "idle"; // "idle" | "listening" | "thinking" | "speaking"
  let avatars = {
    idle: "./assets/teacher_idle.jpg",
    listening: "./assets/teacher_listening.jpg",
    speaking: "./assets/teacher_speaking.jpg",
    speakingWide: "./assets/teacher_speaking_wide.jpg",
  };

  let rafId = null;
  let lastTs = 0;
  let waveTime = 0;
  let boundaryPulse = 0;
  let mouthLevel = 0;
  let mouthStage = 0; // 0(닫힘) | 1(살짝) | 2(반) | 3(열림) | 4(크게)
  let mouthOpen = false;
  let lastRms = 0;
  let usingFallbackWave = false;
  let openTransitions = 0;
  let maxRmsSeen = 0;
  let maxMouthLevelSeen = 0;
  let maxMouthStageSeen = 0;
  let boundAudioEl = null;

  function applyBaseImage() {
    if (baseImgEl) {
      const targetSrc = state === "listening" ? avatars.listening || avatars.idle : avatars.idle;
      if (targetSrc && baseImgEl.getAttribute("src") !== targetSrc) {
        baseImgEl.setAttribute("src", targetSrc);
      }
    }
    if (speakImgEl) {
      const spSrc = avatars.speaking || avatars.idle;
      if (spSrc && speakImgEl.getAttribute("src") !== spSrc) {
        speakImgEl.setAttribute("src", spSrc);
      }
    }
    if (wideImgEl) {
      const wdSrc = avatars.speakingWide || avatars.speaking || avatars.idle;
      if (wdSrc && wideImgEl.getAttribute("src") !== wdSrc) {
        wideImgEl.setAttribute("src", wdSrc);
      }
    }
  }

  function renderMouthDom() {
    const clamped = Math.max(0, Math.min(1, mouthLevel));
    // ★ 5단계 입모양(0:닫힘 / 1:살짝 / 2:반 / 3:열림 / 4:크게) 연속 크로스페이드
    //   0.00~0.52: idle -> speaking (Stage 0 -> 1 -> 2 -> 3)
    //   0.52~1.00: speaking -> speakingWide (Stage 3 -> 4)
    const speakOp = clamped <= 0.01 ? 0 : Math.min(1, clamped / 0.52);
    const wideOp = clamped <= 0.52 ? 0 : Math.min(1, (clamped - 0.52) / 0.48);

    const nextStage =
      clamped < 0.08 ? 0 : clamped < 0.28 ? 1 : clamped < 0.50 ? 2 : clamped < 0.74 ? 3 : 4;
    mouthStage = nextStage;
    if (nextStage > maxMouthStageSeen) maxMouthStageSeen = nextStage;

    const nextOpen = nextStage >= 1;
    if (nextOpen !== mouthOpen) {
      if (nextOpen) openTransitions += 1;
      mouthOpen = nextOpen;
    }
    if (speakImgEl) {
      speakImgEl.style.opacity = speakOp <= 0.01 ? "0" : speakOp.toFixed(3);
      speakImgEl.dataset.mouthOpen = mouthOpen ? "1" : "0";
      speakImgEl.dataset.mouthStage = String(mouthStage);
      speakImgEl.dataset.mouthLevel = clamped.toFixed(2);
    }
    if (wideImgEl) {
      wideImgEl.style.opacity = wideOp <= 0.01 ? "0" : wideOp.toFixed(3);
      wideImgEl.dataset.mouthStage = String(mouthStage);
    }
    if (baseImgEl) {
      baseImgEl.dataset.mouthOpen = mouthOpen ? "1" : "0";
      baseImgEl.dataset.mouthStage = String(mouthStage);
    }
  }

  function stopLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastTs = 0;
  }

  function forceCloseMouth() {
    mouthLevel = 0;
    boundaryPulse = 0;
    lastRms = 0;
    usingFallbackWave = false;
    renderMouthDom();
  }

  function tick(now) {
    rafId = null;
    if (!active || state !== "speaking") {
      forceCloseMouth();
      return;
    }
    const dt = lastTs > 0 ? Math.min(0.08, Math.max(0.008, (now - lastTs) / 1000)) : 0.016;
    lastTs = now;
    waveTime += dt;

    if (boundaryPulse > 0) {
      boundaryPulse = Math.max(0, boundaryPulse - dt * 6.5);
    }

    const audioPlaying = isSharedAudioActivelyPlaying();
    const browserSpeaking = !audioPlaying && Boolean(isBrowserFallbackSpeaking && isBrowserFallbackSpeaking());
    let target = 0;

    if (audioPlaying) {
      usingFallbackWave = false;
      const rms = sampleSharedAudioRms();
      const val = rms !== null ? rms : 0;
      lastRms = val;
      if (val > maxRmsSeen) maxRmsSeen = val;

      // ★ 노이즈 게이트(0.032) 이상일 때만 입이 열리고, 음절 강약에 맞춰 0~1로 들썩임!
      const gated = val > 0.032 ? Math.min(1, (val - 0.032) * 3.1) : 0;
      // RMS가 실제로 존재할 때만 자음 바운더리 펄스 보조
      target = gated > 0 ? Math.min(1, gated + boundaryPulse * 0.18) : 0;
    } else if (browserSpeaking) {
      // 브라우저 SpeechSynthesis 폴백 재생 중일 때만 자연 음절 파형 구동
      usingFallbackWave = true;
      lastRms = 0;
      const s1 = Math.max(0, Math.sin(waveTime * Math.PI * 2 * 3.3));
      const s2 = 0.5 + 0.5 * Math.sin(waveTime * Math.PI * 2 * 5.9 + 1.1);
      const gate = Math.sin(waveTime * Math.PI * 2 * 0.72) > -0.62 ? 1 : 0;
      target = Math.min(1, Math.max(s1 * (0.45 + 0.55 * s2) * gate, boundaryPulse * 0.8));
    } else {
      // ★ /tts fetch 대기 중이거나 오디오 종료 직후: 입은 반드시 다물고 대기!
      usingFallbackWave = false;
      lastRms = 0;
      target = 0;
    }

    const rate = target > mouthLevel ? 26.0 : 18.0;
    mouthLevel += (target - mouthLevel) * Math.min(1, dt * rate);
    if (target === 0 && mouthLevel < 0.025) mouthLevel = 0;
    if (mouthLevel > maxMouthLevelSeen) maxMouthLevelSeen = mouthLevel;

    renderMouthDom();
    rafId = requestAnimationFrame(tick);
  }

  function ensureLoop() {
    if (!active || state !== "speaking") return;
    if (rafId === null && typeof requestAnimationFrame === "function") {
      lastTs = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  const onAudioEndedOrPaused = () => {
    // ★ 오디오 재생 종료/일시정지 즉시(0ms) 입 다묾! (끝난 뒤 벌어짐 원천 차단)
    forceCloseMouth();
  };

  const onAudioPlaying = () => {
    resumeSharedAudioContext();
    if (active && state === "speaking") {
      ensureLoop();
    }
  };

  function attachAudioElement(audioEl) {
    if (!audioEl) return false;
    const ok = attachSharedAudioElement(audioEl);
    if (boundAudioEl !== audioEl) {
      if (boundAudioEl) {
        boundAudioEl.removeEventListener("ended", onAudioEndedOrPaused);
        boundAudioEl.removeEventListener("pause", onAudioEndedOrPaused);
        boundAudioEl.removeEventListener("playing", onAudioPlaying);
      }
      boundAudioEl = audioEl;
      boundAudioEl.addEventListener("ended", onAudioEndedOrPaused);
      boundAudioEl.addEventListener("pause", onAudioEndedOrPaused);
      boundAudioEl.addEventListener("playing", onAudioPlaying);
    }
    return ok;
  }

  function setAvatars(nextAvatars = {}) {
    avatars = {
      idle: nextAvatars.idle || avatars.idle,
      listening: nextAvatars.listening || nextAvatars.idle || avatars.listening,
      speaking: nextAvatars.speaking || nextAvatars.idle || avatars.speaking,
      speakingWide: nextAvatars.speakingWide || nextAvatars.speaking || avatars.speakingWide,
    };
    applyBaseImage();
  }

  function setState(nextState) {
    const prev = state;
    state = nextState || "idle";
    applyBaseImage();
    if (state === "speaking" && active) {
      if (prev !== "speaking") {
        // 새 발화 시작 시 입은 닫힌 상태에서 시작 -> 실제 오디오 음량이 들어오면 열림!
        forceCloseMouth();
      }
      ensureLoop();
    } else {
      stopLoop();
      forceCloseMouth();
    }
  }

  function setActive(isActive) {
    active = Boolean(isActive);
    if (!active) {
      stopLoop();
      forceCloseMouth();
    } else {
      applyBaseImage();
      if (state === "speaking") ensureLoop();
    }
  }

  function pulseBoundary() {
    if (!active || state !== "speaking") return;
    boundaryPulse = 1.0;
  }

  function resetStats() {
    openTransitions = 0;
    maxRmsSeen = 0;
    maxMouthLevelSeen = 0;
    maxMouthStageSeen = 0;
  }

  function getDebugInfo() {
    const tap = getSharedAudioTapDebug();
    return {
      illustUsesAmp: true,
      mouthStagesCount: 5,
      active,
      state,
      hasAudioAnalyser: tap.hasAudioAnalyser,
      audioCtxState: tap.audioCtxState,
      audioPlaying: tap.audioPlaying,
      rms: Number(lastRms.toFixed(3)),
      mouthLevel: Number(mouthLevel.toFixed(3)),
      mouthStage,
      mouthOpen,
      openTransitions,
      maxRmsSeen: Number(maxRmsSeen.toFixed(3)),
      maxMouthLevelSeen: Number(maxMouthLevelSeen.toFixed(3)),
      maxMouthStageSeen,
      usingFallbackWave,
      baseSrc: baseImgEl ? baseImgEl.getAttribute("src") : null,
      speakSrc: speakImgEl ? speakImgEl.getAttribute("src") : null,
      wideSrc: wideImgEl ? wideImgEl.getAttribute("src") : null,
      speakOpacity: speakImgEl ? Number(speakImgEl.style.opacity || 0) : 0,
      wideOpacity: wideImgEl ? Number(wideImgEl.style.opacity || 0) : 0,
    };
  }

  applyBaseImage();
  forceCloseMouth();

  return {
    attachAudioElement,
    setAvatars,
    setState,
    setActive,
    pulseBoundary,
    forceCloseMouth,
    resetStats,
    getDebugInfo,
  };
}
