# Project Implementation Plan — PUBG Custom Kill-Race Overlay & Control WebApp

## 1. 아키텍처 개요 (Architecture)
- **단일 실행 로컬 서버:** Python `FastAPI` + `uvicorn` 백엔드가 REST API, SSE(`/api/events`), 그리고 빌드된 정적 프론트엔드(`frontend/dist`)를 함께 서빙합니다.
- **실행 시 브라우저 자동 실행:** `run.py` 실행 시 로컬 HTTP 서버를 기동하고 기본 브라우저로 `/control`을 자동으로 엽니다.
- **데이터 영속화 경로 정책 (`backend/paths.py`):**
  - 개발 환경: 프로젝트 루트 디렉토리 (`D:\Git\PUBG_KillRace`)
  - 단일 실행 파일(`.exe`, PyInstaller/Nuitka): `Path(sys.executable).resolve().parent` (실행 파일과 동일한 디렉토리)
  - 환경 변수 오버라이드(테스트용): `PUBG_KILLRACE_DATA_DIR`
  - 저장 파일: `apikey`, `session_state.json`, `presets.json` (빌드 번들에 절대 포함하지 않음)

---

## 2. 백엔드 API 엔드포인트 명세 (Backend REST & SSE API)

### View & Static Routes
- `GET /` → `/control`로 리다이렉트
- `GET /control` → React SPA (`index.html`) 서빙 (스트리머/매니저용 컨트롤 패널)
- `GET /overlay` → React SPA (`index.html`) 서빙 (OBS 투명 브라우저 소스용 오버레이)
- `GET /assets/*` → 빌드된 정적 JS/CSS 자산 서빙

### State & Real-Time Sync
- `GET /api/state` → 현재 `SessionState`, `api_key_status`, `masked_api_key`, `rate_limit`, `server_time` 등 스냅샷 반환
- `GET /api/events` → SSE (`text/event-stream`) 스트림. 접속 즉시 초기 `state` 이벤트 전송, 상태 변경 시 `state`, 특수 알림(`MATCH_ADDED`, `MATCH_VOIDED`, `TIME_OVER`, `FINALIZED`) 시 `banner` 이벤트 푸시, 15초마다 keepalive ping 전송

### Local `apikey` 관리 및 검증
- `GET /api/apikey/status` → 현재 키 상태(`missing | loaded | valid | invalid`), 마스킹 문자열(`****1234`), 저장 경로 반환
- `POST /api/apikey` → `{ api_key, shard }` 검증 후 유효 시 `apikey` 파일에 원자적 저장 및 메모리 바인딩

### 팀 등록 및 로스터 관리
- `PUT /api/teams/{team_id}` → 팀장 닉네임(`captain_name`) 및 OBS 표시용 팀명(`display_name`) 업데이트 (디스플레이 팀명은 세션 중에도 실시간 수정 가능)
- `POST /api/teams/verify-captains` → 단일 배치 호출(`GET /shards/{shard}/players?filter[playerNames]=팀장A,팀장B`)로 양 팀장 계정 유효성 및 `accountId` 일괄 검증
- `POST /api/teams/{team_id}/unlock-roster` → 해당 팀 로스터 고정 해제

### 룰 & 프리셋 관리
- `PUT /api/rules` → 커스텀 룰(`RuleConfig`) 수정 및 즉시 반영
- `GET /api/presets` → 기본 내장 프리셋 + 사용자 저장 프리셋(`presets.json`) 목록 반환
- `POST /api/presets` → 새 커스텀 룰 프리셋 저장
- `DELETE /api/presets/{preset_id}` → 사용자 저장 프리셋 삭제 (기본 프리셋 삭제 불가)

### 세션 & 타이머 진행 제어
- `PUT /api/session/config` → `shard`, `game_mode`(`squad`/`duo`), `duration_minutes`, `poll_interval_seconds` 설정
- `POST /api/session/start` → `session_start_time = now(UTC)`, `deadline = start + duration` 기록 후 폴링 시작
- `POST /api/session/pause` → 타이머 일시정지 (`paused_remaining_seconds` 저장)
- `POST /api/session/resume` → 남은 시간 기준으로 `deadline` 재계산 후 재개
- `POST /api/session/extend` → `{ minutes }` (`+10분`, `+30분` 등)만큼 `deadline` 연장 (`TIME_OVER` 상태에서 연장 시 `RUNNING`으로 복귀)
- `POST /api/session/poll-now` → 즉시 1회 폴링 실행
- `POST /api/session/finalize` → 최종 결과 확정 (`FINALIZED`) 및 동점자 타이브레이커 판정
- `POST /api/session/reset` → 세션 점수/매치/로스터/타이머 전체 초기화 (API 키 및 팀장/룰 설정 유지 옵션)

### 매치 예외 제어 & 수동 보정
- `POST /api/matches/{record_id}/void-cheater` → `VOID_CHEATER` 처리, 점수 즉시 롤백, 오버레이 `MATCH VOIDED` 배너 송출
- `POST /api/matches/{record_id}/toggle-exclude` → `EXCLUDED` ↔ `VALID` 전환 (또는 `VOID_CHEATER` 복구)
- `POST /api/matches/{record_id}/exclude-and-unlock` → 오인식 첫 판 제외 + 해당 팀 로스터 고정 해제
- `POST /api/matches/{record_id}/fetch-killers` → Telemetry를 생략했던 매치에 대해 수동으로 적 킬로그(`LogPlayerKillV2`) 조회
- `POST /api/teams/{team_id}/adjust-score` → `{ delta, reason }` 수동 점수 보정 (`+1 / -1` 등)
- `POST /api/matches/manual` → 수동 매치 결과 입력 (API 장애/누락 대응)

---

## 3. 로컬 `apikey` 파일 입출력 및 검증 흐름
1. **앱 기동 시:** `get_apikey_path()`에서 `apikey` 파일을 읽어 공백/개행 제거 후 로드 (평문 또는 `{"api_key": "..."}` JSON 지원). 파일이 없거나 비어 있으면 `api_key_status = "missing"`.
2. **검증 엔드포인트:** `GET https://api.pubg.com/shards/{shard}/seasons` 호출 (헤더: `Authorization: Bearer {key}`, `Accept: application/vnd.api+json`).
   - `200 OK` → `valid`, 임시 파일 작성 후 `os.replace`로 `apikey` 파일에 안전 저장.
   - `401 Unauthorized` → `invalid` 상태 전환, `/control`에서 **PUBG API Key 설정 모달** 자동 노출.
3. **UI 상태 표시:** 상단 바에 `****1234` 형태로 마지막 4자리만 마스킹 표시, `[API 키 변경]` 버튼으로 언제든 덮어쓰기 가능.

---

## 4. 팀장 1명 트래킹 & 자동 로스터 고정(Auto-Lock) 로직
1. **단일 배치 계정 검증:** 양 팀 팀장 닉네임을 쉼표로 묶어 `/players?filter[playerNames]=A,B` 1회 호출로 `accountId` 확보.
2. **폴링 최적화:** 매 주기마다 동일하게 `/players?filter[playerNames]=A,B` 단일 배치 요청으로 각 팀장의 최신 매치 ID(`relationships.matches.data[0..2]`)만 확인하여 10 RPM 한도 준수 (이미 처리한 매치 ID는 `seen_match_ids`로 스킵, 양 팀이 같은 매치에 있으면 Match JSON 인메모리 캐시로 1회만 다운로드).
3. **첫 유효 매치 자동 고정:**
   - 게임 모드(`squad` / `duo`) 및 시간 창(`session_start_time <= createdAt <= deadline`)을 통과한 첫 매치에서 팀장 `accountId`가 속한 `roster`의 모든 팀원(`accountId`, `name`)을 추출해 `locked_roster`에 저장하고 `roster_locked = True`로 잠금.
4. **2번째 매치 이후 필터링:**
   - 후보 매치의 `roster` 팀원 `accountId` 집합이 `locked_roster`의 `accountId` 집합과 **완전 일치**할 때만 인정. 솔로 큐, 랜덤 스쿼드, 타 인원 혼합 판은 자동 무시(`ignored_matches` 로그 기록).
5. **오인식 복구:** `[매치 제외 및 로스터 고정 해제]` 클릭 시 해당 매치를 `EXCLUDED` 처리하고 점수 차감 후 `roster_locked = False`로 초기화.

---

## 5. 제한 시간(Time-Attack) & 매치 유효 판별 로직
- 모든 시각은 UTC-aware `datetime`으로 비교하여 로컬 타임존(+09:00) 오차 방지.
- `[킬내기 시작]` 시 `session_start_time`과 `deadline = session_start_time + timedelta(minutes=duration)` 저장.
- `match.createdAt` 검증:
  - `createdAt < session_start_time` → 세션 시작 전 매치로 무시
  - `session_start_time <= createdAt <= deadline` → **유효 매치** (타이머 종료 후 끝나더라도 '막판'으로 정상 정산)
  - `createdAt > deadline` → 시간 초과 후 시작된 매치로 무시
- 타이머가 `00:00:00`에 도달하면 상태가 `RUNNING` → `TIME_OVER` (`TIME OVER · 막판 정산 대기`)로 전환되지만 폴링은 계속 유지되어 진행 중이던 막판을 정산. 스트리머가 `[최종 결과 확정]`을 누르면 `FINALIZED`로 전환.

---

## 6. 커스텀 킬내기 채점 규칙 엔진 (`RuleConfig` & Scoring)
1. **맵 코드 정규화 & 맵별 치킨(`rank == 1`) 보너스:**
   - 대형(`+10` 기본): `Baltic_Main`(에란겔, `Erangel_Main` 별칭 포함), `Desert_Main`(미라마), `Tiger_Main`(태이고), `Neon_Main`(론도), `DihorOtok_Main`(비켄디), `Kiki_Main`(데스턴)
   - 소형/중형(`+6` 기본): `Savage_Main`(사녹), `Summerland_Main`(카라킨), `Chimera_Main`(파라모), `Heaven_Main`(헤이븐)
   - 컨트롤 패널에서 맵별 점수 개별 수정 및 프리셋 저장 가능.
2. **킬 점수:** `roster` 내 팀원 `stats.kills` 합계 × `kill_points` (PUBG `stats.kills`는 팀킬 미포함).
3. **Top 10 보상 / 데스 페널티 (옵션 A / B / 커스텀):**
   - 옵션 A (`top10_bonus`): `rank <= 10`이면 `+top10_bonus_points`, 데스 페널티 0.
   - 옵션 B (`death_penalty_top10_exempt`): 팀원 사망 1회당 `-death_penalty_points`, 단 `rank <= 10`이면 전원 면제(0점).
4. **치킨 생존자 보너스 (`chicken_survivor_bonus_enabled`):**
   - `rank == 1`일 때 종료 시점 생존 팀원 1명당 `+chicken_survivor_bonus_per_player` (기절 상태 포함).
   - `LogPlayerKillV2` 사망 추적 + `LogPlayerRedeploy` 복귀 추적 + `LogPlayerMakeGroggy`/`LogPlayerRevive` + `LogMatchEnd.characters` (`health > 0` 또는 `isGroggy == True`) 교차 검증.
   - 최적화: 데스 페널티가 꺼져 있고, (생존 보너스가 꺼져 있거나 `rank != 1`)이며 `always_fetch_enemy_killers`가 꺼져 있으면 Telemetry 다운로드 생략.
5. **적 킬로그 추출 & 핵 무효화:**
   - `LogPlayerKillV2`에서 우리 팀원을 처치한 적 `killer.name` 목록 추출 (팀킬 제외).
   - `[🚫 핵 사망 무효]` 시 `VOID_CHEATER` 상태 변경, 누적 점수 재계산, 오버레이에 `MATCH VOIDED` 배너 송출.
6. **동점자 타이브레이커 (최종 확정 시):**
   1) 총점 → 2) 유효 매치 총 킬 수 → 3) 단일 매치 최고 점수 → 4) 단일 매치 최다 킬 → 5) 마지막 유효 매치 순위 (낮은 숫자가 승리).

---

## 7. 프론트엔드 컴포넌트 구조 (`frontend/src/`)
- `src/types/index.ts`: 백엔드 스키마와 일치하는 TypeScript 인터페이스
- `src/api/client.ts`: REST API 클라이언트 및 `useSessionStream()` SSE + 서버 시계 보정 타이머 훅
- `src/pages/OverlayPage.tsx` (`/overlay`): OBS용 완전 투명 배경(`background: transparent`), 외곽선/그림자 고가독성 HUD, 실시간 타이머, 점수 변동 애니메이션, 직전 매치 정산 바, `MATCH VOIDED` 알림 배너, `FINAL RESULT` 승자 카드
- `src/pages/ControlPage.tsx` (`/control`):
  - `ApiKeyModal.tsx`: 최초 실행 온보딩 및 키 변경 모달
  - `TopStatusBar.tsx`: 마스킹 API 키, 연결 상태, OBS URL 복사, 10 RPM 한도 모니터
  - `SessionControls.tsx`: 샤드/모드/제한시간 설정, `+10분/+30분`, 시작/일시정지/재개/확정/초기화
  - `TeamConfigCard.tsx`: A/B팀 팀장 검증, 실시간 디스플레이 팀명 수정, 자동 고정 로스터 목록 & 해제, `+1/-1` 보정
  - `RuleConfigPanel.tsx`: 프리셋 저장/불러오기, 맵별 치킨 점수 테이블, Top10/데스 페널티/생존 보너스 설정
  - `MatchHistoryList.tsx`: 매치 히스토리 카드, 적 킬러 목록, `[🚫 핵 사망 무효]`, `[매치 제외 및 로스터 고정 해제]`
  - `ManualControlModal.tsx`: 수동 매치 결과 입력 및 사유 포함 점수 보정 모달

---

## 8. 패키징 및 테스트 전략
- **실행기 (`run.py`):** `uvicorn.run(app, ...)` 직접 호출 및 기본 브라우저 `/control` 자동 오픈.
- **빌드 스크립트 (`build.py`):** `frontend` 빌드(`npm run build`) 후 `PyInstaller` 또는 `Nuitka`로 단일 실행 파일(`.exe`) 생성 (`frontend/dist`만 번들링, `apikey`/`session_state.json`/`presets.json` 제외).
- **단위/통합 테스트 (`tests/`):** 가짜 Match/Telemetry JSON 픽스처를 이용해 `apikey` 파일 저장/로드/401 처리, 팀장 기반 로스터 자동 추출·고정·솔로/타 로스터 필터링, UTC 경계값(`createdAt <= deadline` vs `> deadline`), 맵별 치킨 차등, Top10 데스 페널티 면제, 기절 및 복귀 포함 치킨 생존자 카운트, Telemetry 스킵 최적화, `VOID_CHEATER` 롤백 및 SSE 이벤트를 `pytest`로 검증.
