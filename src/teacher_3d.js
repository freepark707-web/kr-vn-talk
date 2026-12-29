// ============================================================================
// 🧑‍🏫 src/teacher_3d.js — 친근한 성인 3D 선생님 컨트롤러 (3D 토글 선택 시에만 지연 로드)
// ★ 무료 CC0 휴머노이드(Quaternius Ultimate Modular Women Casual.glb) + Three.js
// ★ 상태 연동: idle(차분한 호흡·대기) / speaking(부드러운 대화 손짓) / listening(경청 끄덕임) / thinking(살짝 기울임)
// ★ 일러스트 모드일 때는 rAF 루프를 완전히 정지해 CPU/GPU 사용량 0% 유지.
// ============================================================================

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { APP_CONFIG } from "../config/app_config.js";
import { createFaceLipsyncOverlay } from "./lipsync_overlay.js?v=1.0.0";

export function createTeacher3DController(containerEl) {
  const cfg = APP_CONFIG.teacher3d;
  let renderer = null;
  let scene = null;
  let camera = null;
  let canvas = null;
  let resizeObserver = null;

  let loaded = false;
  let loadingPromise = null;
  let active = false;
  let rafId = null;
  let lastTime = 0;
  let elapsed = 0;

  let currentState = "idle"; // "idle" | "listening" | "thinking" | "speaking"
  let currentDirection = "vi_to_ko";
  let currentFps = 60;
  let fpsFrames = 0;
  let fpsAccum = 0;

  // 스켈레톤 본 맵 & 초기 휴식/부모 월드 쿼터니언 저장 (로컬 축 꼬임 0% 보장)
  const bones = {};
  const restQuats = {};
  const parentWorldQuats = {};
  const parentWorldInvQuats = {};
  const matsByName = {};
  let characterRoot = null;
  let lipsyncOverlay = null;
  let mouthAnchor = null;
  let mouthRightAnchor = null;
  let lastHeadRoll = 0;
  const projCenter = new THREE.Vector3();
  const projRight = new THREE.Vector3();

  // 보간용 현재 제스처 가중치 (부드러운 상태 전환)
  const weights = { talk: 0, listen: 0, think: 0 };
  const tmpEuler = new THREE.Euler(0, 0, 0, "XYZ");
  const tmpWorldQ = new THREE.Quaternion();
  const tmpLocalQ = new THREE.Quaternion();

  // 월드 기준 회전(X=앞뒤 끄덕/팔 앞으로, Y=좌우 도리도리, Z=팔 상하 내리기/올리기)을
  // 각 본의 로컬 축으로 정확히 변환해 적용
  function applyBoneWorldDelta(name, wx, wy, wz) {
    const b = bones[name];
    const rq = restQuats[name];
    const pw = parentWorldQuats[name];
    const pwi = parentWorldInvQuats[name];
    if (!b || !rq || !pw || !pwi) return;
    tmpEuler.set(wx, wy, wz, "XYZ");
    tmpWorldQ.setFromEuler(tmpEuler);
    tmpLocalQ.copy(pwi).multiply(tmpWorldQ).multiply(pw);
    b.quaternion.copy(tmpLocalQ).multiply(rq);
  }

  function applyDirectionOutfit(dirId) {
    currentDirection = dirId;
    const theme = (cfg.outfits && cfg.outfits[dirId]) || cfg.outfits.vi_to_ko;
    if (!theme) return;
    if (matsByName.White) {
      matsByName.White.color.setHex(theme.topColor);
      matsByName.White.roughness = 0.78;
    }
    if (matsByName.Orange) {
      matsByName.Orange.color.setHex(theme.bottomColor);
      matsByName.Orange.roughness = 0.85;
    }
    if (matsByName.Hair_Blond) {
      matsByName.Hair_Blond.color.setHex(theme.hairMain);
      matsByName.Hair_Blond.roughness = 0.72;
    }
    if (matsByName.Hair_Brown) {
      matsByName.Hair_Brown.color.setHex(theme.hairAccent);
      matsByName.Hair_Brown.roughness = 0.72;
    }
    if (matsByName.Skin) {
      matsByName.Skin.color.setHex(theme.skinTone);
      matsByName.Skin.roughness = 0.68;
    }
  }

  function buildWarmStudyBackdrop(sc) {
    // 따뜻한 햇살 공부방 배경 (기존 일러스트 선생님과 자연스럽게 어울리는 차분한 톤)
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xe6dac9,
      roughness: 0.94,
      metalness: 0.02,
    });
    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 5.0), wallMat);
    backWall.position.set(0, 1.4, -1.65);
    backWall.receiveShadow = true;
    sc.add(backWall);

    // 좌측 은은한 우드 선반 실루엣
    const woodMat = new THREE.MeshStandardMaterial({ color: 0xb7906c, roughness: 0.85 });
    const shelf1 = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.06, 0.25), woodMat);
    shelf1.position.set(-1.35, 1.92, -1.5);
    sc.add(shelf1);
    const shelf2 = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.06, 0.25), woodMat);
    shelf2.position.set(-1.42, 1.52, -1.5);
    sc.add(shelf2);

    // 책 소품 2~3권
    const bookColors = [0x4c7866, 0xc98a63, 0x5c6d82];
    bookColors.forEach((col, i) => {
      const book = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.22 + (i % 2) * 0.04, 0.16),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.8 })
      );
      book.position.set(-1.55 + i * 0.11, 2.06, -1.48);
      sc.add(book);
    });

    // 우측 화분 느낌 녹색 포인트
    const pot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.1, 0.18, 10),
      new THREE.MeshStandardMaterial({ color: 0xc99c7c, roughness: 0.88 })
    );
    pot.position.set(1.28, 1.32, -1.42);
    sc.add(pot);
    const plant = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0x557e63, roughness: 0.85 })
    );
    plant.scale.set(1, 1.2, 0.85);
    plant.position.set(1.28, 1.54, -1.42);
    sc.add(plant);
  }

  function syncSize() {
    if (!renderer || !camera || !containerEl) return;
    const w = Math.max(120, containerEl.clientWidth || 390);
    const h = Math.max(120, containerEl.clientHeight || 320);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  }

  async function ensureLoaded() {
    if (loaded) return true;
    if (loadingPromise) return loadingPromise;

    loadingPromise = (async () => {
      canvas = containerEl.querySelector("#teacher-3d-canvas");
      if (!canvas) {
        canvas = document.createElement("canvas");
        canvas.id = "teacher-3d-canvas";
        canvas.className = "teacher-3d-canvas";
        containerEl.appendChild(canvas);
      }

      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        powerPreference: "high-performance",
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.maxPixelRatio || 2));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;

      scene = new THREE.Scene();
      scene.background = new THREE.Color(0xe6dac9);

      camera = new THREE.PerspectiveCamera(cfg.camera.fov, 1.2, 0.1, 30);
      camera.position.set(cfg.camera.x, cfg.camera.y, cfg.camera.z);
      camera.lookAt(0, cfg.camera.lookAtY, 0);

      // 따뜻한 스튜디오 3점 조명 (얼굴 그림자 부드럽게)
      const hemi = new THREE.HemisphereLight(0xfff9f0, 0xb8a38f, 1.45);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfff4e4, 1.55);
      keyLight.position.set(1.8, 2.8, 3.6);
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0xe6f0ff, 0.92);
      fillLight.position.set(-2.2, 2.0, 3.2);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0xffe7c4, 0.65);
      rimLight.position.set(0.2, 2.8, -2.5);
      scene.add(rimLight);

      buildWarmStudyBackdrop(scene);

      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(cfg.modelUrl);
      const model = gltf.scene;

      // 모델 바운딩 박스 기준 자동 높이 정규화 (키 1.72m 기준으로 일정하게 배치)
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      box.getSize(size);
      const targetHeight = cfg.targetHeight || 1.72;
      const scaleFactor = size.y > 0.001 ? targetHeight / size.y : 1;
      model.scale.setScalar(scaleFactor);

      const scaledBox = new THREE.Box3().setFromObject(model);
      const center = new THREE.Vector3();
      scaledBox.getCenter(center);
      model.position.set(-center.x, -scaledBox.min.y, -center.z);

      // 스켈레톤 본 & 머티리얼 수집
      model.traverse((obj) => {
        if (obj.isBone) {
          bones[obj.name] = obj;
          restQuats[obj.name] = obj.quaternion.clone();
        }
        if (obj.isMesh && obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => {
            if (m && m.name && !matsByName[m.name]) {
              matsByName[m.name] = m;
            }
          });
        }
      });

      characterRoot = new THREE.Group();
      characterRoot.add(model);
      scene.add(characterRoot);
      characterRoot.updateMatrixWorld(true);

      // 각 본의 부모 월드 쿼터니언 캐싱 (월드 축 기준 정확한 제스처 변환용)
      Object.keys(bones).forEach((name) => {
        const b = bones[name];
        const pw = new THREE.Quaternion();
        if (b.parent) b.parent.getWorldQuaternion(pw);
        parentWorldQuats[name] = pw;
        parentWorldInvQuats[name] = pw.clone().invert();
      });

      applyDirectionOutfit(currentDirection);
      syncSize();

      // ★ 2D 얼굴/입 오버레이 립싱크 마운트 (Head 본에 입 앵커 부착 → 끄덕임/기울임 100% 추적!)
      const lsCfg = cfg.lipsync || {};
      if (lsCfg.enabled !== false) {
        lipsyncOverlay = createFaceLipsyncOverlay(containerEl, lsCfg);
        const anchorPos = lsCfg.anchorWorldPos || { x: 0, y: 1.495, z: 0.105 };
        const refW = Number(lsCfg.referenceWidthM) || 0.12;
        const headParent = bones.Head || characterRoot;

        mouthAnchor = new THREE.Object3D();
        const worldPt = new THREE.Vector3(anchorPos.x, anchorPos.y, anchorPos.z);
        mouthAnchor.position.copy(headParent.worldToLocal(worldPt.clone()));
        headParent.add(mouthAnchor);

        mouthRightAnchor = new THREE.Object3D();
        const worldRightPt = new THREE.Vector3(anchorPos.x + refW, anchorPos.y, anchorPos.z);
        mouthRightAnchor.position.copy(headParent.worldToLocal(worldRightPt));
        headParent.add(mouthRightAnchor);
      }

      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => syncSize());
        resizeObserver.observe(containerEl);
      } else {
        window.addEventListener("resize", syncSize);
      }

      loaded = true;
      return true;
    })();

    return loadingPromise;
  }

  function updatePose(dt) {
    elapsed += dt;
    const blendSpeed = Math.min(1, dt * (cfg.gestureBlendSpeed || 6.5));
    const targetTalk = currentState === "speaking" ? 1 : 0;
    const targetListen = currentState === "listening" ? 1 : 0;
    const targetThink = currentState === "thinking" ? 1 : 0;

    weights.talk += (targetTalk - weights.talk) * blendSpeed;
    weights.listen += (targetListen - weights.listen) * blendSpeed;
    weights.think += (targetThink - weights.think) * blendSpeed;

    const wTalk = weights.talk;
    const wListen = weights.listen;
    const wThink = weights.think;

    // 1) 차분한 호흡 & 상체 움직임 (월드 기준: +X 앞으로 숙임, Y 좌우 회전)
    const breath = Math.sin(elapsed * 1.75);
    const subtleSway = Math.sin(elapsed * 0.85) * 0.025;
    applyBoneWorldDelta("Torso", breath * 0.015 + wListen * 0.04, subtleSway, 0);
    applyBoneWorldDelta("Chest", breath * 0.02 + wTalk * Math.sin(elapsed * 3.1) * 0.02, wTalk * Math.sin(elapsed * 1.9) * 0.04, 0);

    // 2) 머리 & 목: 대기(은은한 시선) / 듣기(따뜻한 끄덕임 nod) / 말하기(강조) / 생각(살짝 기울임)
    const nodCycle = Math.sin(elapsed * 2.8);
    const nodPulse = nodCycle > 0.25 ? Math.sin((nodCycle - 0.25) * 4.2) * 0.14 : 0;

    const headPitch =
      breath * 0.018 +
      wListen * (0.04 + nodPulse) +
      wTalk * (Math.sin(elapsed * 4.2) * 0.06) -
      wThink * 0.03;
    const headYaw =
      Math.sin(elapsed * 0.65) * 0.05 +
      wTalk * Math.sin(elapsed * 2.0) * 0.09 -
      wThink * 0.06;
    const headRoll =
      Math.sin(elapsed * 0.5) * 0.025 +
      wListen * 0.055 +
      wThink * 0.11 +
      wTalk * Math.sin(elapsed * 1.6) * 0.045;
    lastHeadRoll = headRoll;

    applyBoneWorldDelta("Neck", headPitch * 0.4, headYaw * 0.35, headRoll * 0.35);
    applyBoneWorldDelta("Head", headPitch * 0.65, headYaw * 0.65, headRoll * 0.65);

    // 3) 팔 & 손 제스처 (월드 축 기준 100% 정확):
    //    - 캐릭터는 +Z(카메라)를 바라보며, 왼팔은 +X 쪽, 오른팔은 -X 쪽에 위치
    //    - 왼팔 내리기 = 월드 Z -1.24 rad (~-71°), 오른팔 내리기 = 월드 Z +1.24 rad (~+71°)
    //    - 팔꿈치 가슴 앞으로 굽히기 = 월드 X -0.95 rad (내려진 팔에서 전완을 앞·위(+Z/+Y)로!)
    const tWaveL = Math.sin(elapsed * 3.3);
    const tWaveR = Math.sin(elapsed * 3.3 + 1.5);

    // 왼팔 (+X 측)
    const lUpperZ = -1.24 + wTalk * (0.20 + tWaveL * 0.08);
    const lUpperX = -0.08 + wTalk * (-0.24 - tWaveL * 0.10) - wListen * 0.06;
    const lLowerX = -0.18 + wTalk * (-1.15 - tWaveL * 0.22) - wListen * 0.22;
    const lLowerY = wTalk * (-0.28 + tWaveL * 0.14);

    applyBoneWorldDelta("UpperArmL", lUpperX, 0, lUpperZ);
    applyBoneWorldDelta("LowerArmL", lLowerX, lLowerY, 0);
    applyBoneWorldDelta("HandL", wTalk * (tWaveL * 0.18), 0, 0);

    // 오른팔 (-X 측, 대칭)
    const rUpperZ = 1.24 - wTalk * (0.22 + tWaveR * 0.08) - wThink * 0.15;
    const rUpperX = -0.08 + wTalk * (-0.26 - tWaveR * 0.12) - wThink * 0.24 - wListen * 0.06;
    const rLowerX = -0.18 + wTalk * (-1.22 - tWaveR * 0.24) - wThink * 0.95 - wListen * 0.22;
    const rLowerY = wTalk * (0.28 - tWaveR * 0.14);

    applyBoneWorldDelta("UpperArmR", rUpperX, 0, rUpperZ);
    applyBoneWorldDelta("LowerArmR", rLowerX, rLowerY, 0);
    applyBoneWorldDelta("HandR", wTalk * (tWaveR * 0.18), 0, 0);
  }

  function loop(now) {
    if (!active) return;
    rafId = requestAnimationFrame(loop);

    const rawDt = lastTime ? (now - lastTime) / 1000 : 1 / 60;
    lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);

    fpsFrames += 1;
    fpsAccum += rawDt;
    if (fpsAccum >= 0.45) {
      currentFps = Math.round(fpsFrames / fpsAccum);
      fpsFrames = 0;
      fpsAccum = 0;
    }

    updatePose(dt);
    if (renderer && scene && camera) {
      renderer.render(scene, camera);
      if (lipsyncOverlay && mouthAnchor && mouthRightAnchor && containerEl) {
        mouthAnchor.getWorldPosition(projCenter);
        mouthRightAnchor.getWorldPosition(projRight);
        projCenter.project(camera);
        projRight.project(camera);

        const cw = containerEl.clientWidth || 390;
        const ch = containerEl.clientHeight || 320;
        const px = (projCenter.x * 0.5 + 0.5) * cw;
        const py = (-projCenter.y * 0.5 + 0.5) * ch;
        const rx = (projRight.x * 0.5 + 0.5) * cw;
        const ry = (-projRight.y * 0.5 + 0.5) * ch;
        const pixDist = Math.hypot(rx - px, ry - py);
        // SVG width=120px 기준으로 얼굴 폭(referenceWidthM)에 딱 맞게 스케일링
        const pixelScale = pixDist / 60;
        const inFront = projCenter.z >= -1 && projCenter.z <= 1;

        lipsyncOverlay.update(dt, { speaking: currentState === "speaking" });
        lipsyncOverlay.updateScreenPosition(px, py, pixelScale, lastHeadRoll, inFront);
      }
    }
  }

  async function start() {
    await ensureLoaded();
    if (active) return;
    active = true;
    lastTime = 0;
    syncSize();
    rafId = requestAnimationFrame(loop);
  }

  function stop() {
    active = false;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (lipsyncOverlay) lipsyncOverlay.hide();
  }

  function setState(nextState) {
    currentState = nextState || "idle";
  }

  function setDirection(dirId) {
    currentDirection = dirId || "vi_to_ko";
    if (loaded) applyDirectionOutfit(currentDirection);
  }

  function pulseSpeechBoundary() {
    if (lipsyncOverlay) lipsyncOverlay.pulseBoundary();
  }

  function setExpression(name, durationMs) {
    if (lipsyncOverlay) lipsyncOverlay.setExpression(name, durationMs);
  }

  function attachAudioElement(audioEl) {
    return lipsyncOverlay ? lipsyncOverlay.attachAudioElement(audioEl) : false;
  }

  function getDebugInfo() {
    return {
      loaded,
      active,
      state: currentState,
      direction: currentDirection,
      fps: currentFps,
      boneCount: Object.keys(bones).length,
      weights: {
        talk: Number(weights.talk.toFixed(2)),
        listen: Number(weights.listen.toFixed(2)),
        think: Number(weights.think.toFixed(2)),
      },
      lipsync: lipsyncOverlay ? lipsyncOverlay.getDebugInfo() : null,
    };
  }

  return {
    start,
    stop,
    setState,
    setDirection,
    pulseSpeechBoundary,
    setExpression,
    attachAudioElement,
    getDebugInfo,
  };
}
