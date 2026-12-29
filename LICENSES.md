# Licenses & Asset Attributions (`kr-vn-talk`)

본 프로젝트의 3D 선생님 아바타 및 렌더링 구성요소 출처·라이선스 안내입니다.

## 1. 3D 선생님 캐릭터 모델 (★현재 활성 아바타 — 🔴 테스트/비상업 전용 NC)
> **⚠️ 라이선스 경고 (테스트/비상업 전용)**: 현재 설정된 `teacher_rpm.glb`는 **CC BY-NC 4.0 (비상업 전용)** 모델입니다. 개인 학습·내부 테스트 용도로만 사용하며, **상업 배포·수익화 시 반드시 `config/app_config.js`의 `teacher3d.modelUrl`을 상업 허용 아바타(CC0/자체 제작)로 교체**해야 합니다.

- **파일**: [`assets/models/teacher_rpm.glb`](./assets/models/teacher_rpm.glb) (`config/app_config.js` → `teacher3d.modelUrl`로 경로만 교체 가능)
- **원본 생성기**: Ready Player Me (`brunette.glb`, A-pose · Oculus Visemes 15종 + ARKit 블렌드쉐입 52종 포함)
- **번들 출처**: `https://github.com/met4citizen/TalkingHead` (`avatars/brunette.glb`)
- **라이선스**: **🔴 CC BY-NC 4.0 (Creative Commons Attribution-NonCommercial 4.0 International)** — `https://creativecommons.org/licenses/by-nc/4.0/`
- **사용 범위**: **테스트 / 비상업 개인 학습 전용** (상업적 사용 금지)

## 2. 예비 CC0 휴머노이드 모델 (🟢 상업 안전 백업)
- **파일**: [`assets/models/teacher_casual.glb`](./assets/models/teacher_casual.glb)
- **원본 팩**: Quaternius — *Ultimate Modular Women Pack* (`Casual.glb`)
- **제작자**: Tomas Laulhe (Quaternius, `https://quaternius.com`)
- **원본 출처**: `https://quaternius.com/packs/ultimatemodularwomen.html`
- **라이선스**: **🟢 CC0 1.0 Universal (Public Domain)** — `https://creativecommons.org/publicdomain/zero/1.0/`
- **사본**: [`assets/models/LICENSE_Quaternius_CC0.txt`](./assets/models/LICENSE_Quaternius_CC0.txt)

## 3. HDRI 환경조명 & 배경 보케 자산 (🟢 CC0 / 자체 오리지널)
- **HDRI 파일**: [`assets/env/studio_warm_1k.hdr`](./assets/env/studio_warm_1k.hdr) (로컬 번들 · 조명/눈 하이라이트 전용)
  - **원본**: Poly Haven — *Brown Photostudio 02* (`1k.hdr`, 제작: Sergej Majboroda)
  - **출처**: `https://polyhaven.com/a/brown_photostudio_02`
  - **라이선스**: **🟢 CC0 1.0 Universal (Public Domain)** — 상업적·비상업적 제한 없이 무료 사용 가능
- **보케 배경 이미지**: [`assets/bg_room_cozy.jpg`](./assets/bg_room_cozy.jpg) (본 프로젝트 전용 생성 오리지널 배경 이미지, 저작권 이슈 없음)

## 4. 3D 렌더링 라이브러리
- **라이브러리**: Three.js (`v0.170.0`, ES Module CDN `unpkg.com/three@0.170.0`, 3D 모드 선택 시에만 지연 로드)
- **라이선스**: **MIT License** (`https://github.com/mrdoob/three.js`)
