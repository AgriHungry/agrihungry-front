# SCRUM-23 인증 인수 근거 (2026-12-04)

FE dev `eb5ded5`에서 시작해 이 변경을 더한 코드를 점검했다. Jira·Notion은 읽기만 했고, 이 문서는 인수 판정이 아니다.

> 후속 결과 (2026-12-23 기준): 아래 표·확인 기록·"남은 조건"은 2026-12-04 시점이라 그대로 둔다. 그 뒤 달라진 점은 다음과 같다. (1) "이번 수정은 배포되지 않았다"·"`main`에는 아직 없다"는 더는 맞지 않는다. 이 문서의 수정(PR #34~#37, `60da7d6`·`4175f2b`·`1191f75`)은 FE `main`(`3dbea28`)에 포함돼 있다(`git merge-base --is-ancestor`로 확인). (2) 운영 `https://app.agrimate.site`의 12월 17~18일 통합 QA에서 이메일 가입·로그인, 새로고침 뒤 로그인 유지(1-11), 로그아웃(1-12), 두 기기 로그인 뒤 한쪽 로그아웃(2-11), 30분 넘게 둔 뒤에도 다시 로그인하라고 하지 않고 이어짐(2-12, 12-16), 비밀번호 변경·재설정 뒤 다른 기기의 로그인 해제(2-8·2-10)를 확인했다. 여러 탭의 동시 만료, 503 유지, 타임아웃 재로그인을 운영에서 확인한 기록은 없어 위 "남은 조건"은 그 부분에서 그대로다. (3) 확인하지 않았다고 적은 소셜 로그인(OAuth)은 이후 구현돼 2026-12-10 운영 BE에서 켰고(BE `docs/deployment/SCRUM-25-oauth-rollout.md`의 후속 메모, Jira SCRUM-52), 12월 17일 QA에서 Google 가입·재로그인·탈퇴를 확인했다(네이버는 실행하지 않음). [Notion 51 통합 QA 점검표](https://app.notion.com/p/439790e5641881cd9883d81161428668)

## 근거 등급

| 표기 | 범위 |
| --- | --- |
| [합성] | `node --test`. 실제 `session.js`·`authFetch.js`(SCRUM-95 뒤에는 `authInterceptors.js`) + 개발용 인증 mock(HTTP) + Web Locks·BroadcastChannel·저장소 대역 |
| [로컬] | 2026-12-04 격리 로컬 **HTTP**. headless Chrome 158(새 임시 프로필) → Vite → 장애 주입 프록시 → BE dev `58fdcb9` jar + 전용 MySQL 8.4·Redis 7.0, 합성 계정, access TTL 20초 |
| [배포] | `https://app.agrimate.site` ↔ `https://api.agrimate.site`의 **기존 기록**. 이번에 접속·재실행하지 않았다 |

## 완료 기준별 상태

테스트 위치의 `S`는 `tests/authSession.test.mjs`, `B`는 `tests/authRefreshBarrier.test.mjs`, `N`은 `tests/authTabNotices.test.mjs`다.

| 기준 | 코드 | [합성] | [로컬] (시나리오) | [배포] | 남은 것 |
| --- | --- | --- | --- | --- | --- |
| 가입 후 로그인 이동 | `SignupView.vue` `onSubmit` | `signup.test.mjs`는 검증·API 오류만. **화면 이동 자동 테스트 없음** | 1: A-3 201 → `/login`, 완료 안내, 세션·refresh 쿠키 없음 | 합성 가입 + 로그인 200 (이동·안내는 기록에 없음) | 이동의 자동 테스트 |
| 탭 내 Promise 공유 | `session.js` `refresh()` | S "동시 재발급"·"한 번만" | 3: 동시 3건 → 만료 401 3, 재발급 1, 재전송 3 성공 | 없음 | 배포 확인 |
| 탭 간 잠금 | Web Locks `agrihungry-auth-session` | S 두 탭·잠금 없는 대조·재발급 중 로그아웃, B | 5: 첫 재발급 중 잠금 held 1·pending 1, 재발급 요청 1 → 차례로 200 두 번, REUSED 없음 | 없음 | 배포 확인, 다른 브라우저 엔진 |
| 만료 후 원 요청 1회 재전송 | `authFetch.js` | S "한 번만", 본문 종류, **재전송 401 `AUTH_UNAUTHORIZED`(이번 추가)** | 3, 4(재전송에 만료 401 주입 → 반복 없음), 12(재전송에 `AUTH_UNAUTHORIZED` 주입 → 두 탭 종료) | 새로고침 재발급 200만 (만료 후 재전송 아님) | 배포 확인 |
| 다중 탭 | BroadcastChannel `agrihungry-auth`, 로그인 순번 | S·B·`authLogoutLineage`·`authPasswordChange`, N | 5, 8–12 | 없음 | 배포 확인 |
| 503 유지 | `classifyRefreshFailure` | S "503과 회전 여부 불명확", N 첫 로딩 503 | 6(프록시가 BE 앞에서 503 주입): 토큰 유지, `다시 시도` 성공 | 없음 | BE `58fdcb9`의 실제 Redis 장애에서는 충족되지 않음. BE `3fb6d15`에서는 로컬 HTTP로 충족(아래 12:10–12:20 확인). 회전 이후 장애는 BE `7f2bba7` + 중계 주입으로 로컬 HTTP 확인(아래 12:49–12:59: 유지·재전송 없이 재로그인). 배포는 미확인 |
| 타임아웃 재로그인 | 8초 제한, 불명확 표식 | S 타임아웃, B | 11: 8.1초 뒤 재로그인, 대기 탭·새 탭·새로고침은 요청 없음(총 1회), 명시 로그인으로 복구 | 없음 | 배포 확인, 실제 망 단절·탭 강제 종료 |
| 로그아웃 동기화 | `performLogout`, `onChannelMessage` | S A-6 실패·재발급 중 로그아웃, `authLogoutLineage`, N | 8, 9, 10(재발급 뒤에 로그아웃 204, 이후 재발급 없음) | 단일 탭 로그아웃 204 | 배포의 다중 탭 |

[로컬] 시나리오 2에서는 refresh 쿠키의 `HttpOnly`·`SameSite=Lax`·`Path=/api/v1/auth`와 웹 저장소에 토큰·쿠키 값이 없음을 확인했다. HTTP라 `Secure`는 꺼져 있다.
최종 실행은 12개 시나리오 34개 확인이 모두 통과했고 페이지 오류는 0건이었다. 첫 실행의 실패 5건 중 1건은 확인 스크립트의 집계 오류, 4건은 아래 Redis 중단 결과와 그 연쇄였다.

## 실제 Redis 장애의 503

격리 BE에서 전용 Redis를 멈추고 A-5를 직접 보내면 `503 AUTH_STATE_UNAVAILABLE`이 **60,014ms** 뒤에 왔다(BE 로그 `op=find cause=QueryTimeoutException`).
FE는 8초에 포기해 회전 여부 불명으로 처리하고 재로그인을 안내한다(시나리오 7). Redis가 그 사이 돌아오면 버려진 재발급이 BE에서 200으로 처리될 수 있어
자동으로 다시 보내지 않는 FE 동작은 유지해야 한다. BE `58fdcb9`의 `application.yml`·`application-prod.yml`·`deploy/`에서 Redis 명령 제한 시간 설정을 찾지 못했다.
운영 env 파일은 확인하지 않았다. 장애 때 "503 유지"가 되려면 BE의 제한 시간이 FE의 8초보다 충분히 짧아야 한다(BE 결정 필요).

### BE 수정(PR #45) 뒤 재검증 시도 (2026-12-04 11:50 KST, 실행하지 않음)

BE `dev` `3fb6d15`(PR #45 병합, 02:47 UTC)는 `spring.data.redis.timeout: 2s`·`connect-timeout: 2s`를 넣고, 회전 명령 이후 실패는
`AUTH_REFRESH_OUTCOME_UNKNOWN`으로 나눈다. BE 근거(`docs/verification/SCRUM-23-redis-outage.md`)는 MockMvc + 테스트용 TCP 중계의 서버 처리 시간
(무응답·중단 약 2,008ms, 두 번 대기 3,523ms)이며 실행 jar·컨테이너 stop·브라우저 확인은 하지 않았다고 적혀 있다.

**격리 실제 BE + 브라우저 실행은 하지 않았다.** 이 PC(메모리 16GB)는 확인 시점에 사용 가능 1.5GB(대기 페이지 포함, 여유 실메모리 0.4–0.7GB),
커밋 86%, 페이지 교환 초당 500–2,000이었다. 다른 세션의 Testcontainers(MySQL 8.4·Redis 7.4)가 실행 중이었고, 같은 날 BE의 로컬 `mvnw verify`는
메모리 부족으로 중단된 기록이 있다. 실행 jar·전용 MySQL·Redis·Vite·headless Chrome 두 탭을 더 올리면 남의 작업까지 중단될 위험이 있어 시작하지 않았다.
따라서 아래는 이번에 **확인되지 않았다**.

| 필요한 확인 (재발급 중 전용 Redis를 `docker stop`) | 기대 |
| --- | --- |
| A-5 응답 시간과 코드 (브라우저 네트워크 시간) | 8초보다 충분히 앞선 503 `AUTH_STATE_UNAVAILABLE`, `Set-Cookie` 없음 |
| 화면 | 로그인 상태 유지 안내, `다시 시도` 표시, 웹 저장소에 토큰 없음 |
| Redis `docker start` 뒤 `다시 시도` | 같은 쿠키로 재발급 200 한 번. Lettuce 재연결 간격 동안의 503은 다시 유지 |
| 두 탭 | 잠금 대기 탭은 요청을 겹쳐 보내지 않고, 복구 뒤 `REUSED` 없음 |
| 회전 이후 장애 (조회 성공 뒤 중단) | 503 `AUTH_REFRESH_OUTCOME_UNKNOWN` → 유지가 아니라 재로그인 안내. 컨테이너 stop만으로는 시점을 맞추기 어려워 중계 주입이 필요 |

이번에 한 것: [합성] `authSession`·`authRefreshBarrier`·`authTabNotices` 70개 통과(Node 26.13.1, `npm ci` 없이 실행).
`classifyRefreshFailure`는 problem+json `AUTH_STATE_UNAVAILABLE` 503만 유지하고 나머지 503을 불명확으로 처리한다.
`AUTH_REFRESH_OUTCOME_UNKNOWN`을 직접 넣은 테스트가 없어 `tests/codelessUnauthorized.test.mjs`에 503 분류 4개를 더했다(26개 통과). 코드는 바꾸지 않았다.

### 격리 실제 BE + Redis 중단 브라우저 확인 (2026-12-04 12:10–12:20 KST)

위에서 하지 않은 확인을 다시 시도했다. 시작 때 사용 가능 메모리 약 4.0GB, 커밋 78%, 페이지 교환이 진정됐고, 실행 중인 컨테이너와 java 프로세스는 없었다.
이번 실행 중 다른 세션의 서버·DB·컨테이너는 건드리지 않았다.

- 구성: 로컬 **HTTP**. FE `dev` `789bee4`(PR #35 병합, 이 문서의 트리와 같음)의 Vite(`127.0.0.23:25173`, `VITE_USE_MOCK=false`, 개발 프록시) → BE `dev` `3fb6d15`(PR #45 포함)
  jar(JDK 25, `local` 프로필, access TTL 20초) → 전용 MySQL 8.4.13·Redis 7.4.12 컨테이너. 합성 계정 1개(API로 가입), 브라우저는 Orca 1.4.269 내장 브라우저의 두 탭.
  내장 브라우저는 새 임시 프로필이 아니어서 다른 작업과 쿠키·저장소가 섞이지 않도록 이 작업에만 쓴 호스트 `127.0.0.23`을 썼다.
- 장애 주입: 전용 Redis 컨테이너 `docker stop -t 0`, 복구는 `docker start`. 시간은 브라우저 Resource Timing과 BE 로그다.

| 확인 | 결과 |
| --- | --- |
| 로그인 상태에서 Redis 중단 뒤 보호 요청 | 보호 요청 자체가 약 2,020ms 뒤 503(BE `op=find`). 안내는 "로그인 상태는 그대로 유지됩니다". **만료된 access도 같은 503이다**: BE `AccessAuthenticator`는 Redis 세션 조회 뒤에 만료를 판정하므로, Redis가 없으면 401 `EXPIRED`가 나오지 않아 만료 → 재발급 경로가 생기지 않는다 |
| 재발급(A-5) 중 장애: 장애 중 새로고침(쿠키로 시작 재발급) | A-5 `503` `application/problem+json`, **2,018ms**(8초 제한보다 충분히 앞섬). BE 로그 `op=find cause=QueryTimeoutException` → `code=AUTH_STATE_UNAVAILABLE`, 회전 명령 전 실패. 화면은 `refresh-unavailable` 안내 + `다시 시도`, 웹 저장소에는 `agrihungry-auth-login-seq`(순번)만 있고 토큰 없음 |
| 두 탭 동시 시작(탭 1 새로고침 + 탭 2 열기, 장애 중) | 탭 1 A-5 12:16:58.096–12:17:00.106, 탭 2 A-5 12:17:00.110–02.119(각 503, 약 2,010ms, BE 로그 12:17:00.102·02.115와 일치). 잠금으로 **겹치지 않았고** 두 탭 모두 유지 안내 |
| Redis 복구 직후 `다시 시도` (Lettuce 재연결 전) | Redis 시작 12:19:02.45, 다시 시도의 A-5가 12:19:05.374에 다시 503 `AUTH_STATE_UNAVAILABLE`, 유지 안내 그대로. BE 재연결은 12:19:10.461 |
| 재연결 뒤 `다시 시도` | 탭 1 A-5 200(28–29ms) 한 번 → 알림 요청 200. 다른 실행(12:17)에서도 같은 결과 |
| 복구 뒤 다른 탭 | 탭 1이 회전시킨 뒤 탭 2는 스스로 요청하지 않고 안내를 유지했다. 탭 2의 `다시 시도`는 A-5 200(20ms), 로그인 유지. BE 로그에 `REUSED` 0건 |

관찰: 장애 중 새로고침한 탭은 안내가 "로그인 상태는 그대로 유지됩니다"인데 같은 화면 머리글은 `로그인` 링크를, 알림 영역은 "로그인이 필요합니다"를 보여 준다.
access가 메모리에 없어 생기는 표시이며 `다시 시도` 성공 뒤에는 `로그아웃`으로 돌아온다. 이 관찰은 아래 "첫 로딩 503 안내 수정"으로 고쳤다.
위 표의 화면 문구는 수정 전(`789bee4`) 코드의 것이며, 수정 뒤에는 실제 BE·Redis 중단·브라우저로 다시 확인하지 않았다.

확인하지 않은 것: **회전 이후 장애**(조회 성공 뒤 중단 → 503 `AUTH_REFRESH_OUTCOME_UNKNOWN` → 재로그인 안내). 컨테이너 stop으로는 시점을 맞출 수 없어 중계 주입이 필요하며,
이번에는 [합성] 분류 테스트(`codelessUnauthorized`)만 근거다(아래 "최신 dev 재검증"에서 중계 주입으로 확인했다). 이번 실행의 503은 모두 `op=find`였으므로 회전 후 불명확 상황을 503 유지로 본 사례는 아니다.
`Set-Cookie` 헤더는 내장 브라우저 네트워크 기록에 나오지 않아 직접 보지 못했다(503 뒤 같은 쿠키로 200이 나와 회전이 없었음은 간접 확인).
HTTPS·운영 env의 Redis 제한 시간·Firefox·Safari는 이 결과로 주장하지 않는다.

### 최신 dev 재검증: 첫 로딩 503 화면과 회전 이후 장애 (2026-12-04 12:49–12:59 KST)

FE `dev` `4175f2b`(PR #36 병합. 이 브랜치 `a976458`과 트리가 같음) + BE `dev` `7f2bba7`(PR #45 `3fb6d15` 포함, 이후는 SCRUM-38 문서·테스트)로
위 12:10–12:20 확인을 다시 하고, 회전 이후 장애를 처음 실제 jar + 브라우저로 확인했다. 로컬 **HTTP**이며 배포 HTTPS는 접속하지 않았다.

- 시작 조건: 사용 가능 메모리 약 3.4GB, 커밋 80%, 페이지 교환 거의 없음. 실행 중인 컨테이너·java 없음. 종료 직전 2.3GB·85%.
- 구성: Vite(`127.0.0.24:25174`, `VITE_USE_MOCK=false`, `AGRIHUNGRY_DEV_API_PROXY_TARGET`) → BE jar(새 clone에서 `-DskipTests package`, JDK 25, `local`,
  access TTL 20초, `-Xmx384m`) → **테스트용 TCP 중계**(Node, 이 작업 전용) → 전용 Redis 7.4 컨테이너. 전용 MySQL 8.4 컨테이너. 합성 계정 1개(API 가입).
  브라우저는 Orca 내장 브라우저 탭 둘(같은 쿠키 저장소). 다른 작업과 섞이지 않도록 이 작업에만 쓴 호스트 `127.0.0.24`.
- 중계는 BE → Redis 명령의 형태(명령 이름, 키 수, 인자 수)만 보고 값은 기록하지 않는다. `AuthSessionStore#rotate`의 스크립트 호출(키 3개 + 인자 8개)을
  한 번 만나면 다음 둘 중 하나를 한다. 그 연결은 양방향을 멈추고 3.5초 뒤 닫는다(BE 명령 제한 2초보다 길게).
  - `applied-no-reply`: 회전 명령은 Redis로 보내고 응답만 버린다 = 명령 전달과 응답 차단은 중계에서 관측했고, Redis에서 회전이 실제로 적용됐는지는 직접 확인하지 않았다(아래 해석).
  - `lost-before-send`: 회전 명령을 보내지 않는다 = 조회 성공 뒤 회전 전달 전에 중단.
- 시간은 브라우저 Resource Timing, 코드는 BE 로그(`code=…`)로 확인했다. 내장 브라우저에서 응답 본문·`Set-Cookie`는 직접 보지 않았다.

**Redis 중단(`docker stop -t 0`) → 새로고침 (수정된 첫 로딩 503 안내)**

| 확인 | 결과 |
| --- | --- |
| 로그인 뒤 `/notifications`에서 Redis 중단 + 새로고침 | A-5 503 **2,013ms**(BE `op=find` → `AUTH_STATE_UNAVAILABLE`). 머리글 `로그인`·`회원가입`, 안내 "서버 문제로 로그인 상태를 확인하지 못했습니다. 확인될 때까지 로그인하지 않은 상태로 표시됩니다…" + `다시 시도`·`닫기`, 본문 `login-unconfirmed`("로그인 상태를 확인하지 못했습니다" + `다시 시도`·`로그인으로 이동`). "로그인이 필요합니다"·"그대로 유지" 없음. 웹 저장소에 토큰 없음(`agrihungry-auth-login-seq`만) |
| 장애 중 두 탭(탭 1 새로고침 + 탭 2 `/profile` 열기) | 탭 1 A-5 12:54:22.254 + 2,015ms, 탭 2 A-5 12:54:24.273 + 2,009ms. 잠금으로 겹치지 않음. 탭 2도 같은 안내 + `login-unconfirmed`, 프로필 내용 없음 |
| Redis `docker start` 직후 탭 1 `다시 시도` (Lettuce 재연결 전) | A-5 503 2,013ms, 같은 화면 유지. BE 재연결은 12:55:11 |
| 재연결 뒤 탭 1 `다시 시도` | A-5 200(250ms) 한 번 → 알림 200, 안내 해제, 머리글 `로그아웃`. 탭 2는 요청 없이 안내 유지 |
| 탭 2 `다시 시도` | A-5 200(18ms) → 내 프로필 표시. BE 로그 `REUSED` 0건 |

**회전 이후 장애(중계 주입) → `AUTH_REFRESH_OUTCOME_UNKNOWN`**

| 확인 | 결과 |
| --- | --- |
| 첫 로딩: 두 탭 로그인 상태에서 `applied-no-reply` + 탭 1 새로고침 | A-5 503 **2,025ms**, BE `refresh rotation outcome unknown. cause=QueryTimeoutException` → `code=AUTH_REFRESH_OUTCOME_UNKNOWN`. 탭 1은 `startup-unknown` "로그인 상태를 확인하지 못했습니다. 필요하면 다시 로그인해 주세요." + `로그인`, 본문 로그인 필요. **`다시 시도` 없음**, 웹 저장소에 `agrihungry-auth-refresh-barrier` 표식 |
| 같은 때 토큰을 가진 탭 2 | 요청 없이 로그인 해제: "로그인 상태를 확인하지 못해 보안을 위해 로그인 유지를 멈췄습니다. 다시 로그인해 주세요." + 로그인 필요 |
| 표식이 있는 채로 탭 1 새로고침 | `/api/` 요청 0건(재발급을 보내지 않음), 같은 재로그인 안내 |
| 명시 로그인 | 200, 표식 지워짐, 탭 2도 새 로그인으로 복원 |
| 진행 중 세션: access 만료(20초) 뒤 탭 1 알림 이동 + `lost-before-send` | 알림·읽지 않은 수 401 두 건 → A-5 **한 번** 503 **2,024ms** `AUTH_REFRESH_OUTCOME_UNKNOWN`. 원 요청 재전송 없음. 탭 1 `reauth-required` "로그인 상태를 확인하지 못했습니다. 다시 로그인해 주세요." + `로그인`(다시 시도 없음), 탭 2는 요청 없이 위와 같은 해제 안내 |
| 그 뒤 40초 | 두 탭 모두 `/api/` 요청 0건(자동 재전송·폴링 없음). 명시 로그인으로 복구. 전체 실행에서 BE `REUSED` 0건 |

해석과 한계:

- `applied-no-reply`에서 관측한 것은 중계가 회전 명령을 Redis로 전달하고 그 응답을 BE에 넘기지 않은 사실까지다. Redis 값은 직접 읽지 않았으므로 회전이 실제로 적용됐는지,
  브라우저의 쿠키가 소비됐는지는 이번 실행에서 확인하지 않았다(추론). 명령이 전달되면 회전이 적용되고 응답만 잃을 수 있다는 가능성은 BE 통합 테스트가 보여 준다.
  그 경우라면 FE가 같은 쿠키로 다시 보냈을 때 `AUTH_REFRESH_REUSED`로 세션이 삭제될 수 있으며, 관찰된 FE는 다시 보내지 않았다(관측).
  중계 기록상 재연결 뒤 같은 회전 명령의 재전송은 없었다.
- `lost-before-send`는 실제로는 회전이 없어 같은 쿠키로 재발급이 가능한 경우지만 BE·FE 모두 구분하지 않고 재로그인을 안내한다(BE 문서와 같은 설계).
- 회전 이후 장애는 **중계가 만든 것**이며 Redis 자체의 장애나 네트워크 단절이 아니다. 같은 연결의 다른 명령도 함께 멈추게 되나, 이번 실행에서는 동시 요청이 없었다.
- 처음 탭을 열 때(`/login`, 쿠키 없음) 요청 없이 `startup-unknown` 안내가 보였다. 표식이 있을 때와 같은 동작이라 Orca 내장 브라우저 저장소에 이 origin의 이전 표식이
  남아 있었던 것으로 보이나 확인하지 않았다(로그인 뒤 사라짐).
- HTTPS(`Secure` 쿠키)·운영 env의 Redis 제한 시간·다른 브라우저 엔진·MySQL 장애는 이 결과로 주장하지 않는다.
- 정리: 전용 컨테이너 두 개와 그 익명 볼륨 두 개, 이 작업의 BE·중계·Vite 프로세스, 탭 둘, BE clone·합성 비밀번호 파일을 지웠다. 다른 세션의 자원은 건드리지 않았다.

## 이번에 고친 결함 (여러 탭 안내)

수정 전 `eb5ded5`의 코드에서 `N` 8개 중 6개가 실패하는 것을 확인했다(나머지 2개는 유지해야 할 동작 확인).

1. 로그아웃·다른 탭 종료·이전 로그인 교체·이 탭 정보 지우기 뒤에 다음 로그인으로 세션을 다시 얻은 탭에 이전 로그아웃 안내가 남았다.
2. 첫 로딩 재발급이 503인 탭은 다른 탭이 로그아웃하거나 재발급 결과가 불명확해져도 "로그인 상태는 그대로 유지됩니다"를 계속 보였고, 불명확 표식이 있으면 `다시 시도`가 아무 반응이 없었다.

수정은 `src/auth/session.js`의 안내 처리에 한정했다. 요청을 보내는 조건은 바꾸지 않았다. [로컬] 시나리오 8·9가 수정된 동작을 확인한다.

## 첫 로딩 503 안내 수정 (12:10–12:20 확인의 관찰)

토큰이 없는 탭(첫 로딩·새로고침, 복원 대기)의 재발급이 503 `AUTH_STATE_UNAVAILABLE`이면 이 탭은 인증된 것이 아니고(상태 `anonymous`, access 없음)
쿠키의 서버 세션이 있는지도 모른다. 그런데도 토큰을 가진 탭과 같은 "로그인 상태는 그대로 유지됩니다"를 보여 머리글 `로그인`·"로그인이 필요합니다"와 어긋났다.

- `session.js` `applyFailure`: `refresh-unavailable` 안내에 이 탭이 실제로 가진 것을 `session: 'held'`(메모리 access 있음) / `'unconfirmed'`(없음)로 담는다.
  상태·토큰·요청 조건·표식(불명확 결과의 fail-closed 차단)·다중 탭 알림 처리는 바꾸지 않았다. 화면용 판정 `isLoginUnconfirmed(state)`를 더했다.
- 안내 문구는 `src/auth/sessionNoticeView.js`로 옮겼다(`SessionNotice.vue`가 사용).
  `unconfirmed`: "서버 문제로 로그인 상태를 확인하지 못했습니다. 확인될 때까지 로그인하지 않은 상태로 표시됩니다. 로그인해 두었다면 잠시 후 다시 시도해 주세요." + `다시 시도`.
  `held`: "… 이 탭의 로그인은 그대로 두었습니다. 잠시 후 다시 시도해 주세요." 두 문구 모두 서버 세션이 유지된다고 단정하지 않는다.
- 알림·내 프로필·비밀번호 변경 화면은 `isLoginUnconfirmed`이면 "로그인이 필요합니다" 대신 `LoginUnconfirmedState`("로그인 상태를 확인하지 못했습니다", `다시 시도`·`로그인으로 이동`)를 보인다.
  인증된 내용은 보이지 않는다. 머리글은 그대로 `로그인`·`회원가입`이다(인증된 것처럼 표시하지 않음).
- 그대로 둔 것: 보호 API 503의 공통 오류 문구(`errorPresentation.js` "로그인 상태는 그대로 유지됩니다")는 토큰을 가진 탭의 요청에서만 나오므로 바꾸지 않았다.

[합성] 근거: `N` 첫 로딩 503 묶음(503 → `unconfirmed`·토큰 없음, 다시 시도 또 503 → 그대로 비로그인·`unconfirmed`, 복구 뒤 다시 시도 → 복원·안내 해제,
다른 탭 로그아웃 → `ended-elsewhere`, 다른 탭 불명확 → 요청 없이 `reauth-required`, 알림을 못 받아도 `다시 시도`는 요청 없이 차단),
`S` 토큰을 가진 탭의 503 → `held`·토큰 유지, `tests/sessionNoticeView.test.mjs`(문구에 '유지' 단정 없음, `isLoginUnconfirmed` 경계).
이 단락을 쓴 시점(`41222bb`)에는 화면 컴포넌트의 렌더링 자동 테스트와 수정 뒤 브라우저 확인이 없었다. 아래 "첫 로딩 503 화면 검증"에서 둘 다 했다(실제 BE·Redis는 아님).

## 첫 로딩 503 화면 검증 (`41222bb` 검토, 2026-12-04 KST, 브라우저 12:29–12:34)

503은 모두 **개발용 인증 mock(테스트 대역)** 이 낸 것이다. 실제 BE·Redis 중단·HTTPS가 아니며, 회전 이후 장애(`AUTH_REFRESH_OUTCOME_UNKNOWN`)와 운영 HTTPS는 이 검증으로 주장하지 않는다.

**[합성] 화면 렌더링 테스트** `tests/loginUnconfirmedRender.test.mjs`(5개): 실제 `App.vue`·`SessionNotice`·`NotificationsView`·`PasswordChangeView`를 Vite SSR로 렌더링하고,
`@/auth/appSession` 자리(`tests/helpers/testAppSession.js`)에 실제 `session.js` 탭을 인증 mock(HTTP)에 연결해 꽂는다. 다시 시도는 버튼과 같은 `authSession.refresh()`를 직접 부른다.

- 첫 로딩 503: 알림·비밀번호 변경 화면에 공통 안내 "서버 문제로 로그인 상태를 확인하지 못했습니다…"와 본문 `login-unconfirmed`, `다시 시도` 두 개·`로그인으로 이동`. "로그인이 필요합니다"·"그대로 유지"·변경 양식 없음, 머리글 `로그인`·`회원가입`(로그아웃 없음).
- 다시 시도 또 503 → 같은 화면. 복구 뒤 다시 시도 → 안내 해제, 변경 양식, 머리글 `로그아웃`.
- 다른 탭 로그아웃 → "다른 탭에서 로그인이 종료되어…" + `login-required`. 다른 탭 불명확(503 HTML) → "…로그인 유지를 멈췄습니다. 다시 로그인해 주세요." + 로그인 필요.
- 토큰을 가진 탭의 503(만료 뒤 재발급 503) → "이 탭의 로그인은 그대로 두었습니다" 안내, 확인 실패 상태 아님, 변경 양식·머리글 `로그아웃` 유지.
- 변이 확인: `session.js`에서 `session`을 항상 `'held'`로 바꾸면 5개 중 2개가 실패했다(되돌림).
- `ProfileView`는 `onMounted`에서 소스를 읽기 전까지 로딩만 그려 SSR로는 확인하지 않았다(아래 브라우저 확인으로 대신).

**[격리 브라우저] mock 개발 서버**: 이 worktree의 `VITE_USE_MOCK=true vite --port 5397 --strictPort --host 127.0.0.1`(로컬 HTTP) + Orca 내장 브라우저 탭 둘(같은 쿠키 저장소), mock 합성 계정.
503·만료·제한 시간 초과는 `/__mock-auth/control`(`refresh-503`, `expire-access`, `refresh-timeout`)로 주입했다. 확인 뒤 서버를 끄고 탭을 닫았다.

| 상황 | 화면 (탭 본문 텍스트·`data-state`로 확인) | mock 기록 |
| --- | --- | --- |
| 로그인 뒤 `/notifications` 새로고침, 첫 재발급 503 | 머리글 `로그인`·`회원가입`, unconfirmed 안내 + `다시 시도`·`닫기`, 본문 "로그인 상태를 확인하지 못했습니다" + `다시 시도`·`로그인으로 이동`(`login-unconfirmed`). "로그인이 필요합니다" 없음 | A-5 503 `AUTH_STATE_UNAVAILABLE` 1회, 알림 API 요청 없음 |
| 같은 탭에서 앱 내 이동: `/profile`, `/profile/password` | 두 화면 모두 같은 안내 + `login-unconfirmed`. 프로필 내용·변경 양식 없음 | 추가 요청 없음(`me` 0) |
| 다시 시도, 서버는 여전히 503 | 같은 화면 유지 | A-5 503 1회 |
| 다른 탭을 열어 복원(200) | 탭 1은 요청 없이 안내 유지 | A-5 200 1회(탭 2) |
| 탭 1 다시 시도(복구) | 안내 해제, 머리글 `로그아웃`, 내 프로필 표시 | A-5 200, `REUSED` 없음 |
| 탭 1 첫 로딩 503 상태에서 탭 2 로그아웃 | 탭 1 "다른 탭에서 로그인이 종료되어 이 탭도 로그아웃되었습니다." + 로그인 필요 | A-6 1회 |
| 탭 1 첫 로딩 503 상태에서 탭 2 재발급 제한 시간 초과(응답 유실) | 탭 1 "로그인 상태를 확인하지 못해 보안을 위해 로그인 유지를 멈췄습니다. 다시 로그인해 주세요." + 로그인 필요 | 탭 1은 재발급을 보내지 않음 |
| 기존 인증 탭: access 만료 → 프로필 진입 → 재발급 503 | 머리글 `로그아웃` 유지, "…이 탭의 로그인은 그대로 두었습니다…" 안내, 본문은 공통 오류 "…로그인 상태는 그대로 유지됩니다" + `다시 시도` | `me` 401 → A-5 503 |
| 그 탭의 안내 `다시 시도`(복구) | 안내 해제. 본문 오류는 남고 본문 `다시 시도`로 프로필이 열린다(수정 범위 밖의 기존 동작) | A-5 200 |

결함은 찾지 못해 코드는 고치지 않았다.

## 선행 W07(SCRUM-21) 근거의 시점과 범위

Jira SCRUM-21은 2026-12-04 09:06 KST에 완료됐다. SCRUM-23 설명의 "SCRUM-21 남음"(12/01 기록)은 그보다 앞선 상태다.

| 시점 | 근거 | 범위 |
| --- | --- | --- |
| 11/30 | BE PR #5, 병합 후 CI (테스트 63, 가입 HTTP 13) | BE 가입 API·동의 저장 |
| 12/01–12/02 | 로컬 실 API 가입 201·별도 로그인 200, 격리 BE `424d449`의 가용성·필수 동의·동시 가입 201/409 | BE 로컬 HTTP |
| 12/04 | 운영 BE `632a69d` + FE main `0f6e565`: 합성 가입의 문서 `v1` 동의 저장, 버전 없는 가입 400 | 배포 HTTPS의 가입·동의 |

W07 근거는 가입 계약의 것이며 SCRUM-23의 세션 동작(여러 탭, 재전송, 503, 타임아웃)을 대신하지 않는다.

[배포] 인증 기록은 2026-12-03 FE main `61cedb9` / BE `b03d965`의 합성 계정 가입·로그인 200, 새로고침 재발급 200, 로그아웃 204다(SCRUM-76).
`61cedb9`부터 `eb5ded5`까지 `session.js`는 바뀌지 않았다. **이번 수정은 배포되지 않았다.**
2026-12-01의 격리 브라우저 기록(FE `fc146ae`·`c710778`·`ab37985`)은 이후 `session.js`가 크게 바뀌기 전의 것이라 위 [로컬] 실행으로 다시 확인했다.

## 자동 검증 (최종 트리, Windows, Node 26.13.1 — CI는 Node 24)

| 명령 | 결과 |
| --- | --- |
| `npm ci` | 성공, `package-lock.json` 변화 없음 |
| `npm test` | 612 통과, 실패·건너뜀 0 (수정 전 기준선 603) |
| `npm run build` → `npm run check:build` | 통과 (24 files, dev mock 제외) |
| `NODE_ENV=development VITE_USE_MOCK=true npm run build` → `npm run check:build` | 통과 |

첫 로딩 503 안내 수정 뒤(Windows, Node 26.13.1): `node --test --test-concurrency=1` 642 통과·실패 0, `npm run build` → `npm run check:build` 통과(25 files).
첫 로딩 503 화면 검증 뒤(같은 환경): `node --test --test-concurrency=1 "tests/**/*.test.mjs"` 647 통과·실패 0, PowerShell에서 `npm run build` → `npm run check:build` 통과(25 files).
Git Bash에서는 `npm run build`가 출력 없이 종료 코드 1을 냈으나 같은 셸의 `npx vite build`는 통과해 셸 환경 문제로 보고 따로 다루지 않았다.
기본 병렬 `npm test`는 641 통과·1 실패였다: 빌드를 실행하는 테스트 둘이 동시에 돌아 Vite의 "Found another Vite build process" 잠금으로 실패한다.
수정 전 `9c40ffa` 사본에서도 다른 빌드 테스트가 같은 이유로 실패해(636/637) 이 수정과 무관한 기존 경합이며, 이번에는 고치지 않았다.

**시간에 민감한 기존 테스트.** 전체 테스트를 동시에 두 벌 돌리면 `B`·`S`의 고정 대기(`delay(50)`, 재발급 제한 100ms)를 쓰는 사례가 간헐적으로 실패한다.
수정 전 `eb5ded5` 사본에서도 `B`의 같은 유형이 재현됐고, 수정본에서 고정 대기만 800ms로 늘린 인증 테스트는 4중 부하 24회 중 23회가 전부 통과했다
(나머지 1회의 실패 사례는 수정 전 사본에서도 실패). 부하 없는 단독 전체 실행에서도 한 번(`B` "표식 쓰기 실패") 실패한 적이 있다. 이번에는 고치지 않았다.

## 남은 조건

- 배포 HTTPS에서 만료 후 재전송, 두 탭 동시 만료, 503 유지, 타임아웃 재로그인, 다중 탭 로그아웃 확인 (Secure 쿠키, 운영 access 30분 포함).
- BE `3fb6d15`(2초 제한)의 실제 jar·Redis 중단·브라우저 확인은 로컬 HTTP에서 했다(위 "격리 실제 BE + Redis 중단 브라우저 확인"). 회전 이후 장애(중계 주입)와 수정한 첫 로딩 503 안내의 실제 BE·Redis 중단 확인은 FE `4175f2b`·BE `7f2bba7`로 로컬 HTTP에서 했다(위 "최신 dev 재검증"). 남은 것: 운영 env의 제한 시간 값, 배포 HTTPS.
- 다중 탭 안내 수정과 이 문서의 첫 판은 FE PR #34(head `e312629`)로 2026-12-04 10:35 KST `dev`에 병합됐다(병합 커밋 `60da7d6`). PR CI `build`와 병합 뒤 `dev` push의 Frontend CI(run 47244806744)가 통과했고, PR에 승인 리뷰 기록은 없다. `main`(`0f6e565`)에는 아직 없다.
- PR #34 뒤의 커밋 `7aac4f9`는 `tests/codelessUnauthorized.test.mjs`에 재발급 503 분류 테스트 4개를 더했다(problem+json `AUTH_STATE_UNAVAILABLE`만 세션 유지, `AUTH_REFRESH_OUTCOME_UNKNOWN`·problem이 아닌 code·code 없는 503은 회전 여부 불명확). 같은 커밋은 위 "재검증 시도"에 실제 BE·Redis 중단·브라우저 재검증을 시작하지 않은 사실을 기록했다. 이 커밋과 이후 문서 정정의 푸시·병합·CI 결과는 이 문서가 아니라 git·PR 기록으로 확인한다.
- 팀 확인: `AUTH_STATE_UNAVAILABLE`을 "회전 전" 보장으로 보는 것. BE `58fdcb9` 코드는 조회 실패와 회전 명령 뒤 실패(`AUTH_REFRESH_OUTCOME_UNKNOWN`)를 나눈다.
- 정책 미결(SCRUM-19·42 인수 기록의 W09 항목): 보호 요청의 코드 없는 401 뒤에도 세션을 로그인 상태로 유지한다.
- 확인하지 않음: Firefox·Safari, Web Locks 미지원 실제 브라우저, 실제 망 단절, 요청 중 탭 강제 종료, OAuth(보류).
