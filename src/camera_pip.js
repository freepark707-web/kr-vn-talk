// ============================================================================
// 📷 src/camera_pip.js — Zalo / FaceTime 스타일 100% 로컬 전용 Self-View 카메라 PiP
// ★ 프라이버시 절대 원칙:
//    - 전면 카메라(facingMode: "user") 영상은 오직 화면의 <video> 미리보기 전용!
//    - 서버/네트워크/Worker/STT로 영상 프레임·스트림을 절대 전송·녹화·저장하지 않음 (전송 0%).
//    - audio: false 고정 — iOS Safari STT 마이크 세션과 절대 충돌하지 않음.
// ★ iOS Safari 대응:
//    - playsinline + webkit-playsinline + muted 필수 지정 (전체화면 강제 전환 방지)
//    - 권한 거부·미지원 시 에러 없이 조용히 마이크 파형 PiP 폴백.
// ============================================================================

export function createSelfCameraPip({ pipEl, videoEl, camBtnEl, onStateChange, config = {} } = {}) {
  const cfg = {
    enabled: true,
    mirror: true,
    idealWidth: 360,
    idealHeight: 480,
    ...(config || {}),
  };

  let stream = null;
  let active = false;
  let busy = false;
  let permission = "prompt"; // "prompt" | "granted" | "denied" | "unsupported" | "error"

  function isSupported() {
    return Boolean(
      cfg.enabled !== false &&
        typeof navigator !== "undefined" &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === "function"
    );
  }

  function syncUi() {
    if (pipEl) {
      pipEl.dataset.cam = active ? "on" : "off";
      pipEl.setAttribute("aria-pressed", String(active));
    }
    if (videoEl) {
      videoEl.classList.toggle("is-mirrored", cfg.mirror !== false);
    }
    if (camBtnEl) {
      camBtnEl.classList.toggle("is-cam-on", active);
      camBtnEl.classList.toggle("is-cam-off", !active);
      camBtnEl.setAttribute("aria-pressed", String(active));
      camBtnEl.title = active
        ? "내 카메라 끄기 (로컬 전용 · 전송 0%)"
        : "내 카메라 켜기 (로컬 전용 · 전송 0%)";
    }
    if (typeof onStateChange === "function") {
      onStateChange({ active, permission });
    }
  }

  function releaseTracks() {
    if (stream) {
      try {
        const vTracks = typeof stream.getVideoTracks === "function" ? stream.getVideoTracks() : [];
        vTracks.forEach((tr) => {
          try {
            tr.stop();
          } catch (_e) {
            /* ignore */
          }
        });
      } catch (_e) {
        /* ignore */
      }
      stream = null;
    }
    if (videoEl) {
      try {
        videoEl.pause();
      } catch (_e) {
        /* ignore */
      }
      videoEl.srcObject = null;
    }
  }

  function stop() {
    busy = false;
    active = false;
    releaseTracks();
    syncUi();
  }

  async function requestFrontVideoStream() {
    // 반드시 audio: false — 오디오는 STT 전담, 카메라 영상은 100% 로컬 화면 표시 전용!
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "user" },
          width: { ideal: cfg.idealWidth || 360 },
          height: { ideal: cfg.idealHeight || 480 },
        },
        audio: false,
      });
    } catch (err) {
      const name = String((err && err.name) || "");
      if (name === "OverconstrainedError" || name === "ConstraintNotSatisfiedError") {
        return await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      throw err;
    }
  }

  async function start() {
    if (active && stream) {
      const vTracks = typeof stream.getVideoTracks === "function" ? stream.getVideoTracks() : [];
      if (vTracks.some((t) => t.readyState === "live")) {
        syncUi();
        return { ok: true, permission: "granted" };
      }
    }
    if (busy) return { ok: active, permission };

    if (!isSupported()) {
      permission = "unsupported";
      active = false;
      syncUi();
      return { ok: false, reason: "unsupported" };
    }

    busy = true;
    try {
      const mediaStream = await requestFrontVideoStream();
      const videoTracks =
        mediaStream && typeof mediaStream.getVideoTracks === "function"
          ? mediaStream.getVideoTracks()
          : [];

      if (!videoTracks.length) {
        // 비디오 트랙이 없는 환경에서는 오디오 트랙에 손대지 않고 깔끔하게 마이크 파형 PiP 폴백
        permission = "unsupported";
        active = false;
        syncUi();
        return { ok: false, reason: "no-video-track" };
      }

      releaseTracks();
      stream = mediaStream;
      permission = "granted";

      // 사용자가 OS에서 카메라를 끊으면 자동으로 OFF 폴백
      videoTracks[0].onended = () => {
        if (stream === mediaStream) {
          active = false;
          releaseTracks();
          syncUi();
        }
      };

      if (videoEl) {
        videoEl.muted = true;
        videoEl.playsInline = true;
        videoEl.setAttribute("playsinline", "");
        videoEl.setAttribute("webkit-playsinline", "");
        videoEl.srcObject = mediaStream;
        try {
          await videoEl.play();
        } catch (_playErr) {
          // autoplay 정책으로 일시 지연되어도 srcObject는 연결 유지
        }
      }

      active = true;
      syncUi();
      return { ok: true, permission: "granted" };
    } catch (err) {
      const name = String((err && err.name) || "");
      permission =
        name === "NotAllowedError" || name === "PermissionDeniedError"
          ? "denied"
          : name === "NotFoundError" || name === "DevicesNotFoundError"
            ? "unsupported"
            : "error";
      active = false;
      releaseTracks();
      syncUi();
      return { ok: false, reason: permission };
    } finally {
      busy = false;
    }
  }

  async function toggle() {
    if (active) {
      stop();
      return { ok: true, active: false };
    }
    const res = await start();
    return { ok: Boolean(res && res.ok), active, reason: res && res.reason };
  }

  // 탭 종료/화면 이탈 시 카메라 하드웨어 즉시 해제 (iPhone 초록 점 끄기)
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", stop);
  }

  syncUi();

  return {
    start,
    stop,
    toggle,
    isActive: () => active,
    getStatus: () => ({
      supported: isSupported(),
      active,
      permission,
      mirror: cfg.mirror !== false,
      localOnly: true,
      networkUploads: 0,
    }),
  };
}
