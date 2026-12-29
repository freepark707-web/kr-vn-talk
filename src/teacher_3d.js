// ============================================================================
// 🧑‍🏫 src/teacher_3d.js — 영화급 인물사진 3D 선생님 렌더러 + Ready Player Me 3D 비세임
// ★ 아이폰 Safari 60fps 최우선 설계:
//    1) ACESFilmicToneMapping + sRGB + 노출 튜닝 (피부 생기, 떡짐 방지)
//    2) 로컬 CC0 HDRI(Poly Haven Brown Photostudio 02) PMREM 환경조명 (조명/눈 하이라이트 전용)
//    3) 좌측 창문 방향 매칭 키라이트 + 뒷상단 헤어 림라이트 (인물사진 테두리 광)
//    4) 투명 alpha:true 캔버스 + CSS blur 보케 방 배경 (GPU DOF 없이 아이폰 인물모드 효과)
//    5) 소프트 컨택트 섀도우 그라운딩 + 재질 과반사 억제(피부/의상) + 눈 하이라이트 보존
//    6) '살아있는' 아이들(가슴·어깨 호흡 + 유기적 고개 드리프트 + 미세 체중이동 + 눈깜빡임)
// ★ 일러스트 모드일 때는 rAF 루프를 완전히 정지해 CPU/GPU 사용량 0% 유지.
// ============================================================================

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { APP_CONFIG } from "../config/app_config.js?v=22.0.0";
import { createLipsyncDriver, createFaceLipsyncOverlay } from "./lipsync_overlay.js?v=22.0.0";

export function createTeacher3DController(containerEl) {
  const cfg = APP_CONFIG.teacher3d;
  const rCfg = cfg.render || {};

  let renderer = null;
  let scene = null;
  let camera = null;
  let canvas = null;
  let backdropEl = null;
  let vignetteEl = null;
  let shadowEl = null;
  let resizeObserver = null;

  let loaded = false;
  let hdriLoaded = false;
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

  // 스켈레톤 본 맵 & 초기 휴식/부모 월드 쿼터니언 저장
  const bones = {};
  const restQuats = {};
  const parentWorldQuats = {};
  const parentWorldInvQuats = {};
  const matsByName = {};
  let morphMeshes = [];
  let isRpmRig = false;
  let characterRoot = null;
  let hemiLightRef = null;
  let envTextureRef = null;

  // 립싱크 드라이버 (3D 비세임 기본 · 모프타겟 없는 모델일 때만 2D 오버레이 폴백)
  let lipsyncDriver = null;
  let lipsyncOverlay = null;
  let mouthAnchor = null;
  let mouthRightAnchor = null;
  let lastHeadRoll = 0;
  const projCenter = new THREE.Vector3();
  const projRight = new THREE.Vector3();
  const smoothedMorphs = {};

  // 보간용 현재 제스처 가중치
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

  // ★ 배경 보케 레이어 (CSS blur + 소프트 비네팅 + 그라운딩 섀도우 — GPU DOF 비용 0)
  function mountBokehBackdrop() {
    backdropEl = containerEl.querySelector(".teacher-3d-backdrop");
    if (!backdropEl) {
      backdropEl = document.createElement("div");
      backdropEl.className = "teacher-3d-backdrop";
      backdropEl.setAttribute("aria-hidden", "true");
      containerEl.prepend(backdropEl);
    }
    const blurPx = Number(rCfg.bgBlurPx ?? 5.5);
    const bright = Number(rCfg.bgBrightness ?? 0.96);
    const sat = Number(rCfg.bgSaturate ?? 1.06);
    if (rCfg.bgImageUrl) {
      backdropEl.style.backgroundImage = `url("${rCfg.bgImageUrl}"), ${rCfg.bgGradientFallback || "linear-gradient(180deg,#efe5d6,#c8b59e)"}`;
    } else {
      backdropEl.style.backgroundImage = rCfg.bgGradientFallback || "radial-gradient(circle at 30% 25%, #f5ebd9 0%, #dccbb6 58%, #8f7e6d 100%)";
    }
    backdropEl.style.filter = `blur(${blurPx}px) brightness(${bright}) saturate(${sat})`;

    vignetteEl = containerEl.querySelector(".teacher-3d-vignette");
    if (!vignetteEl) {
      vignetteEl = document.createElement("div");
      vignetteEl.className = "teacher-3d-vignette";
      vignetteEl.setAttribute("aria-hidden", "true");
      backdropEl.after(vignetteEl);
    }
    const vigOp = Number(rCfg.bgVignetteOpacity ?? 0.34);
    vignetteEl.style.opacity = String(Math.max(0, Math.min(1, vigOp)));

    // 인물 하단 소프트 컨택트 그라운딩 섀도우 (아바타가 배경 위에 떠 보이지 않고 공간에 안착된 느낌)
    shadowEl = containerEl.querySelector(".teacher-3d-contact-shadow");
    if (!shadowEl) {
      shadowEl = document.createElement("div");
      shadowEl.className = "teacher-3d-contact-shadow";
      shadowEl.setAttribute("aria-hidden", "true");
      vignetteEl.after(shadowEl);
    }
    const shOp = Number(rCfg.contactShadowOpacity ?? 0.36);
    shadowEl.style.opacity = String(Math.max(0, Math.min(1, shOp)));
  }

  // ★ 3D 공간 바닥 소프트 컨택트 섀도우 플레인 (경량 프로시저럴 2D 라디얼 텍스처)
  function buildSoftContactShadowPlane(sc) {
    const shOp = Number(rCfg.contactShadowOpacity ?? 0.36);
    if (shOp <= 0) return;
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
    grad.addColorStop(0, "rgba(28, 20, 14, 0.55)");
    grad.addColorStop(0.55, "rgba(28, 20, 14, 0.18)");
    grad.addColorStop(1, "rgba(28, 20, 14, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);

    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      opacity: Math.min(0.65, shOp * 1.15),
    });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.95), mat);
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(0, 0.004, 0);
    sc.add(plane);
  }

  // ★ PBR 재질 디테일 튜닝: 피부·옷 플라스틱 과반사 억제 + 머리카락 림광 + 눈동자 하이라이트 살리기
  function tuneCinematicMaterials(model) {
    const mCfg = rCfg.materials || {};
    model.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const meshName = (obj.name || "").toLowerCase();

      mats.forEach((m) => {
        if (!m) return;
        const mName = (m.name || "").toLowerCase();

        if (mName.includes("eye") || meshName.includes("eye")) {
          // 눈동자: 촉촉하고 살아있는 HDRI 캐치라이트 유지!
          if ("roughness" in m) m.roughness = Number(mCfg.eyeRoughness ?? 0.08);
          if ("metalness" in m) m.metalness = 0.0;
          if ("envMapIntensity" in m) m.envMapIntensity = Number(mCfg.eyeEnvIntensity ?? 1.60);
        } else if (mName.includes("skin") || mName.includes("head") || mName.includes("body")) {
          // 피부: 플라스틱 광택 억제, 실키하고 따뜻한 매트 피부 톤
          if ("roughness" in m) m.roughness = Math.max(m.roughness ?? 0.5, Number(mCfg.skinRoughness ?? 0.62));
          if ("metalness" in m) m.metalness = 0.0;
          if ("envMapIntensity" in m) m.envMapIntensity = Number(mCfg.skinEnvIntensity ?? 0.72);
        } else if (mName.includes("hair")) {
          // 머리카락: 뒤쪽 림라이트를 자연스럽게 받는 부드러운 윤기
          if ("roughness" in m) m.roughness = Number(mCfg.hairRoughness ?? 0.54);
          if ("metalness" in m) m.metalness = Number(mCfg.hairMetalness ?? 0.05);
          if ("envMapIntensity" in m) m.envMapIntensity = Number(mCfg.hairEnvIntensity ?? 1.12);
        } else if (mName.includes("glasses")) {
          // 안경: 자연스러운 프레임/렌즈 반사
          if ("roughness" in m) m.roughness = Number(mCfg.glassesRoughness ?? 0.24);
          if ("envMapIntensity" in m) m.envMapIntensity = Number(mCfg.glassesEnvIntensity ?? 1.15);
        } else if (mName.includes("teeth")) {
          if ("roughness" in m) m.roughness = 0.28;
          if ("envMapIntensity" in m) m.envMapIntensity = 0.85;
        } else if (mName.includes("outfit")) {
          // 의상: 직물 매트 질감 (과반사 제거)
          if ("roughness" in m) m.roughness = Number(mCfg.outfitRoughness ?? 0.86);
          if ("metalness" in m) m.metalness = 0.0;
          if ("envMapIntensity" in m) m.envMapIntensity = Number(mCfg.outfitEnvIntensity ?? 0.45);
        }
        m.needsUpdate = true;
      });
    });
  }

  // ★ 로컬 CC0 HDRI 환경조명 로드 (PMREM 변환 후 원본 텍스처 즉시 해제 → iPhone VRAM 절약!)
  async function loadHdriEnvironment(rend, sc) {
    const hdriUrl = rCfg.hdriUrl;
    if (!hdriUrl) return false;
    try {
      const rgbeLoader = new RGBELoader();
      const hdrTex = await rgbeLoader.loadAsync(hdriUrl);
      const pmrem = new THREE.PMREMGenerator(rend);
      pmrem.compileEquirectangularShader();
      const envRT = pmrem.fromEquirectangular(hdrTex);
      envTextureRef = envRT.texture;
      // HDRI는 오직 조명/눈 반사(environment)에만 사용! 배경(background)은 투명 유지!
      sc.environment = envTextureRef;
      if ("environmentIntensity" in sc) {
        sc.environmentIntensity = Number(rCfg.envIntensity ?? 0.78);
      }
      hdrTex.dispose();
      pmrem.dispose();
      hdriLoaded = true;
      return true;
    } catch (_err) {
      hdriLoaded = false;
      return false;
    }
  }

  function applyDirectionOutfit(dirId) {
    currentDirection = dirId;
    const theme = (cfg.outfits && cfg.outfits[dirId]) || (cfg.outfits && cfg.outfits.vi_to_ko);
    if (!theme) return;

    if (hemiLightRef && theme.ambientAccent) {
      hemiLightRef.color.setHex(theme.ambientAccent);
    }

    // 레거시 Quaternius 모델일 때만 재질 컬러 오버라이드 (RPM은 원본 PBR 텍스처 보존)
    if (!isRpmRig) {
      if (matsByName.White) {
        matsByName.White.color.setHex(theme.topColor);
        matsByName.White.roughness = 0.82;
      }
      if (matsByName.Orange) {
        matsByName.Orange.color.setHex(theme.bottomColor);
        matsByName.Orange.roughness = 0.88;
      }
      if (matsByName.Hair_Blond) {
        matsByName.Hair_Blond.color.setHex(theme.hairMain);
        matsByName.Hair_Blond.roughness = 0.65;
      }
      if (matsByName.Hair_Brown) {
        matsByName.Hair_Brown.color.setHex(theme.hairAccent);
        matsByName.Hair_Brown.roughness = 0.65;
      }
      if (matsByName.Skin) {
        matsByName.Skin.color.setHex(theme.skinTone);
        matsByName.Skin.roughness = 0.64;
      }
    }
  }

  function syncSize() {
    if (!renderer || !camera || !containerEl) return;
    const w = Math.max(64, containerEl.clientWidth || 390);
    const h = Math.max(64, containerEl.clientHeight || 844);
    const aspect = w / h;
    camera.aspect = aspect;

    const baseCam = cfg.camera || { fov: 30, x: 0, y: 1.44, z: 1.56, lookAtY: 1.32 };
    const isPip = w < 190;
    const isPortrait = aspect < 0.72;

    if (isPip) {
      // ★ 우상단 작은 PiP 창: 자막이 없으므로 선생님 얼굴·눈·3D 입모양을 정중앙에 또렷하게 클로즈업!
      camera.fov = baseCam.pipFov || 28;
      camera.position.set(baseCam.x || 0, baseCam.pipY || 1.53, baseCam.pipZ || 0.94);
      camera.lookAt(0, baseCam.pipLookAtY || 1.49, 0);
    } else {
      const targetZ = isPortrait ? baseCam.z : (baseCam.landscapeZ || baseCam.z);
      const targetLookY = isPortrait ? baseCam.lookAtY : (baseCam.landscapeLookAtY || baseCam.lookAtY + 0.03);
      camera.fov = isPortrait ? baseCam.fov : Math.max(25, baseCam.fov - 2);
      camera.position.set(baseCam.x, baseCam.y, targetZ);
      camera.lookAt(0, targetLookY, 0);
    }

    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  }

  async function ensureLoaded() {
    if (loaded) return true;
    if (loadingPromise) return loadingPromise;

    loadingPromise = (async () => {
      // 1) CSS 보케 배경 + 비네팅 + 컨택트 섀도우 마운트 (가장 가볍고 아이폰 60fps 보장)
      mountBokehBackdrop();

      canvas = containerEl.querySelector("#teacher-3d-canvas");
      if (!canvas) {
        canvas = document.createElement("canvas");
        canvas.id = "teacher-3d-canvas";
        canvas.className = "teacher-3d-canvas";
        containerEl.appendChild(canvas);
      }

      // 기존 2D 오버레이 잔여 요소 제거
      const oldOverlay = containerEl.querySelector(".teacher-lipsync-overlay");
      if (oldOverlay) oldOverlay.remove();

      // 2) 투명 alpha:true WebGL 렌더러 + ACESFilmic 톤매핑 + sRGB + DPR 상한 가드
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        premultipliedAlpha: true,
        powerPreference: "high-performance",
      });
      const maxDpr = Number(rCfg.maxPixelRatio ?? cfg.maxPixelRatio ?? 2);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
      renderer.setClearColor(0x000000, 0);
      renderer.toneMapping =
        rCfg.toneMapping === "NoToneMapping"
          ? THREE.NoToneMapping
          : THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = Number(rCfg.exposure ?? 1.08);
      renderer.outputColorSpace = THREE.SRGBColorSpace;

      scene = new THREE.Scene();
      scene.background = null; // 투명 배경 유지 (뒤 CSS 보케 방 사진이 자연스럽게 비침!)

      camera = new THREE.PerspectiveCamera((cfg.camera && cfg.camera.fov) || 30, 0.5, 0.1, 30);

      // 3) 영화급 3점 인물조명 + 헤어 림라이트 (배경 좌측 창문 햇살과 빛 방향 일치!)
      hemiLightRef = new THREE.HemisphereLight(
        rCfg.hemiSkyColor ?? 0xfff6e8,
        rCfg.hemiGroundColor ?? 0x9e8874,
        Number(rCfg.hemiIntensity ?? 0.55)
      );
      scene.add(hemiLightRef);

      // 주광(Key): 좌측 햇살 창문 방향에서 얼굴을 따뜻하게 감싸는 인물광
      const keyLight = new THREE.DirectionalLight(
        rCfg.keyLightColor ?? 0xfff3e0,
        Number(rCfg.keyLightIntensity ?? 1.32)
      );
      keyLight.position.set(-1.65, 2.25, 2.55);
      scene.add(keyLight);

      // 보조광(Fill): 우측에서 부드럽게 그림자를 풀어주는 은은한 쿨-뉴트럴 필
      const fillLight = new THREE.DirectionalLight(
        rCfg.fillLightColor ?? 0xe6f0ff,
        Number(rCfg.fillLightIntensity ?? 0.58)
      );
      fillLight.position.set(2.1, 1.65, 2.25);
      scene.add(fillLight);

      // 헤어 림라이트(Rim/Back): 뒤쪽 위에서 머리카락·어깨 테두리를 살리는 인물사진 엣지광!
      const rimIntensity = Number(rCfg.rimLightIntensity ?? 1.55);
      const rimLightL = new THREE.DirectionalLight(rCfg.rimLightColor ?? 0xffdfb0, rimIntensity);
      rimLightL.position.set(-0.8, 2.45, -1.75);
      scene.add(rimLightL);

      const rimLightR = new THREE.DirectionalLight(0xfff1dc, rimIntensity * 0.42);
      rimLightR.position.set(1.05, 2.15, -1.55);
      scene.add(rimLightR);

      buildSoftContactShadowPlane(scene);

      // 4) GLB 모델 & 로컬 CC0 HDRI 환경조명 병렬 로드 (첫 프레임부터 완성된 조명!)
      const loader = new GLTFLoader();
      const [gltf] = await Promise.all([
        loader.loadAsync(cfg.modelUrl),
        loadHdriEnvironment(renderer, scene),
      ]);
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

      // 스켈레톤 본 · 머티리얼 · 3D 모프타겟 수집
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
      tuneCinematicMaterials(model);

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

      // 5) 립싱크 엔진 연결 (3D 비세임 직결, 모프타겟 없을 때만 2D 오버레이 폴백)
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

    const idleCfg = rCfg.aliveIdle || {};
    const breathAmp = Number(idleCfg.breathAmp ?? 1.0);
    const driftAmp = Number(idleCfg.headDriftAmp ?? 1.0);
    const shiftAmp = Number(idleCfg.weightShiftAmp ?? 1.0);

    // 1) '살아있는' 미세 체중이동 (정지 동상 방지 — 7~10초 주기로 아주 은은하게!)
    const weightWave = Math.sin(elapsed * 0.37) * 0.65 + Math.sin(elapsed * 0.21 + 1.4) * 0.35;
    if (characterRoot) {
      characterRoot.position.x = weightWave * 0.0085 * shiftAmp;
      characterRoot.rotation.y = Math.sin(elapsed * 0.29) * 0.024 * shiftAmp;
    }
    applyBoneAlias(["Hips"], 0, weightWave * 0.015 * shiftAmp, -weightWave * 0.012 * shiftAmp);

    // 2) 은은한 가슴·어깨 숨쉬기 (호흡 주기 ~3.8초, 들숨 살짝 길게)
    const breath = (Math.sin(elapsed * 1.62) + 0.18 * Math.sin(elapsed * 3.24 - 0.5)) * breathAmp;
    const subtleSway = (Math.sin(elapsed * 0.68) * 0.016 + weightWave * 0.012) * shiftAmp;
    applyBoneAlias(["Spine", "Torso"], breath * 0.014 + wListen * 0.025, subtleSway, weightWave * 0.014 * shiftAmp);
    applyBoneAlias(["Spine1"], breath * 0.018, subtleSway * 0.5, 0);
    applyBoneAlias(
      ["Spine2", "Chest"],
      breath * 0.022 + wTalk * Math.sin(elapsed * 2.8) * 0.016,
      wTalk * Math.sin(elapsed * 1.7) * 0.03,
      -weightWave * 0.008 * shiftAmp
    );

    // 3) 머리 & 목: 비주기적 유기적 미세 드리프트 + 상태별 제스처(경청 끄덕/대화 강조/생각 갸웃)
    const nodCycle = Math.sin(elapsed * 2.7);
    const nodPulse = nodCycle > 0.25 ? Math.sin((nodCycle - 0.25) * 4.0) * 0.11 : 0;

    const driftPitch = (Math.sin(elapsed * 0.47) * 0.016 + Math.sin(elapsed * 0.93 + 0.7) * 0.008) * driftAmp;
    const driftYaw = (Math.sin(elapsed * 0.43 + 0.4) * 0.036 + Math.sin(elapsed * 0.71) * 0.018) * driftAmp;
    const driftRoll = (Math.sin(elapsed * 0.31 + 1.1) * 0.022 + Math.sin(elapsed * 0.61) * 0.009) * driftAmp;

    const headPitch =
      breath * 0.014 +
      driftPitch +
      wListen * (0.03 + nodPulse) +
      wTalk * (Math.sin(elapsed * 3.9) * 0.042) -
      wThink * 0.025;
    const headYaw =
      driftYaw +
      wTalk * Math.sin(elapsed * 1.85) * 0.068 -
      wThink * 0.055;
    const headRoll =
      driftRoll +
      wListen * 0.045 +
      wThink * 0.115 +
      wTalk * Math.sin(elapsed * 1.45) * 0.036;
    lastHeadRoll = headRoll;

    applyBoneAlias(["Neck"], headPitch * 0.38, headYaw * 0.35, headRoll * 0.35);
    applyBoneAlias(["Head"], headPitch * 0.62, headYaw * 0.65, headRoll * 0.65);

    // 4) 어깨 호흡 상하 + 팔 & 손 제스처
    const tWaveL = Math.sin(elapsed * 2.9);
    const tWaveR = Math.sin(elapsed * 2.9 + 1.4);

    if (isRpmRig) {
      // 들숨에 어깨가 아주 미세하게 들리고 날숨에 부드럽게 내려옴
      const shBreath = breath * 0.022;
      applyBoneWorldDelta("LeftShoulder", 0, 0, -0.04 + shBreath);
      applyBoneWorldDelta("RightShoulder", 0, 0, 0.04 - shBreath);

      const lArmZ = -0.34 - shBreath * 0.6 + wTalk * (0.10 + tWaveL * 0.04);
      const lArmX = 0.06 + wTalk * (-0.18 - tWaveL * 0.07) - wListen * 0.04;
      const lForeX = -0.14 + wTalk * (-0.62 - tWaveL * 0.15) - wListen * 0.14;
      const lForeY = wTalk * (-0.18 + tWaveL * 0.08);
      applyBoneWorldDelta("LeftArm", lArmX, 0, lArmZ);
      applyBoneWorldDelta("LeftForeArm", lForeX, lForeY, 0);
      applyBoneWorldDelta("LeftHand", wTalk * tWaveL * 0.12, 0, 0);

      const rArmZ = 0.34 + shBreath * 0.6 - wTalk * (0.10 + tWaveR * 0.04) - wThink * 0.06;
      const rArmX = 0.06 + wTalk * (-0.20 - tWaveR * 0.08) - wThink * 0.16 - wListen * 0.04;
      const rForeX = -0.14 + wTalk * (-0.66 - tWaveR * 0.16) - wThink * 0.58 - wListen * 0.14;
      const rForeY = wTalk * (0.18 - tWaveR * 0.08);
      applyBoneWorldDelta("RightArm", rArmX, 0, rArmZ);
      applyBoneWorldDelta("RightForeArm", rForeX, rForeY, 0);
      applyBoneWorldDelta("RightHand", wTalk * tWaveR * 0.12, 0, 0);
    } else {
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

    if (lipsyncDriver) {
      const frame = lipsyncDriver.update(dt, { speaking: currentState === "speaking" });
      applyMorphTargets(frame, dt);
    }

    if (renderer && scene && camera) {
      renderer.render(scene, camera);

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
      hdriLoaded,
      hdriUrl: rCfg.hdriUrl || null,
      toneMapping: rCfg.toneMapping || "ACESFilmic",
      exposure: renderer ? Number(renderer.toneMappingExposure.toFixed(2)) : rCfg.exposure,
      pixelRatio: renderer ? Number(renderer.getPixelRatio().toFixed(2)) : 1,
      alphaCanvas: true,
      isPipSize: Boolean(containerEl && containerEl.clientWidth > 0 && containerEl.clientWidth < 190),
      canvasSize: containerEl ? { w: containerEl.clientWidth, h: containerEl.clientHeight } : null,
      bgBlurPx: rCfg.bgBlurPx ?? 5.5,
      dofEnabled: Boolean(rCfg.dofEnabled),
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
