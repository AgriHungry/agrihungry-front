# SCRUM-74 알림 SSE 수신·재연결·미읽음 재조회 (FE) 검증 기록

작성 2026-12-04. 공동 인수(SCRUM-51) 전 FE 단독 구현과 가짜 스트림 기반 테스트 기록이다. **실제 BE·브라우저·배포 환경 연동은 확인하지 않았다.**

> 후속 결과 (2026-12-23 기준): 위 문장과 4·5장은 2026-12-04 시점의 기록이며 그대로 둔다. 이후 공동 인수(SCRUM-51)는 2026-12-16에 완료됐다. 운영에서 연결 직후 신호·15초 heartbeat(12-04)와 재연결(12-05), 다른 계정의 댓글이 새로고침 없이 반영되는 것을 확인했고, 12-16 운영 브라우저에서 토큰 만료(스트림이 열린 지 1800.6초에 끊긴 뒤 재발급·재연결), 비밀번호 변경(기존 스트림이 2.6초 뒤 끊기고 새 토큰으로 재연결), 탈퇴(204와 같은 순간 종료, 재연결 없음)를 확인했다. 페이지를 반복해 옮길 때 스트림이 429를 받는 현상(12-07 운영·12-08 로컬 관찰, 12-16 재현되지 않음)은 알려진 한계로 받아들였다(429를 받으면 `Retry-After`를 지켜 다시 연결한다). 12-17 운영 통합 QA의 6-21은 알림 화면을 열어 둔 채 새 알림이 새로고침 없이 보임을 확인했다. 12-21 부하 시험은 SSE 연결 유지·수락만 보고 이벤트 수신은 확인하지 못했고, 끊긴 연결이 다음 heartbeat 쓰기에서야 정리되는 문제는 SCRUM-163으로 남아 있다. 이 문서가 따른 BE 계약(`docs/db/notification.md` §8)의 값(회원당 5, 인스턴스당 200, 15초 heartbeat)은 BE README 7.2에 현재 값으로 적혀 있다. [Jira SCRUM-51](https://rhrudals312.atlassian.net/browse/SCRUM-51) · [Notion 51 통합 QA 점검표](https://app.notion.com/p/439790e5641881cd9883d81161428668)

## 1. 따른 BE 계약

`agrihungry-back-spring` `origin/dev` `321535294494f60b7b12b6c617e11f140b071be2`를 읽기 전용으로 확인했다(SSE 코드의 마지막 변경 `a05c877`, SCRUM-73).

- `docs/db/notification.md` §8 (SCRUM-73 **가안**)
- `src/main/java/com/agrihungry/notification/controller/NotificationStreamController.java`
- `src/main/java/com/agrihungry/notification/stream/{NotificationStreams,NotificationStreamProperties,NotificationsStored}.java`
- `src/main/java/com/agrihungry/auth/security/BearerAuthenticationFilter.java`, `auth/service/AccessAuthenticator.java`, `auth/config/SecurityConfig.java`(CORS)
- `src/test/java/com/agrihungry/notification/stream/{SseTestClient,NotificationStreamHttpIntegrationTest,NotificationStreamProxyIntegrationTest,NotificationStreamShutdownIntegrationTest}.java`
- `src/main/resources/application.yml`에는 `app.notification.stream` 항목이 없어 `NotificationStreamProperties`의 기본값이 적용된다.

| 항목 | 계약 |
| --- | --- |
| 요청 | `GET /api/v1/notifications/stream`, `Authorization: Bearer`, `Accept: text/event-stream`. 쿼리 자격 증명 없음 |
| 이벤트 | `event: notification-change` / `data: {}` 한 종류, `id` 없음. 연결 직후 한 번 + 본인 알림 커밋 뒤. 재전송 없음 |
| heartbeat | 약 15초 동안 쓴 것이 없으면 comment `:hb`. 45초 넘게 없으면 다시 연결 권장 |
| 서버가 닫는 때 | access 만료(약 1초), 로그아웃·세션 소멸·회원 비활성·비밀번호 변경(약 6초 이내), 저장소 오류·확인 지연, 애플리케이션 종료. 별도 이벤트 없이 스트림 종료 |
| 열기 실패 | 401 `AUTH_TOKEN_EXPIRED`·`AUTH_UNAUTHORIZED`, 503 `AUTH_STATE_UNAVAILABLE`, 429 `TOO_MANY_REQUESTS` + `Retry-After`(CORS 노출) |
| 상한 | 회원당 5, 인스턴스당 200. 단일 BE 인스턴스 전제 |

FE에서 구현할 수 없거나 서로 어긋나는 부분은 발견하지 못했다.

## 2. 구현한 동작

파일: `src/features/notifications/notificationStream.js`(해석기·연결 관리), `notificationStore.js`, `appNotifications.js`, `src/config/env.js`.
SCRUM-74 당시 새 런타임 의존성은 없었고, SCRUM-95에서 전송을 Axios로 옮겼다.

| 항목 | 동작 |
| --- | --- |
| 전송 방식 | Axios `responseType: 'stream'`(fetch 어댑터) + `ReadableStream`. 앱 클라이언트(`apiClient`)의 인증 인터셉터를 그대로 써서 토큰은 헤더로만 가고 URL에 넣지 않는다 |
| 연결 조건 | 로그인 상태(`authenticated`이고 로그인 진행 중이 아님)에서만. 앱 화면과 무관하게 탭마다 하나 |
| "연결됨" 판정 | 200 `text/event-stream`에서 **첫 신호를 받은 때**. BE가 연결 직후 신호를 보내므로 정상이면 바로 성립하고, 헤더만 통과하고 본문이 버퍼링되면 폴링이 계속된다 |
| 폴링 전환 | 연결됨 → `setUnreadPolling(false)`. 끊김 → `setUnreadPolling(true)`(끊긴 때부터 60초 뒤 첫 N-2). 재연결 시도가 반복돼도 폴링 예약은 밀리지 않는다 |
| 신호 처리 | N-2 재조회. 알림 화면의 목록이 첫 페이지뿐이면 N-1 첫 페이지도 재조회. `data`는 읽지 않고 수를 직접 바꾸지 않는다 |
| 재연결 후 보정 | 연결 직후 신호가 재조회를 한 번 일으킨다(별도의 두 번째 호출은 하지 않음) |
| 연결 중 N-2 실패 | 신호가 다시 오지 않을 수 있어 성공할 때까지만 폴링 주기(60초)로 다시 조회 |
| 끊김 감지 | 스트림 종료, 본문 오류, 45초 동안 바이트 없음(응답 헤더 대기 포함) |
| 백오프 | `d = min(30초, 1초 × 2^n)`, 대기 시간은 `[d/2, d]`(지터). 10초 이상 유지된 연결 뒤에는 처음부터. 429는 `Retry-After`(최대 5분)보다 일찍 보내지 않음 |
| 401 `AUTH_TOKEN_EXPIRED` | 인증 인터셉터(`authInterceptors.js`): 공통 재발급 1회 → 새 토큰으로 1회 재전송 |
| 재발급 실패 | 401 계열이면 세션 계층이 세션을 끝내고 스트림을 정리한다. 503이면 세션을 유지하고 백오프로 다시 시도 |
| 그 밖의 401·403 | 재연결을 멈추고 폴링만 한다(재발급 뒤에도 401, code 없는 401 포함). access token이 새로 바뀌면(재발급·비밀번호 변경) 한 번 다시 시작 |
| 그 밖의 실패 | 503·5xx·네트워크·404·SSE가 아닌 200은 백오프(상한 30초)로 계속 시도 |
| 정리 | 로그아웃·세션 만료·다른 탭의 종료·계정 교체(로그인 시작)·`dispose()`에서 요청 취소, 본문 읽기 중단, 재연결·유휴 타이머 제거 |
| 끄기 | `VITE_NOTIFICATION_STREAM=off`면 폴링만(기본은 켬). 개발 mock 모드(`npm run dev` + `VITE_USE_MOCK=true`)는 mock에 스트림이 없어 값과 무관하게 폴링만 |

### 알려진 제한

- **탭마다 연결**: 탭 사이 공유·리더 선출이 없다. 로그인된 탭 N개면 스트림 N개이고, BE 회원당 상한(5)을 넘는 탭은 429를 받아 백오프로 재시도하며 그동안 폴링한다. 백그라운드 탭도 연결한다.
- **HTTP/1.1의 origin당 연결 수**(보통 6): HTTP/1.1(로컬 개발 서버·프록시 등)에서는 열린 스트림이 연결을 하나씩 계속 차지해, 탭이 여러 개면 다른 API 요청이 대기할 수 있다. HTTP/2 배포에서의 동작은 확인하지 않았다.
- '더 보기'로 2쪽 이상 받은 목록(또는 받는 중)은 신호가 와도 다시 받지 않는다. 배지는 갱신되고 목록은 화면에 다시 들어오면 새로 받는다.
- 첫 페이지만 보는 목록은 신호(재연결 직후 포함)마다 첫 페이지로 다시 받는다.
- 숨은 탭에서는 브라우저가 타이머를 늦춰 유휴 감지·재연결이 늦어질 수 있다. `online`·`visibilitychange`에 따른 즉시 재연결은 없어, 네트워크 복구 뒤 최대 30초(백오프 상한) 기다릴 수 있다.
- 백오프·유휴·안정 시간 수치는 FE가 정한 값이며 팀 확정값이 아니다. 35 API v2 §6의 "연속 3회 실패 후 폴링"(W37 가안) 대신, 연결돼 있지 않으면 폴링을 켜 둔다.

## 3. 테스트와 결과

실행 환경: Windows 10, Node v26.13.1(`.nvmrc`는 24). 가짜 타이머와 가짜 스트림(`ReadableStream`)을 사용했다.

| 파일 | 건수 | 내용 |
| --- | --- | --- |
| `tests/notificationStream.test.mjs` SSE 해석 | 5 | BE 프레임, heartbeat 무시, 모든 분할 위치의 청크 경계(LF·CRLF·CR), 불완전 블록·과대 줄, 백오프 범위, 요청 형태(URL에 토큰 없음) |
| 같은 파일, 연결·재연결 | 17 | 첫 신호 전 미연결, UTF-8 바이트 중간 분할, 지수 백오프·상한, 안정 연결 뒤 초기화, 45초 유휴·헤더 대기, 503·502·404·HTML 200·429, 401·403 중단, `stop()` 정리·늦은 응답 |
| 같은 파일, 알림 상태 | 14 | 로그인 상태에서만 연결, 신호→N-2·N-1, 연결 중 폴링 끔/끊김 중 켬/재연결 후 재조회, 연결 중 N-2 실패, 로그아웃·계정 교체·dispose 정리(열린 연결·대기 타이머), 토큰 변경 시에만 재시작 |
| 같은 파일, 실제 `session.js`·`authInterceptors` | 6 | 만료 401→재발급 1회→재시도, 재발급 401 중단, 재발급 503 재시도, `AUTH_UNAUTHORIZED` 재발급 없음, 재발급 뒤 401 반복 없음, 로그아웃 정리 (서버·Web Locks·저장소는 대역) |
| `tests/notificationStreamWiring.test.mjs` | 3 | 앱 연결 설정: 기본 연결 / `VITE_NOTIFICATION_STREAM=off` / mock 모드 |

| 명령 | 결과 |
| --- | --- |
| `node --test --test-concurrency=1 "tests/**/*.test.mjs"` | 692건 통과, 실패 0, 건너뜀 0 |
| `node --test "tests/**/*.test.mjs"` (`npm test`와 같은 명령, 병렬) | 692건 중 691 통과, 1 실패: `tests/signupDocuments.test.mjs` "설정이 없으면(off) 빌드된다" — `Found another Vite build process`(병렬 테스트의 `vite build` 잠금 충돌). 이 변경 전 기준선에서도 647건 중 같은 1건이 실패했다 |
| `npm run build` | 성공 |
| `npm run check:build` | PASS (25 files) |
| `NODE_ENV=development VITE_USE_MOCK=true`로 `build` + `check:build` | 성공, PASS (25 files) |

lint·format 스크립트는 저장소에 없다.

## 4. 미검증

- **실제 BE 연동(브라우저)**: 신호 수신, 만료·로그아웃·비밀번호 변경·BE 재시작 때의 종료와 재연결, 429. Docker·BE를 띄우지 않았다.
- **실제 브라우저의 네트워크 단절·절전 복귀**: 가짜 스트림의 오류·무응답으로만 확인했다.
- **배포 HTTPS·프록시**: 응답 버퍼링·압축, 유휴 타임아웃, TLS·HTTP/2, 교차 출처(CORS preflight), Vite 개발 프록시를 통한 스트리밍.
- **다중 탭**: 탭별 연결 수, 회원당 상한 초과, HTTP/1.1 연결 고갈.
- 부하, 모바일 네트워크, Node 24(CI)에서의 실행.

## 5. SCRUM-51 공동 인수에서 확인할 순서 (제안)

1. 로컬 BE + `VITE_USE_MOCK=false` + `AGRIHUNGRY_DEV_API_PROXY_TARGET`로 로그인 → 네트워크 탭에서 스트림 200과 신호 뒤 N-2 확인, 60초 폴링이 없는지 확인.
2. 다른 계정의 팔로우·댓글 → 배지 갱신.
3. BE 중지·재시작 → 폴링 전환, 재연결, 재조회.
4. access 만료·로그아웃·다른 탭 로그아웃 → 스트림 종료, 재발급 횟수.
5. 배포 도메인에서 15초 heartbeat가 지연 없이 도착하는지, 탭 6개 이상에서의 동작.
