# Licenses & Asset Attributions (`kr-vn-talk`)

본 프로젝트의 3D 선생님 아바타 및 렌더링 구성요소 출처·라이선스 안내입니다.

## 1. 3D 선생님 캐릭터 모델 (기본 3D 아바타 — Ready Player Me)
- **파일**: [`assets/models/teacher_rpm.glb`](./assets/models/teacher_rpm.glb) (로컬 번들 · 오프라인/고속 로드, Oculus Visemes 15종 + ARKit 블렌드쉐입 52종 포함)
- **원본 생성기**: Ready Player Me (`brunette.glb`, A-pose)
- **번들 출처**: `https://github.com/met4citizen/TalkingHead` (`avatars/brunette.glb`)
- **라이선스**: **CC BY-NC 4.0 (Creative Commons Attribution-NonCommercial 4.0 International)** — `https://creativecommons.org/licenses/by-nc/4.0/`
- **상업적 사용 조건 요약**: 개인 학습·비상업적 프로젝트에는 무료로 사용 가능하며, **상업적 배포/수익화 시에는 Ready Player Me 별도 상업 라이선스 계약 또는 상업 허용 아바타(CC0/자체 제작)로 교체가 필요합니다** (`config/app_config.js`의 `teacher3d.modelUrl`에서 경로만 교체 가능).

## 2. 예비 3D 휴머노이드 모델 (CC0)
- **파일**: [`assets/models/teacher_casual.glb`](./assets/models/teacher_casual.glb)
- **원본 팩**: Quaternius — *Ultimate Modular Women Pack* (`Casual.glb`)
- **제작자**: Francisco Quaternius (`https://quaternius.com`)
- **원본 출처**: `https://quaternius.com/packs/ultimatemodularwomen.html`
- **GLB 변환 미러**: `https://github.com/trebeljahr/quaternius-showcase` (`public/glb/modular_women/Casual.glb`)
- **라이선스**: **CC0 1.0 Universal (Public Domain)** — `https://creativecommons.org/publicdomain/zero/1.0/`
- **사본**: [`assets/models/LICENSE_Quaternius_CC0.txt`](./assets/models/LICENSE_Quaternius_CC0.txt)

## 3. HDRI 환경조명 & 배경 보케 자산
- **HDRI 파일**: [`assets/env/studio_warm_1k.hdr`](./assets/env/studio_warm_1k.hdr) (로컬 번들 · 조명/눈 하이라이트 전용)
  - **원본**: Poly Haven — *Brown Photostudio 02* (`1k.hdr`, 제작: Sergej Majboroda)
  - **출처**: `https://polyhaven.com/a/brown_photostudio_02`
  - **라이선스**: **CC0 1.0 Universal (Public Domain)** — 상업적·비상업적 제한 없이 무료 사용 가능
- **보케 배경 이미지**: [`assets/bg_room_cozy.jpg`](./assets/bg_room_cozy.jpg) (본 프로젝트 전용 생성 오리지널 배경 이미지, 저작권 이슈 없음)

## 4. 3D 렌더링 라이브러리
- **라이브러리**: Three.js (`v0.170.0`, ES Module CDN `unpkg.com/three@0.170.0`, 3D 모드 선택 시에만 지연 로드)
- **라이선스**: **MIT License** (`https://github.com/mrdoob/three.js`)
