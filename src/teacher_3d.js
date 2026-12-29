// ============================================================================
// 🧑‍🏫 src/teacher_3d.js — Ready Player Me 성인 3D 선생님 + 진짜 3D 비세임(Oculus + ARKit)
// ★ 로컬 번들 RPM GLB(/assets/models/teacher_rpm.glb) + Three.js (3D 토글 시에만 지연 로드)
// ★ 립싱크 구동 엔진(createLipsyncDriver from lipsync_overlay.js) 100% 재사용 →
//   출력 대상을 2D SVG에서 3D morphTargetInfluences(viseme_aa / 자음 비세임 / viseme_sil / mouthSmile / browInnerUp)로 전환!
// ★ 상태 연동: idle(은은한 호흡 + 미세 고개/어깨 움직임) / speaking(3D 입모양 + 부드러운 손짓)
//   / listening(따뜻한 경청 끄덕임) / thinking(고개 살짝 갸웃)
// ★ 일러스트 모드일 때는 rAF 루프를 완전히 정지해 CPU/GPU 사용량 0% 유지.
// ============================================================================

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { APP_CONFIG } from "../config/app_config.js";
import { createLipsyncDriver, createFaceLipsyncOverlay } from "./lipsync_overlay.js?v=2.0.0";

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
  let morphMeshes = []; // 3D Oculus Visemes + ARKit 블렌드쉐입을 가진 메시들
  let isRpmRig = false;
  let characterRoot = null;
  let wallMatRef = null;
  let hemiLightRef = null;

  // 립싱크 드라이버 (3D 비세임 기본 · 모프타겟 없는 모델일 때만 2D 오버레이 폴백)
  let lipsyncDriver = null;
  let lipsyncOverlay = null;
  let mouthAnchor = null;
  let mouthRightAnchor = null;
  let lastHeadRoll = 0;
  const projCenter = new THREE.Vector3();
  const projRight = new THREE.Vector3();
  const smoothedMorphs = {}; // 모프타겟별 부드러운 보간 캐시

  // 보간용 현재 제스처 가중치 (부드러운 상태 전환)
  const weights = { talk: 0, listen: 0, think: 0 };
  const tmpEuler = new THREE.Euler(0, 0, 0, "XYZ");
  const tmpWorldQ = new THREE.Quaternion();
  const tmpLocalQ = new THREE.Quaternion();

  function applyBoneWorldDelta(name, wx, wy, wz) {
    const b = bones[name];
    const rq = restQuats[name];
    const pw = parentWorldQuats[name];
    const pwi = parentWorldInvQuats[name];
    if (!b || !rq || !pw || !pwi) return false;
    tmpEuler.set(wx, wy, wz, "XYZ");
    tmpWorldQ.setFromEuler(tmpEuler);
    tmpLocalQ.copy(pwi).multiply(tmpWorldQ).multiply(pw);
    b.quaternion.copy(tmpLocalQ).multiply(rq);
    return true;
  }

  function applyBoneAlias(names, wx, wy, wz) {
    for (let i = 0; i < names.length; i += 1) {
      if (bones[names[i]]) {
        return applyBoneWorldDelta(names[i], wx, wy, wz);
      }
    }
    return false;
  }

  function applyMorphTargets(frame, dt) {
    if (!morphMeshes.length || !frame) return;
    const targets = {
      ...(frame.visemes || {}),
      ...(frame.expressions || {}),
      eyeBlinkLeft: frame.blink || 0,
      eyeBlinkRight: frame.blink || 0,
    };

    const rate = Math.min(1, dt * 16.0);
    Object.keys(targets).forEach((name) => {
      const want = Math.max(0, Math.min(1, Number(targets[name]) || 0));
      const prev = smoothedMorphs[name] ?? 0;
      // 눈깜빡임은 즉각 반응, 비세임/표정은 부드럽게 보간
      const next = name.startsWith("eyeBlink") ? want : prev + (want - prev) * rate;
      smoothedMorphs[name] = next < 0.004 ? 0 : next;

      for (let i = 0; i < morphMeshes.length; i += 1) {
        const mesh = morphMeshes[i];
        const idx = mesh.morphTargetDictionary[name];
        if (idx !== undefined && mesh.morphTargetInfluences) {
          mesh.morphTargetInfluences[idx] = smoothedMorphs[name];
        }
      }
    });
  }

  function applyDirectionOutfit(dirId) {
    currentDirection = dirId;
    const theme = (cfg.outfits && cfg.outfits[dirId]) || (cfg.outfits && cfg.outfits.vi_to_ko);
    if (!theme) return;

    // 방 배경/조명 톤을 방향에 맞춰 따뜻하게 살짝 조정
    if (wallMatRef && theme.wallColor) {
      wallMatRef.color.setHex(theme.wallColor);
    }
    if (scene && theme.wallColor) {
      scene.background = new THREE.Color(theme.wallColor);
    }
    if (hemiLightRef && theme.ambientAccent) {
      hemiLightRef.color.setHex(theme.ambientAccent);
    }

    // 레거시 Quaternius 모델일 때만 재질 컬러 오버라이드 (RPM은 원본 PBR 텍스처 보존!)
    if (!isRpmRig) {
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
  }

  function buildWarmCozyRoomBackdrop(sc) {
    // 아늑한 햇살 방/교실 배경 (FaceTime 영상통화 분위기)
    wallMatRef = new THREE.MeshStandardMaterial({
      color: 0xe9dfd0,
      roughness: 0.94,
      metalness: 0.01,
    });
    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(8.5, 6.0), wallMatRef);
    backWall.position.set(0, 1.5, -1.35);
    sc.add(backWall);

    // 부드러운 햇살 창문 빛 패널 (좌상단 따뜻한 햇빛 느낌)
    const sunWindow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.45, 1.85),
      new THREE.MeshBasicMaterial({ color: 0xfff8eb, transparent: true, opacity: 0.42 })
    );
    sunWindow.position.set(-0.95, 1.88, -1.33);
    sc.add(sunWindow);

    // 우드 선반 & 책장 (세로 bust 프레임 양옆에서 아늑하게 보이도록 배치)
    const woodMat = new THREE.MeshStandardMaterial({ color: 0xb9926c, roughness: 0.84 });
    const shelf1 = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.048, 0.20), woodMat);
    shelf1.position.set(-0.62, 1.62, -1.18);
    sc.add(shelf1);
    const shelf2 = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.048, 0.20), woodMat);
    shelf2.position.set(-0.64, 1.34, -1.18);
    sc.add(shelf2);

    // 책장 소품 (세이지·테라코타·크림 파스텔 책)
    const bookColors = [0x4c7866, 0xc98a63, 0x5c6d82, 0xd9b98b];
    bookColors.forEach((col, i) => {
      const book = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 0.17 + (i % 2) * 0.04, 0.12),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.82 })
      );
      book.position.set(-0.76 + i * 0.075, 1.73, -1.16);
      sc.add(book);
    });

    // 우측 벽면 미니 액자(교실/서재 분위기)
    const frameOuter = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.46, 0.03), woodMat);
    frameOuter.position.set(0.56, 1.72, -1.28);
    sc.add(frameOuter);
    const frameInner = new THREE.Mesh(
      new THREE.PlaneGeometry(0.32, 0.40),
      new THREE.MeshStandardMaterial({ color: 0xf6f1e6, roughness: 0.9 })
    );
    frameInner.position.set(0.56, 1.72, -1.26);
    sc.add(frameInner);
    const artDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.085, 20),
      new THREE.MeshBasicMaterial({ color: 0x6f9a85 })
    );
    artDot.position.set(0.56, 1.74, -1.255);
    sc.add(artDot);

    // 우측 따뜻한 무드등 & 녹색 화분
    const lampShade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.13, 0.16, 14),
      new THREE.MeshStandardMaterial({
        color: 0xfff0d4,
        emissive: 0xffd28a,
        emissiveIntensity: 0.35,
        roughness: 0.8,
      })
    );
    lampShade.position.set(0.54, 1.38, -1.12);
    sc.add(lampShade);

    const pot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.068, 0.12, 12),
      new THREE.MeshStandardMaterial({ color: 0xc99c7c, roughness: 0.86 })
    );
    pot.position.set(0.42, 1.24, -1.12);
    sc.add(pot);
    const plant = new THREE.Mesh(
      new THREE.SphereGeometry(0.145, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0x547e63, roughness: 0.85 })
    );
    plant.scale.set(1.0, 1.22, 0.85);
    plant.position.set(0.42, 1.39, -1.12);
    sc.add(plant);
  }

  function syncSize() {
    if (!renderer || !camera || !containerEl) return;
    const w = Math.max(120, containerEl.clientWidth || 390);
    const h = Math.max(120, containerEl.clientHeight || 844);
    const aspect = w / h;
    camera.aspect = aspect;

    // 세로 몰입형(모바일 390x844 등)에서는 얼굴이 화면 상단 22~58%에 오도록 lookAtY를 약간 낮춰
    // 하단 자막/통화 컨트롤이 선생님 얼굴·입을 절대 가리지 않게 프레이밍!
    const baseCam = cfg.camera || { fov: 28, x: 0, y: 1.48, z: 1.18, lookAtY: 1.38 };
    const isPortrait = aspect < 0.72;
    const targetZ = isPortrait ? baseCam.z : (baseCam.landscapeZ || baseCam.z);
    const targetLookY = isPortrait ? baseCam.lookAtY : (baseCam.landscapeLookAtY || baseCam.lookAtY + 0.05);
    camera.fov = isPortrait ? baseCam.fov : Math.max(24, baseCam.fov - 2);
    camera.position.set(baseCam.x, baseCam.y, targetZ);
    camera.lookAt(0, targetLookY, 0);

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

      // 기존 2D 오버레이 잔여 요소 제거 (3D 비세임 모드에선 불필요)
      const oldOverlay = containerEl.querySelector(".teacher-lipsync-overlay");
      if (oldOverlay) oldOverlay.remove();

      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        powerPreference: "high-performance",
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.maxPixelRatio || 2));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.outputColorSpace = THREE.SRGBColorSpace;

      scene = new THREE.Scene();
      scene.background = new THREE.Color(0xe9dfd0);

      camera = new THREE.PerspectiveCamera(cfg.camera.fov || 28, 0.5, 0.1, 30);

      // 따뜻한 자연광 스튜디오 3점 조명 (피부 톤·눈동자·입술 음영 선명하고 화사하게)
      hemiLightRef = new THREE.HemisphereLight(0xfff7ec, 0xb8a38f, 1.35);
      scene.add(hemiLightRef);

      const keyLight = new THREE.DirectionalLight(0xfff4e6, 1.55);
      keyLight.position.set(1.5, 2.5, 3.2);
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0xeef4ff, 0.85);
      fillLight.position.set(-2.0, 2.0, 2.8);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0xffe6c2, 0.72);
      rimLight.position.set(0.3, 2.6, -2.2);
      scene.add(rimLight);

      buildWarmCozyRoomBackdrop(scene);

      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(cfg.modelUrl);
      const model = gltf.scene;

      // 모델 바운딩 박스 기준 자동 높이 정규화 (키 1.70m 기준)
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      box.getSize(size);
      const targetHeight = cfg.targetHeight || 1.70;
      const scaleFactor = size.y > 0.001 ? targetHeight / size.y : 1;
      model.scale.setScalar(scaleFactor);

      const scaledBox = new THREE.Box3().setFromObject(model);
      const center = new THREE.Vector3();
      scaledBox.getCenter(center);
      model.position.set(-center.x, -scaledBox.min.y, -center.z);

      // 스켈레톤 본 · 머티리얼 · 3D 모프타겟(Oculus Visemes + ARKit) 메시 수집
      morphMeshes = [];
      model.traverse((obj) => {
        if (obj.isBone) {
          bones[obj.name] = obj;
          restQuats[obj.name] = obj.quaternion.clone();
        }
        if (obj.isMesh) {
          obj.frustumCulled = false;
          if (obj.morphTargetDictionary && obj.morphTargetInfluences && Object.keys(obj.morphTargetDictionary).length > 0) {
            morphMeshes.push(obj);
          }
          if (obj.material) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            mats.forEach((m) => {
              if (m && m.name && !matsByName[m.name]) {
                matsByName[m.name] = m;
              }
            });
          }
        }
      });

      isRpmRig = Boolean(bones.LeftArm || bones.Spine2 || matsByName.Wolf3D_Head || matsByName.Wolf3D_Skin);

      characterRoot = new THREE.Group();
      characterRoot.add(model);
      scene.add(characterRoot);
      characterRoot.updateMatrixWorld(true);

      // 각 본의 부모 월드 쿼터니언 캐싱
      Object.keys(bones).forEach((name) => {
        const b = bones[name];
        const pw = new THREE.Quaternion();
        if (b.parent) b.parent.getWorldQuaternion(pw);
        parentWorldQuats[name] = pw;
        parentWorldInvQuats[name] = pw.clone().invert();
      });

      applyDirectionOutfit(currentDirection);
      syncSize();

      // ★ 립싱크 엔진 연결: 3D 모프타겟(RPM)이 있으면 3D 비세임 직결, 없을 때만 2D 오버레이 폴백
      const lsCfg = cfg.lipsync || {};
      const use3dVisemes = morphMeshes.length > 0 && lsCfg.mode !== "overlay2d";

      if (lsCfg.enabled !== false) {
        if (use3dVisemes) {
          lipsyncDriver = createLipsyncDriver(lsCfg);
          lipsyncOverlay = null;
        } else {
          lipsyncOverlay = createFaceLipsyncOverlay(containerEl, lsCfg);
          const anchorPos = lsCfg.anchorWorldPos || { x: 0, y: 1.495, z: 0.105 };
          const refW = Number(lsCfg.referenceWidthM) || 0.12;
          const headParent = bones.Head || characterRoot;

          mouthAnchor = new THREE.Object3D();
          mouthAnchor.position.copy(headParent.worldToLocal(new THREE.Vector3(anchorPos.x, anchorPos.y, anchorPos.z)));
          headParent.add(mouthAnchor);

          mouthRightAnchor = new THREE.Object3D();
          mouthRightAnchor.position.copy(headParent.worldToLocal(new THREE.Vector3(anchorPos.x + refW, anchorPos.y, anchorPos.z)));
          headParent.add(mouthRightAnchor);
        }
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
    const blendSpeed = Math.min(1, dt * (cfg.gestureBlendSpeed || 6.0));
    const targetTalk = currentState === "speaking" ? 1 : 0;
    const targetListen = currentState === "listening" ? 1 : 0;
    const targetThink = currentState === "thinking" ? 1 : 0;

    weights.talk += (targetTalk - weights.talk) * blendSpeed;
    weights.listen += (targetListen - weights.listen) * blendSpeed;
    weights.think += (targetThink - weights.think) * blendSpeed;

    const wTalk = weights.talk;
    const wListen = weights.listen;
    const wThink = weights.think;

    // 1) 은은한 호흡 & 상체 움직임 (idle에서도 살아있는 느낌)
    const breath = Math.sin(elapsed * 1.65);
    const subtleSway = Math.sin(elapsed * 0.72) * 0.018;
    applyBoneAlias(["Spine", "Torso"], breath * 0.012 + wListen * 0.025, subtleSway, 0);
    applyBoneAlias(["Spine1"], breath * 0.014, subtleSway * 0.6, 0);
    applyBoneAlias(
      ["Spine2", "Chest"],
      breath * 0.018 + wTalk * Math.sin(elapsed * 2.8) * 0.016,
      wTalk * Math.sin(elapsed * 1.7) * 0.03,
      0
    );

    // 2) 머리 & 목: idle(은은한 시선) / listening(따뜻한 경청 끄덕임) / speaking(대화 강조) / thinking(고개 갸웃)
    const nodCycle = Math.sin(elapsed * 2.7);
    const nodPulse = nodCycle > 0.25 ? Math.sin((nodCycle - 0.25) * 4.0) * 0.11 : 0;

    const headPitch =
      breath * 0.015 +
      wListen * (0.03 + nodPulse) +
      wTalk * (Math.sin(elapsed * 3.9) * 0.042) -
      wThink * 0.025;
    const headYaw =
      Math.sin(elapsed * 0.58) * 0.042 +
      wTalk * Math.sin(elapsed * 1.85) * 0.068 -
      wThink * 0.055;
    const headRoll =
      Math.sin(elapsed * 0.45) * 0.02 +
      wListen * 0.045 +
      wThink * 0.115 +
      wTalk * Math.sin(elapsed * 1.45) * 0.036;
    lastHeadRoll = headRoll;

    applyBoneAlias(["Neck"], headPitch * 0.38, headYaw * 0.35, headRoll * 0.35);
    applyBoneAlias(["Head"], headPitch * 0.62, headYaw * 0.65, headRoll * 0.65);

    // 3) 팔 & 어깨 제스처
    const tWaveL = Math.sin(elapsed * 2.9);
    const tWaveR = Math.sin(elapsed * 2.9 + 1.4);

    if (isRpmRig) {
      // RPM A-pose(이미 팔이 ~45° 내려진 상태): 추가 0.28 rad만 살짝 내려 자연스러운 차렷/대화 자세!
      applyBoneWorldDelta("LeftShoulder", 0, 0, -0.04 + breath * 0.01);
      applyBoneWorldDelta("RightShoulder", 0, 0, 0.04 - breath * 0.01);

      // 왼팔 (+X 측)
      const lArmZ = -0.34 + wTalk * (0.10 + tWaveL * 0.04);
      const lArmX = 0.06 + wTalk * (-0.18 - tWaveL * 0.07) - wListen * 0.04;
      const lForeX = -0.14 + wTalk * (-0.62 - tWaveL * 0.15) - wListen * 0.14;
      const lForeY = wTalk * (-0.18 + tWaveL * 0.08);
      applyBoneWorldDelta("LeftArm", lArmX, 0, lArmZ);
      applyBoneWorldDelta("LeftForeArm", lForeX, lForeY, 0);
      applyBoneWorldDelta("LeftHand", wTalk * tWaveL * 0.12, 0, 0);

      // 오른팔 (-X 측)
      const rArmZ = 0.34 - wTalk * (0.10 + tWaveR * 0.04) - wThink * 0.06;
      const rArmX = 0.06 + wTalk * (-0.20 - tWaveR * 0.08) - wThink * 0.16 - wListen * 0.04;
      const rForeX = -0.14 + wTalk * (-0.66 - tWaveR * 0.16) - wThink * 0.58 - wListen * 0.14;
      const rForeY = wTalk * (0.18 - tWaveR * 0.08);
      applyBoneWorldDelta("RightArm", rArmX, 0, rArmZ);
      applyBoneWorldDelta("RightForeArm", rForeX, rForeY, 0);
      applyBoneWorldDelta("RightHand", wTalk * tWaveR * 0.12, 0, 0);
    } else {
      // 레거시 Quaternius T-pose 폴백
      const lUpperZ = -1.24 + wTalk * (0.20 + tWaveL * 0.08);
      const lUpperX = -0.08 + wTalk * (-0.24 - tWaveL * 0.10) - wListen * 0.06;
      const lLowerX = -0.18 + wTalk * (-1.15 - tWaveL * 0.22) - wListen * 0.22;
      const lLowerY = wTalk * (-0.28 + tWaveL * 0.14);
      applyBoneWorldDelta("UpperArmL", lUpperX, 0, lUpperZ);
      applyBoneWorldDelta("LowerArmL", lLowerX, lLowerY, 0);
      applyBoneWorldDelta("HandL", wTalk * (tWaveL * 0.18), 0, 0);

      const rUpperZ = 1.24 - wTalk * (0.22 + tWaveR * 0.08) - wThink * 0.15;
      const rUpperX = -0.08 + wTalk * (-0.26 - tWaveR * 0.12) - wThink * 0.24 - wListen * 0.06;
      const rLowerX = -0.18 + wTalk * (-1.22 - tWaveR * 0.24) - wThink * 0.95 - wListen * 0.22;
      const rLowerY = wTalk * (0.28 - tWaveR * 0.14);
      applyBoneWorldDelta("UpperArmR", rUpperX, 0, rUpperZ);
      applyBoneWorldDelta("LowerArmR", rLowerX, rLowerY, 0);
      applyBoneWorldDelta("HandR", wTalk * (tWaveR * 0.18), 0, 0);
    }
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

    // ★ 3D 비세임 업데이트 (렌더 직전 morphTargetInfluences에 반영!)
    if (lipsyncDriver) {
      const frame = lipsyncDriver.update(dt, { speaking: currentState === "speaking" });
      applyMorphTargets(frame, dt);
    }

    if (renderer && scene && camera) {
      renderer.render(scene, camera);

      // 2D 오버레이 폴백 (모프타겟 없는 모델일 때만 실행)
      if (lipsyncOverlay && mouthAnchor && mouthRightAnchor && containerEl) {
        mouthAnchor.getWorldPosition(projCenter);
        mouthRightAnchor.getWorldPosition(projRight);
        projCenter.project(camera);
        projRight.project(camera);

        const cw = containerEl.clientWidth || 390;
        const ch = containerEl.clientHeight || 844;
        const px = (projCenter.x * 0.5 + 0.5) * cw;
        const py = (-projCenter.y * 0.5 + 0.5) * ch;
        const rx = (projRight.x * 0.5 + 0.5) * cw;
        const ry = (-projRight.y * 0.5 + 0.5) * ch;
        const pixDist = Math.hypot(rx - px, ry - py);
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
    if (lipsyncDriver) lipsyncDriver.pulseBoundary();
    if (lipsyncOverlay) lipsyncOverlay.pulseBoundary();
  }

  function setExpression(name, durationMs) {
    if (lipsyncDriver) lipsyncDriver.setExpression(name, durationMs);
    if (lipsyncOverlay) lipsyncOverlay.setExpression(name, durationMs);
  }

  function attachAudioElement(audioEl) {
    if (lipsyncDriver) return lipsyncDriver.attachAudioElement(audioEl);
    if (lipsyncOverlay) return lipsyncOverlay.attachAudioElement(audioEl);
    return false;
  }

  function getDebugInfo() {
    return {
      loaded,
      active,
      modelUrl: cfg.modelUrl,
      isRpmRig,
      morphMeshCount: morphMeshes.length,
      has2dOverlay: Boolean(lipsyncOverlay),
      state: currentState,
      direction: currentDirection,
      fps: currentFps,
      boneCount: Object.keys(bones).length,
      weights: {
        talk: Number(weights.talk.toFixed(2)),
        listen: Number(weights.listen.toFixed(2)),
        think: Number(weights.think.toFixed(2)),
      },
      lipsync: lipsyncDriver
        ? lipsyncDriver.getDebugInfo()
        : lipsyncOverlay
          ? lipsyncOverlay.getDebugInfo()
          : null,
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
