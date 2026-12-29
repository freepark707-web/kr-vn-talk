# Licenses & Asset Attributions (`kr-vn-talk`)

본 프로젝트의 3D 선생님 아바타 및 렌더링 구성요소 출처·라이선스 안내입니다.
**활성 기본 3D 아바타 및 HDRI 조명 모두 100% CC0 1.0 (상업적 사용 가능 · 크레딧 의무 없음)으로 구성되어 있습니다.**

## 1. 3D 선생님 캐릭터 모델 (★활성 기본 3D 아바타 — 🟢 CC0 상업 안전)
- **파일**: [`assets/models/teacher_casual.glb`](./assets/models/teacher_casual.glb) (`config/app_config.js` → `teacher3d.modelUrl`로 교체 가능)
- **원본 팩**: Quaternius — *Ultimate Modular Women Pack* (`Casual.glb`)
- **제작자**: Tomas Laulhe (Quaternius, `https://quaternius.com`)
- **카탈로그 등록**: `knowledge_crawler` CC0 시드 카탈로그 (`seed:quaternius_modular_women`)
- **원본 출처**: `https://quaternius.com/packs/ultimatemodularwomen.html`
- **GLB 변환 미러**: `https://github.com/trebeljahr/quaternius-showcase` (`public/glb/modular_women/Casual.glb`)
- **라이선스**: **🟢 CC0 1.0 Universal (Public Domain)** — `https://creativecommons.org/publicdomain/zero/1.0/`
- **상업적 사용 조건**: 상업적·비상업적 모든 용도 제한 없이 자유 사용 가능 (크레딧 표기 의무 없음)
- **사본**: [`assets/models/LICENSE_Quaternius_CC0.txt`](./assets/models/LICENSE_Quaternius_CC0.txt)

## 2. HDRI 환경조명 & 배경 보케 자산 (🟢 CC0 / 자체 오리지널)
- **HDRI 파일**: [`assets/env/studio_warm_1k.hdr`](./assets/env/studio_warm_1k.hdr) (로컬 번들 · 조명/눈 하이라이트 전용)
  - **원본**: Poly Haven — *Brown Photostudio 02* (`1k.hdr`, 제작: Sergej Majboroda)
  - **출처**: `https://polyhaven.com/a/brown_photostudio_02`
  - **라이선스**: **🟢 CC0 1.0 Universal (Public Domain)** — 상업적·비상업적 제한 없이 무료 사용 가능
- **보케 배경 이미지**: [`assets/bg_room_cozy.jpg`](./assets/bg_room_cozy.jpg) (본 프로젝트 전용 생성 오리지널 배경 이미지, 저작권 이슈 없음)

## 3. 3D 렌더링 라이브러리
- **라이브러리**: Three.js (`v0.170.0`, ES Module CDN `unpkg.com/three@0.170.0`, 3D 모드 선택 시에만 지연 로드)
- **라이선스**: **MIT License** (`https://github.com/mrdoob/three.js`)

## 4. 미사용 참고 파일 안내 (🔴 비상업 NC — 기본 로드 비활성)
- [`assets/models/teacher_rpm.glb`](./assets/models/teacher_rpm.glb): 과거 프로토타입용 Ready Player Me 모델(**CC BY-NC 4.0**, 비상업 전용). 상업적 안전을 위해 **기본 로드에서 완전히 제외**하고 위 1번 **🟢 CC0 모델(`teacher_casual.glb`)**로 교체했습니다.
