# PUBG 킬내기 (Static Web Edition)

백엔드 서버 없이 브라우저에서 직접 PUBG Developer API를 호출하고, **GitHub Pages** 또는 **Neocities** 같은 정적 웹 호스팅에서 바로 실행할 수 있는 Time-Attack + 팀장 1명 트래킹 기반 커스텀 킬내기 웹 애플리케이션입니다.

## 프로젝트 구조
- `src/`, `public/`, `tests/`, `index.html`: 정적 웹 소스 및 단위 테스트
- `scripts/test_static.ps1`: 로컬 정적/개발 서버 실행 스크립트


## 주요 기능
- **100% 정적 웹 동작 (서버리스):** 브라우저가 직접 `https://api.pubg.com`을 호출하며, API 키·세션 상태·사용자 프리셋은 현재 브라우저에만 저장됩니다.
- **실시간 OBS 오버레이 동기화 (`#/overlay?room=...`):**
  - **타 브라우저 / 타 기기 동기화:** PeerJS WebRTC DataChannel을 통해 컨트롤 패널에서 OBS 브라우저 소스로 점수·타이머·배너 알림을 실시간 푸시합니다.
  - **로컬 동기화:** OBS 사용자 지정 브라우저 독 ↔ OBS 브라우저 소스 또는 동일 브라우저 탭 간에는 외부 연결 없이도 즉시 동기화됩니다.
- **팀장 1명 트래킹 & 자동 로스터 고정:** 양 팀 팀장 닉네임만 입력하면 첫 유효 매치에서 팀원 전원을 자동 추출·고정하며, 이후 솔로/타 로스터 매치를 자동 필터링합니다.
- **제한 시간(Time-Attack) & 커스텀 채점 엔진:** 시작 시각 기준 막판 정산, SUPER 룰 / 맵별 치킨 차등 / Top 10 가산·데스 페널티 면제 / 치킨 생존자 보너스 / 핵 사망 무효 롤백 / 동점 시 무승부 처리를 지원합니다.
- **내장 데모 테스트 모드:** API 키 없이도 상단 **데모 체험** 버튼 또는 `?demo=1` URL로 4v4 가상 매치를 즉시 체험할 수 있습니다.

---

## 로컬 실행 및 빌드

```powershell
# 원클릭 로컬 테스트 (정적 빌드 미리보기 / -Demo / -Dev)
.\scripts\test_static.ps1
.\scripts\test_static.ps1 -Demo -SkipBuild

# 또는 npm 직접 실행
npm install
npm run dev      # 로컬 개발 서버 (http://localhost:5173/)
npm test         # TypeScript 엔진 단위 테스트
npm run build    # 정적 배포 파일 생성 (dist/)
```



## OBS Studio 연결 방법

컨트롤 패널 상단 **OBS 오버레이 → URL 복사** 버튼을 눌러 `#/overlay?room=<방코드>` 주소를 복사합니다.

- **방법 1 (크롬/매니저 PC + OBS 브라우저 소스):**  
  복사한 URL을 OBS **브라우저 소스**에 붙여넣고 배치합니다. 방송 중에는 컨트롤 패널 탭을 열어두어야 하며, URL 유출 시 방 코드 재발급 버튼으로 즉시 교체할 수 있습니다.
- **방법 2 (OBS 사용자 지정 브라우저 독):**  
  OBS 메뉴 `독(Docks) → 사용자 지정 브라우저 독`에 컨트롤 패널 주소를 등록하면 동일 브라우저 저장소를 공유해 별도 연결 없이도 즉시 동기화됩니다.

