// ============================================================================
// 👄 src/lipsync_overlay.js — 재사용 가능한 2D 토카보카식 립싱크 & 표정 오버레이
// ★ 3D 블렌드쉐입 없이 3D 아바타의 입 좌표에 2D SVG 입모양(닫힘/반쯤/크게) + 표정을 얹음.
// ★ 구동 우선순위:
//    1) WebAudio AnalyserNode (오디오 엘리먼트/스트림 연결 시 실시간 음량 RMS 분석)
//    2) 브라우저 SpeechSynthesis 폴백: 자연스러운 말하기 리듬 + onboundary 단어 펄스 싱크
// ★ 모든 입모양·색상·강도·리듬은 config 객체로 주입 가능 (꼬룡이 4형제 등 타 아바타 재사용).
// ============================================================================

const DEFAULT_LIPSYNC_CONFIG = {
  enabled: true,
  anchorWorldPos: { x: 0.0, y: 1.492, z: 0.105 },
  scaleMultiplier: 1.0,
  syllableHz: 6.2,
  secondaryHz: 11.4,
  pauseCycleHz: 1.35,
  boundaryBoost: 0.85,
  boundaryDecayPerSec: 6.5,
  halfThreshold: 0.24,
  wideThreshold: 0.62,
  expressionDurationMs: 2600,
  colors: {
    lipStroke: "#7f3c36",
    mouthFill: "#7b2d34",
    tongueFill: "#eb7c86",
    teethFill: "#fff9f5",
    blushFill: "#f48c96",
    browStroke: "#3b2c25",
  },
};

const SVG_NS = "http://www.w3.org/2000/svg";

function buildFaceSvgMarkup(colors) {
  const c = { ...DEFAULT_LIPSYNC_CONFIG.colors, ...(colors || {}) };
  // viewBox 0 0 120 90: 입 중심은 (60, 56), 양 볼은 (26, 44) & (94, 44), 눈웃음/눈썹은 상단 (32/88, 22)
  return `
    <svg class="lipsync-svg" viewBox="0 0 120 90" width="120" height="90" aria-hidden="true">
      <!-- 볼 홍조 (양 볼 안쪽에 딱 맞게 배치) -->
      <g class="ls-blush" opacity="0.26">
        <ellipse cx="37" cy="46" rx="7.2" ry="4.2" fill="${c.blushFill}" />
        <ellipse cx="83" cy="46" rx="7.2" ry="4.2" fill="${c.blushFill}" />
      </g>

      <!-- 표정: 방긋 반짝 하이라이트 (happy 시 볼 옆 작은 반짝임) -->
      <g class="ls-expr-happy-eyes" opacity="0">
        <circle cx="34" cy="44" r="1.8" fill="#ffffff" opacity="0.85" />
        <circle cx="86" cy="44" r="1.8" fill="#ffffff" opacity="0.85" />
      </g>

      <!-- 표정: 부드러운 격려 눈썹 — encourage 시에만 표시 -->
      <g class="ls-expr-encourage-brows" opacity="0">
        <path d="M 33 17 Q 40 14 46 12" fill="none" stroke="${c.browStroke}" stroke-width="2.4" stroke-linecap="round" />
        <path d="M 87 17 Q 80 14 74 12" fill="none" stroke="${c.browStroke}" stroke-width="2.4" stroke-linecap="round" />
      </g>

      <!-- 입 그룹 (중심 60, 58 — 말할 때 미세한 squash/stretch) -->
      <g class="ls-mouth-group" transform="translate(60 58)">
        <!-- 1) 닫힘: 부드러운 미소 -->
        <g class="ls-mouth ls-mouth-closed">
          <path d="M -12 -1 Q 0 7 12 -1" fill="none" stroke="${c.lipStroke}" stroke-width="3.2" stroke-linecap="round" />
        </g>

        <!-- 2) 반쯤 벌림: 귀여운 동글 말하기 입 -->
        <g class="ls-mouth ls-mouth-half" opacity="0">
          <ellipse cx="0" cy="2" rx="11.2" ry="6.8" fill="${c.mouthFill}" stroke="${c.lipStroke}" stroke-width="2.4" />
          <path d="M -7 -2 Q 0 -0.4 7 -2" fill="none" stroke="${c.teethFill}" stroke-width="2.5" stroke-linecap="round" />
          <ellipse cx="0" cy="5.2" rx="5.2" ry="2.2" fill="${c.tongueFill}" />
        </g>

        <!-- 3) 크게 벌림: 활기차게 말하는 토카보카 입 -->
        <g class="ls-mouth ls-mouth-wide" opacity="0">
          <path d="M -14 -2.5 Q 0 -5.5 14 -2.5 Q 15 12.5 0 13.5 Q -15 12.5 -14 -2.5 Z" fill="${c.mouthFill}" stroke="${c.lipStroke}" stroke-width="2.4" stroke-linejoin="round" />
          <path d="M -9.5 -2 Q 0 -0.2 9.5 -2 L 8.6 1.2 Q 0 2.3 -8.6 1.2 Z" fill="${c.teethFill}" />
          <ellipse cx="0" cy="8.8" rx="7.2" ry="3.3" fill="${c.tongueFill}" />
        </g>

        <!-- 4) 방긋 웃음 (happy 정지 표정) -->
        <g class="ls-mouth ls-mouth-happy" opacity="0">
          <path d="M -14 -2 Q 0 13 14 -2 Z" fill="${c.mouthFill}" stroke="${c.lipStroke}" stroke-width="2.4" stroke-linejoin="round" />
          <path d="M -10 -1.2 L 10 -1.2 L 8.8 1.6 Q 0 2.5 -8.8 1.6 Z" fill="${c.teethFill}" />
          <ellipse cx="0" cy="5.0" rx="5.2" ry="2.1" fill="${c.tongueFill}" />
        </g>

        <!-- 5) 격려/살짝 걱정 (encourage 정지 표정) -->
        <g class="ls-mouth ls-mouth-encourage" opacity="0">
          <path d="M -9 3 Q 0 -1 9 3" fill="none" stroke="${c.lipStroke}" stroke-width="3.0" stroke-linecap="round" />
        </g>
      </g>
    </svg>
  `;
}

export function createFaceLipsyncOverlay(containerEl, userConfig = {}) {
  const cfg = {
    ...DEFAULT_LIPSYNC_CONFIG,
    ...(userConfig || {}),
    colors: {
      ...DEFAULT_LIPSYNC_CONFIG.colors,
      ...((userConfig && userConfig.colors) || {}),
    },
  };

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

  // 오디오 진폭 분석기 (1순위: WebAudio AnalyserNode 연결 시)
  let audioCtx = null;
  let analyser = null;
  let audioData = null;

  let time = 0;
  let openness = 0;
  let boundaryPulse = 0;
  let activeMouthState = "closed";
  let expression = "neutral"; // "neutral" | "happy" | "encourage"
  let expressionUntil = 0;
  let lastScreenPos = { x: 0, y: 0, scale: 1, visible: false };

  function attachAudioElement(audioEl) {
    if (!audioEl || typeof window === "undefined") return false;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      const src = audioCtx.createMediaElementSource(audioEl);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      analyser.connect(audioCtx.destination);
      audioData = new Uint8Array(analyser.frequencyBinCount);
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
      return Math.min(1, rms * 5.2);
    } catch (_e) {
      return null;
    }
  }

  function pulseBoundary() {
    boundaryPulse = Math.min(1.0, Math.max(boundaryPulse, cfg.boundaryBoost));
  }

  function setExpression(nextExpr = "neutral", durationMs = cfg.expressionDurationMs) {
    expression = nextExpr === "happy" || nextExpr === "encourage" ? nextExpr : "neutral";
    expressionUntil = expression === "neutral" ? 0 : performance.now() + Math.max(800, Number(durationMs) || 2400);
  }

  function applyVisualState(mouthKey, smoothOpen) {
    activeMouthState = mouthKey;
    Object.keys(mouthEls).forEach((k) => {
      if (mouthEls[k]) mouthEls[k].setAttribute("opacity", k === mouthKey ? "1" : "0");
    });

    if (mouthGroup) {
      // 말할 때 미세한 탄력(squash & stretch)으로 살아있는 느낌
      const sx = 1 + smoothOpen * 0.08;
      const sy = 1 + smoothOpen * 0.14;
      mouthGroup.setAttribute("transform", `translate(60 58) scale(${sx.toFixed(3)} ${sy.toFixed(3)})`);
    }

    if (happyEyesEl) {
      happyEyesEl.setAttribute("opacity", expression === "happy" ? "0.92" : "0");
    }
    if (encourageBrowsEl) {
      encourageBrowsEl.setAttribute("opacity", expression === "encourage" ? "0.85" : "0");
    }
    if (blushEl) {
      const blushOp = expression === "happy" ? "0.52" : expression === "encourage" ? "0.34" : (smoothOpen > 0.15 ? "0.32" : "0.22");
      blushEl.setAttribute("opacity", blushOp);
    }
  }

  function update(dt, { speaking = false } = {}) {
    if (!cfg.enabled) {
      wrap.classList.add("hidden");
      return;
    }

    time += dt;
    if (expression !== "neutral" && expressionUntil > 0 && performance.now() > expressionUntil) {
      expression = "neutral";
      expressionUntil = 0;
    }

    // onboundary 단어 펄스 자연 감쇠
    if (boundaryPulse > 0) {
      boundaryPulse = Math.max(0, boundaryPulse - dt * cfg.boundaryDecayPerSec);
    }

    let targetOpen = 0;
    if (speaking) {
      const liveRms = sampleAudioRms();
      if (liveRms !== null && liveRms > 0.02) {
        // 1순위: 실제 WebAudio 진폭 분석값 사용
        targetOpen = Math.min(1, liveRms + boundaryPulse * 0.35);
      } else {
        // 폴백: 자연스러운 말하기 리듬 (음절 파형 + 미세 쉼 + onboundary 펄스 보강)
        const syl1 = Math.max(0, Math.sin(time * Math.PI * 2 * (cfg.syllableHz * 0.5)));
        const syl2 = 0.5 + 0.5 * Math.sin(time * Math.PI * 2 * (cfg.secondaryHz * 0.5) + 1.1);
        const pauseGate = Math.sin(time * Math.PI * 2 * (cfg.pauseCycleHz * 0.5)) > -0.72 ? 1.0 : 0.12;
        const rhythm = (0.28 + 0.55 * syl1 * (0.45 + 0.55 * syl2)) * pauseGate;
        targetOpen = Math.min(1, Math.max(rhythm, boundaryPulse));
      }
    } else {
      targetOpen = 0;
      boundaryPulse = 0;
    }

    const lerpRate = speaking ? 18.0 : 14.0;
    openness += (targetOpen - openness) * Math.min(1, dt * lerpRate);
    if (!speaking && openness < 0.03) openness = 0;

    let mouthKey = "closed";
    if (speaking) {
      if (openness >= cfg.wideThreshold) mouthKey = "wide";
      else if (openness >= cfg.halfThreshold) mouthKey = "half";
      else mouthKey = "closed";
    } else if (expression === "happy") {
      mouthKey = "happy";
    } else if (expression === "encourage") {
      mouthKey = "encourage";
    } else {
      mouthKey = "closed";
    }

    applyVisualState(mouthKey, openness);
  }

  function updateScreenPosition(px, py, pixelScale = 1, rollRad = 0, visible = true) {
    lastScreenPos = {
      x: Math.round(px),
      y: Math.round(py),
      scale: Number(pixelScale.toFixed(2)),
      visible: Boolean(visible && cfg.enabled),
    };
    if (!visible || !cfg.enabled) {
      wrap.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");
    const sc = Math.max(0.28, Math.min(2.2, pixelScale * (cfg.scaleMultiplier || 1.0)));
    const deg = -(rollRad * 180) / Math.PI;
    // SVG 안에서 입 중심이 (60, 58) = (50%, 64.4%)이므로 해당 기준점을 (px, py)에 정확히 정렬
    wrap.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -64.4%) rotate(${deg.toFixed(1)}deg) scale(${sc.toFixed(3)})`;
  }

  function hide() {
    wrap.classList.add("hidden");
  }

  function getDebugInfo() {
    return {
      enabled: Boolean(cfg.enabled),
      mouthState: activeMouthState,
      openness: Number(openness.toFixed(2)),
      expression,
      hasAudioAnalyser: Boolean(analyser),
      screenPos: lastScreenPos,
    };
  }

  return {
    attachAudioElement,
    pulseBoundary,
    setExpression,
    update,
    updateScreenPosition,
    hide,
    getDebugInfo,
  };
}
