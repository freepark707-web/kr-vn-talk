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

  // 오디오 진폭 분석기 (1순위: WebAudio AnalyserNode 연결 시)
  let audioCtx = null;
  let analyser = null;
  let audioData = null;
  let attachedAudioEl = null;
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
    if (!audioEl || typeof window === "undefined") return false;
    if (attachedAudioEl === audioEl && analyser) {
      if (audioCtx && audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
      }
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      const src = audioCtx.createMediaElementSource(audioEl);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.65;
      src.connect(analyser);
      analyser.connect(audioCtx.destination);
      audioData = new Uint8Array(analyser.frequencyBinCount);
      attachedAudioEl = audioEl;
      return true;
    } catch (_e) {
      return false;
    }
  }

  function sampleAudioRms() {
    if (!analyser || !audioData) return null;
    try {
      analyser.getByteTimeDomainData(audioData);
      let sumSq = 0;
      for (let i = 0; i < audioData.length; i += 1) {
        const v = (audioData[i] - 128) / 128;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / audioData.length);
      lastLiveRms = Math.min(1, rms * 5.6);
      return lastLiveRms;
    } catch (_e) {
      return null;
    }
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
      const audioPlaying = Boolean(attachedAudioEl && !attachedAudioEl.paused && !attachedAudioEl.ended);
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
      hasAudioAnalyser: Boolean(analyser),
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
