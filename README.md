# SpeedProbe

iPhone LiDAR 야구 구속 측정기 프로젝트. 현재 단계는 **P0: 기기 프로브**.

- 렌즈별 비디오 포맷(해상도/fps/FOV/노출 범위), 뎁스 동시 지원 여부, ARKit 포맷을 읽는다.
- `LiDAR 실측`: sceneDepth 해상도, 갱신율, 유효 거리 분포.
- `최고 fps 포맷 실측`: 실제 캡처로 프레임 간격, 드롭을 측정.
- 우상단 공유 버튼으로 전체 보고서를 텍스트로 내보낸다.

## 빌드
GitHub Actions(`Build unsigned IPA`)가 XcodeGen으로 프로젝트를 만들고 서명 없는 IPA를 아티팩트로 올린다.
IPA는 AltStore / Sideloadly 등으로 재서명해서 설치한다.

로컬(macOS): `brew install xcodegen && xcodegen generate`
