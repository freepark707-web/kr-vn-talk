// ============================================================================
// 📷 src/camera_pip.js — Zalo / FaceTime 스타일 100% 로컬 전용 Self-View 카메라 PiP
// ★ 프라이버시 절대 원칙:
//    - 전면 카메라(facingMode: "user") 영상은 오직 화면의 <video> 미리보기 전용!
//    - 서버/네트워크/Worker/STT로 영상 프레임·스트림을 절대 전송·녹화·저장하지 않음 (전송 0%).
//    - audio: false 고정 — 모바일 STT 마이크 세션과 절대 충돌하지 않음.
// ★ Samsung / Android Chrome + iOS Safari 안정화:
//    - 3단계 점진적 제약 폴백: (1) landscape-native 640x480 user -> (2) facingMode:"user" -> (3) { video:true }
//    - 실제 비디오 프레임(videoWidth > 0)이 확인되기 전에는 절대 active=true로 올리지 않음 (검은 공허 0%!)
//    - 실패 시 정확한 OS 에러명(NotAllowedError / NotReadableError / OverconstrainedError 등)을 진단 상태로 노출.
// ============================================================================

export function createSelfCameraPip({ pipEl, videoEl, camBtnEl, onStateChange, config = {} } = {}) {
  const cfg = {
    enabled: true,
    mirror: true,
    // Android Camera2 HAL 호환을 위해 기본 640x480(가로 네이티브) 요청 후 CSS object-fit:cover로 세로 프레이밍
    idealWidth: 640,
    idealHeight: 480,
    frameWaitTimeoutMs: 2200,
    ...(config || {}),
  };

  let stream = null;
  let active = false;
  let busy = false;
  let permission = "prompt"; // "prompt" | "granted" | "denied" | "unsupported" | "error"
  let lastErrorName = "";
  let lastErrorMessage = "";
  let resolution = "";

  function isSupported() {
    return Boolean(
      cfg.enabled !== false &&
        typeof navigator !== "undefined" &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === "function"
    );
  }

  function hasLiveFrames() {
    if (!active || !stream) return false;
    const vTracks = typeof stream.getVideoTracks === "function" ? stream.getVideoTracks() : [];
    const liveTrack = vTracks.some((t) => t.readyState === "live" && !t.muted);
    if (!liveTrack) return false;
    if (videoEl && Number(videoEl.videoWidth || 0) <= 0) return false;
    return true;
  }

  function getStatus() {
    return {
      supported: isSupported(),
      active,
      hasLiveFrames: hasLiveFrames(),
      permission,
      resolution,
      lastErrorName,
      lastErrorMessage,
      mirror: cfg.mirror !== false,
      localOnly: true,
      networkUploads: 0,
    };
  }

  function syncUi() {
    const showCam = Boolean(active);
    if (pipEl) {
      pipEl.dataset.cam = showCam ? "on" : "off";
      pipEl.setAttribute("aria-pressed", String(showCam));
    }
    if (videoEl) {
      videoEl.classList.toggle("is-mirrored", cfg.mirror !== false);
    }
    if (camBtnEl) {
      camBtnEl.classList.toggle("is-cam-on", showCam);
      camBtnEl.classList.toggle("is-cam-off", !showCam);
      camBtnEl.setAttribute("aria-pressed", String(showCam));
      camBtnEl.title = showCam
        ? "내 카메라 끄기 (로컬 전용 · 전송 0%)"
        : "내 카메라 켜기 (로컬 전용 · 전송 0%)";
    }
    if (typeof onStateChange === "function") {
      onStateChange(getStatus());
    }
  }

  function releaseTracks() {
    if (stream) {
      try {
        const vTracks = typeof stream.getVideoTracks === "function" ? stream.getVideoTracks() : [];
        vTracks.forEach((tr) => {
          try {
            tr.onended = null;
            tr.onmute = null;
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
    resolution = "";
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
    // ★ 반드시 audio: false — 오디오는 STT 전담, 카메라 영상은 100% 로컬 화면 표시 전용!
    // ★ Samsung / Android Camera2 HAL 호환 3단계 폴백:
    //   1) landscape-native 640x480 + facingMode:"user" (세로 720x1280 제약으로 인한 NotReadableError/OverconstrainedError 회피)
    //   2) 제약 없는 facingMode:"user"
    //   3) 가장 단순한 { video: true }
    const attempts = [
      {
        video: {
          facingMode: "user",
          width: { ideal: Math.min(cfg.idealWidth || 640, 640) },
          height: { ideal: Math.min(cfg.idealHeight || 480, 480) },
        },
        audio: false,
      },
      { video: { facingMode: "user" }, audio: false },
      { video: true, audio: false },
    ];

    let lastErr = null;
    for (let i = 0; i < attempts.length; i += 1) {
      try {
        return await navigator.mediaDevices.getUserMedia(attempts[i]);
      } catch (err) {
        lastErr = err;
        const name = String((err && err.name) || "");
        // 사용자가 명시적으로 권한을 거부했거나 보안 컨텍스트(HTTP) 문제면 재시도하지 않고 즉시 보고
        if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
          throw err;
        }
        // Samsung/Android에서 하드웨어 점유 해제 여유를 아주 짧게(120ms) 주고 단순 제약으로 재시도
        if (i < attempts.length - 1) {
          await new Promise((r) => setTimeout(r, 120));
        }
      }
    }
    throw lastErr || new Error("getUserMedia failed");
  }

  async function attachAndVerifyFrames(mediaStream) {
    if (!videoEl) return true;
    videoEl.muted = true;
    videoEl.defaultMuted = true;
    videoEl.setAttribute("muted", "");
    videoEl.playsInline = true;
    videoEl.setAttribute("playsinline", "");
    videoEl.setAttribute("webkit-playsinline", "");
    videoEl.srcObject = mediaStream;

    // 실제 프레임이 그려질 때까지 대기 (검은 화면 상태로 메인 전환되는 것 원천 차단!)
    const waitFrames = new Promise((resolve) => {
      if (videoEl.videoWidth > 0 && videoEl.readyState >= 2) {
        resolve(true);
        return;
      }
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(tid);
        videoEl.removeEventListener("loadedmetadata", onReady);
        videoEl.removeEventListener("loadeddata", onReady);
        videoEl.removeEventListener("playing", onReady);
        resolve(ok);
      };
      const onReady = () => {
        if (videoEl.videoWidth > 0 || videoEl.readyState >= 2) {
          done(true);
        }
      };
      videoEl.addEventListener("loadedmetadata", onReady);
      videoEl.addEventListener("loadeddata", onReady);
      videoEl.addEventListener("playing", onReady);
      const tid = setTimeout(() => done(videoEl.videoWidth > 0), cfg.frameWaitTimeoutMs || 2200);
    });

    try {
      await videoEl.play();
    } catch (_playErr) {
      // 일부 기기에서 loadedmetadata 직후 play 재시도 필요
    }

    const gotMeta = await waitFrames;
    if (videoEl.paused) {
      try {
        await videoEl.play();
      } catch (_playErr2) {
        /* ignore */
      }
    }
    return Boolean(gotMeta && videoEl.videoWidth > 0);
  }

  async function start() {
    if (active && hasLiveFrames()) {
      syncUi();
      return { ok: true, permission: "granted", rawName: "" };
    }
    if (busy) return { ok: active, permission, rawName: lastErrorName };

    if (!isSupported()) {
      permission = "unsupported";
      lastErrorName = "NoMediaDevices";
      lastErrorMessage = "navigator.mediaDevices.getUserMedia unavailable";
      active = false;
      syncUi();
      return { ok: false, reason: "unsupported", rawName: lastErrorName };
    }

    busy = true;
    try {
      const mediaStream = await requestFrontVideoStream();
      const videoTracks =
        mediaStream && typeof mediaStream.getVideoTracks === "function"
          ? mediaStream.getVideoTracks()
          : [];

      if (!videoTracks.length) {
        permission = "unsupported";
        lastErrorName = "NoVideoTrack";
        lastErrorMessage = "MediaStream has no video track";
        active = false;
        syncUi();
        return { ok: false, reason: "no-video-track", rawName: lastErrorName };
      }

      releaseTracks();
      stream = mediaStream;

      const gotRealFrames = await attachAndVerifyFrames(mediaStream);
      if (!gotRealFrames || videoTracks[0].readyState !== "live") {
        // ★ 핵심 C: 검은 프레임(videoWidth===0)이면 절대 active=true로 올리지 않고 선생님 메인으로 자동 폴백!
        permission = "error";
        lastErrorName = "BlackFrameNoVideo";
        lastErrorMessage = "Camera opened but produced 0x0 frames";
        active = false;
        releaseTracks();
        syncUi();
        return { ok: false, reason: "error", rawName: lastErrorName };
      }

      permission = "granted";
      lastErrorName = "";
      lastErrorMessage = "";
      resolution = videoEl && videoEl.videoWidth ? `${videoEl.videoWidth}x${videoEl.videoHeight}` : "";

      // 사용자가 OS에서 카메라를 끊으면 즉시 선생님 메인으로 자동 폴백 (검은 공허 방지!)
      videoTracks[0].onended = () => {
        if (stream === mediaStream) {
          lastErrorName = "CamTrackEnded";
          active = false;
          releaseTracks();
          syncUi();
        }
      };

      active = true;
      syncUi();
      return { ok: true, permission: "granted", rawName: "" };
    } catch (err) {
      const name = String((err && err.name) || "UnknownCameraError");
      const msg = String((err && err.message) || "");
      lastErrorName = name;
      lastErrorMessage = msg;
      permission =
        name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError"
          ? "denied"
          : name === "NotFoundError" || name === "DevicesNotFoundError"
            ? "unsupported"
            : "error";
      active = false;
      releaseTracks();
      syncUi();
      return { ok: false, reason: permission, rawName: name, rawMessage: msg };
    } finally {
      busy = false;
    }
  }

  async function toggle() {
    if (active) {
      stop();
      return { ok: true, active: false, rawName: "" };
    }
    const res = await start();
    return {
      ok: Boolean(res && res.ok),
      active,
      reason: res && res.reason,
      rawName: (res && res.rawName) || lastErrorName,
    };
  }

  // 탭 종료/화면 이탈 시 카메라 하드웨어 즉시 해제
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", stop);
  }

  syncUi();

  return {
    start,
    stop,
    toggle,
    isActive: () => active,
    hasLiveFrames,
    getStatus,
  };
}
