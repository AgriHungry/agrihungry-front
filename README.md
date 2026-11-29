# agrihungry-front

AgriHungry 프론트엔드 (Vue 3 + JavaScript, Vite, Vue Router).

- SCRUM-17: 기능군(A–E) 진입 라우트, 잘못된 경로 처리, 공통 로딩·빈 상태·오류 화면, 개발용 mock 진입점, 최소 CI
- SCRUM-60: 공통 HTTP 클라이언트, 페이지 번호·커서 목록 처리, 401/403/404/503 공통 상태 화면, 개발 전용 API mock 화면, 계약 회귀 테스트
- SCRUM-42: B1 홈·B2 가격 화면 (지역·품목·기간 선택, 최신 소매가, 기간 차트, 예측 없음 상태, 관련 글 2개) — 개발 mock 데이터 기준

실제 기능 화면·확정 디자인·인증 토큰/refresh(W09)는 포함하지 않습니다.

## 요구 사항

- Node.js 24 (`.nvmrc`), npm 10 이상
- Windows PowerShell에서 실행 정책 때문에 `npm`이 막히면 `npm.cmd`를 사용합니다. (예: `npm.cmd ci`)

## 빠른 시작

```sh
npm ci                     # package-lock.json 기준으로 설치
cp .env.example .env       # PowerShell: Copy-Item .env.example .env
npm run dev                # http://localhost:5173
```

| 스크립트 | 설명 |
| --- | --- |
| `npm run dev` | 개발 서버 (Vite) |
| `npm run build` | 프로덕션 빌드 → `dist/` |
| `npm run preview` | 빌드 결과물 미리보기 (http://localhost:4173) |
| `npm test` | 계약 회귀 테스트 (Node 내장 `node --test`, 추가 의존성 없음). Windows: `npm.cmd test` |
| `npm run check:build` | `dist/` 검사: mock 코드·경로 미포함, API 기본 경로 적용, 비밀값 패턴 없음. `-- --dist <dir>`로 다른 폴더 검사 |

## 환경 변수

`.env.example`을 복사해 `.env`를 만듭니다. `.env`/`.env.*`는 git에 올라가지 않습니다.
`VITE_` 값은 브라우저 번들에 그대로 노출되므로 **토큰·키 같은 비밀값을 넣지 않습니다.**

| 변수 | 기본값 | 설명 |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `/api/v1` | 백엔드 HTTP 기본 경로 (API 명세 v2) |
| `VITE_USE_MOCK` | `true` (예시) | 개발 mock 진입점 사용 여부. `.env`가 없으면 off |

mock 진입점(`/dev/mock-states`) 동작:

| 실행 방식 | `VITE_USE_MOCK` | mock 진입점 |
| --- | --- | --- |
| `npm run dev` | `true` | 열림, 상단 메뉴에 `DEV 상태 확인` 표시 |
| `npm run dev` | `false` 또는 미설정 | 404 화면 |
| `npm run build` / `preview` | 값과 무관 | 404 화면, 코드 자체가 번들에서 제거됨 (`check:build`로 확인) |

mock 진입점은 `import.meta.env.DEV`(NODE_ENV에 따라 바뀜)가 아니라 `vite.config.js`의 `command === 'serve'`에서 정한
컴파일 타임 상수 `__AGRIHUNGRY_DEV_SERVER__`로만 열립니다. 따라서 `NODE_ENV=development`로 빌드해도 포함되지 않습니다.

```powershell
# 회귀 확인 (CI의 Build isolation 단계와 동일)
$env:NODE_ENV='development'; $env:VITE_USE_MOCK='true'; npm.cmd run build; npm.cmd run check:build
Remove-Item Env:NODE_ENV, Env:VITE_USE_MOCK
```

현재 적용된 값은 모든 화면 하단(footer)에 `API 기본 경로 / 모드 / mock on|off`로 표시됩니다.
값을 바꾼 뒤에는 개발 서버를 재시작합니다. 셸 환경 변수가 `.env`보다 우선합니다.

```sh
VITE_USE_MOCK=false npm run dev                        # bash
$env:VITE_USE_MOCK='false'; npm.cmd run dev            # PowerShell
VITE_API_BASE_URL=/custom/api npm run build && VITE_API_BASE_URL=/custom/api npm run check:build
```

## 라우트

| 기능군 | 경로 | 화면 |
| --- | --- | --- |
| A 가입/로그인 | `/login`, `/signup` | 임시 진입 화면 |
| B 홈/가격 | `/`, `/prices` | B1 홈·B2 가격 (아래 "홈·가격 화면" 참고) |
| C 게시판 | `/board` | 임시 진입 화면 |
| D 프로필 | `/profile` | 임시 진입 화면 |
| E 알림 | `/notifications` | 임시 진입 화면 |
| 잘못된 경로 | 그 외 모든 경로 | 404 화면 + 홈으로 이동 |
| DEV | `/dev/mock-states`, `/dev/api-pages`, `/dev/api-cursor`, `/dev/api-errors` | 개발 mock 전용 (위 표 참고) |

접근성: `Tab` 첫 이동 시 `본문 바로가기` 링크, 현재 메뉴 `aria-current="page"`, 화면 이동 시 본문으로 포커스 이동과
`aria-live` 안내, 브라우저 탭 제목(`<화면> | AgriHungry`) 갱신.

## 공통 상태 화면 확인 (mock)

`npm run dev` + `VITE_USE_MOCK=true` 상태에서 확인합니다. 임시 데이터는 약 0.8초 지연 후 반환되며 실제 백엔드는 호출하지 않습니다.

| URL | 기대 흐름 |
| --- | --- |
| `http://localhost:5173/dev/mock-states?scenario=success` | 로딩 → 가격 표 4행 |
| `http://localhost:5173/dev/mock-states?scenario=empty` | 로딩 → 빈 상태 + `다시 불러오기` |
| `http://localhost:5173/dev/mock-states?scenario=error` | 로딩 → 오류(포커스가 `다시 시도`로 이동) → 재시도해도 오류 (시도 횟수 증가) |
| `http://localhost:5173/dev/mock-states?scenario=error-once` | 로딩 → 오류 → `다시 시도` → 로딩 → 가격 표 4행 |

화면의 `현재 상태:` 값(`loading` / `success` / `empty` / `error`)으로 상태 전환을 확인할 수 있습니다.
시나리오 칩을 누르거나 `현재 시나리오 다시 불러오기`로 반복 확인합니다.

## API 계약 확인 (mock, SCRUM-60)

`npm run dev` + `VITE_USE_MOCK=true`에서 확인합니다. 화면은 운영과 같은 `createHttpClient`를 쓰고 `fetch`만 개발 mock 서버
(`src/mocks/api/mockApiServer.js`, 약 0.6초 지연)로 바꿉니다. 각 화면 아래 **요청 기록**에 실제로 보낸 URL과 응답 상태가 표시됩니다.
요청 경로는 `VITE_API_BASE_URL`을 따릅니다 (예: `/review/api`로 실행하면 `GET /review/api/members/7/followers?...`).

### 번호 목록 — `/dev/api-pages` (게시글 P-1 · 댓글 R-1)

| URL / 조작 | 기대 결과 |
| --- | --- |
| `/dev/api-pages` | `GET …/posts?page=1&size=10` → 10건, totalElements 45, totalPages 5. `처음`·`이전` 비활성 |
| `다음` / `마지막` / `이전` / `처음` | page 2 → 5(5건, `다음`·`마지막` 비활성) → 4 → 1. 비활성 버튼은 요청하지 않음 |
| `/dev/api-pages?list=posts&page=99` | 200 + 빈 content → "이 페이지에는 항목이 없습니다"(마지막 5페이지 안내). `이전` → 5페이지 |
| `페이지` 입력 + `이동` | 1 이상의 정수만 요청 (`99`처럼 범위 밖이어도 요청 → 빈 페이지). `2abc`·`2.9`·`1e2`·`0`은 요청하지 않고 안내 문구 표시 |
| `/dev/api-pages?list=comments` | `GET …/posts/101/comments?page=1&size=5` → 5건, totalElements 7, totalPages 2 |
| `/dev/api-pages?list=posts&scenario=empty` | totalElements 0 · totalPages 0 → 빈 상태, 이동 버튼 모두 비활성 |
| `다음 요청 503` 후 이동 | 503 일시 장애 상태 → `다시 시도`로 같은 page 재요청 → 정상 |

### 커서 목록 — `/dev/api-cursor` (알림 N-1 · 팔로워 M-11)

| URL / 조작 | 기대 결과 |
| --- | --- |
| `/dev/api-cursor` | 첫 요청 `GET …/notifications?size=10` (**cursor 없음**) → 10건, nextCursor 문자열 |
| `더 보기` | 요청 기록의 `cursor=` 값이 화면의 직전 nextCursor와 **문자 그대로 같음** → 20건 → 23건, nextCursor `null` |
| 마지막 이후 | "마지막입니다 (nextCursor: null)" 표시, `더 보기` 없음, 추가 요청 없음 |
| `빠르게 두 번 더 보기` | 요청 1건만 기록, 항목 중복 없음 |
| `다음 요청 503` 후 `더 보기` | 기존 항목 유지 + 목록 아래 503 상태(포커스 `다시 시도`) → 재시도는 같은 cursor로 요청, 중복 없이 이어 붙음 |
| `모두 읽음 (N-4, 204)` | `POST …/notifications/read-all → 204`, "반환값: null" 안내 후 첫 페이지 다시 조회(모두 읽음 표시) |
| `/dev/api-cursor?list=followers&scenario=normal` | `GET …/members/7/followers?size=5` → 5 → 10 → 12건, 마지막 nextCursor `null` |
| `?list=followers&scenario=single` / `?list=notifications&scenario=empty` | 한 번의 요청으로 끝(nextCursor `null`) / 빈 상태 |
| 알림에서 `더 보기` 직후 `팔로워 12건` 탭 | 진행 중이던 알림 요청은 취소, 팔로워 목록에 알림이 섞이지 않음 |

팔로잉(M-10)은 API 명세에서 커서 적용이 가안이므로 같은 `useCursorList`를 재사용할 수 있게만 두고 테스트에서 mock으로 확인합니다.

### API 오류 상태 — `/dev/api-errors?case=…`

| case | 응답 (problem+json) | 화면 |
| --- | --- | --- |
| `401` | 401 `AUTH_UNAUTHORIZED` | "로그인이 필요합니다" + `로그인으로 이동`, 재시도 없음. 세션(mock): 재로그인 필요 (실제 처리는 W09) |
| `403` | 403 `AUTH_FORBIDDEN` | "권한이 없습니다" + `홈으로 이동`, 재시도 없음 |
| `404` | 404 `POST_NOT_FOUND` (`GET …/posts/9999`) | "요청한 정보를 찾을 수 없습니다" — 주소는 그대로, 라우트 404 화면과 별개 |
| `503` | 503 `AUTH_STATE_UNAVAILABLE` | "일시적으로 이용할 수 없습니다 … 로그인 상태는 그대로 유지됩니다" + `다시 시도`. 세션(mock): 유지 |
| `503-once` | 첫 요청만 503 | `다시 시도` → 정상 응답 |
| `network` / `html` | 연결 실패 / 비JSON 502 | "서버에 연결할 수 없습니다" / "문제가 발생했습니다", 모두 재시도 가능 |

mock 503의 `detail`에는 일부러 내부 정보(`mock-internal: redis …`)를 넣었습니다. 화면에는 표시되지 않아야 합니다.
라우트 404 비교: `/no-such-page` → 라우터 404 화면.

## 홈·가격 화면 (SCRUM-42, mock)

API 명세 v2 I-0~I-4·P-1 응답 모양(KAMIS 일별 **소매가**, `regionCode` 지역)에 맞춘 화면입니다. 실제 API 연결은 SCRUM-47(실측·관련 글),
예측 연결은 SCRUM-48에서 합니다. 지역 코드·품목·단위·가격은 모두 바뀔 수 있는 **표본 값**이며 화면에도 mock 표본임을 표시합니다.

| 실행 방식 | `/`, `/prices` |
| --- | --- |
| `npm run dev` + `VITE_USE_MOCK=true` | 개발 mock 가격 서버(`src/mocks/price/`)로 동작, 상단에 `[DEV] mock 시나리오` 선택 |
| mock 꺼짐 / `npm run build`·`preview` | "가격 정보는 아직 연결되지 않았습니다" 안내만 표시, API 요청 없음. mock 모듈은 번들에서 제거 (`check:build`) |

선택값은 주소에 남습니다 (`/prices?region=3211&item=1&period=3m`). 개발 시나리오는 `mock=` 값입니다.

| `mock=` | 확인할 상태 |
| --- | --- |
| `normal` (기본) | 일요일 휴장 구간은 회색 띠, 선을 잇지 않음. 포항(3711)은 지원하지만 미수집 → 빈 상태. 강릉(3214)에는 양파가 없어 양파 선택 중 강릉으로 바꾸면 배추로 바뀌고 안내 표시 |
| `missing` | 미거래·수집 실패·결측 섞임. 양파 최신 값 없음(결측), 무는 비교 가능한 이전 관측 없음 → "비교 불가" |
| `empty` | 모든 지역 미수집 (baseDate·collectedAt null, prices []), 관련 글 없음 |
| `error` / `error-once` | 가격 요청 실패 → `다시 시도` / 첫 요청만 실패 후 재시도 성공 |
| `slow` | 요청마다 지연이 달라 빠르게 바꾸면 늦은 응답이 도착 → 마지막 선택만 표시 |
| `prediction` | 예측 점선 (신뢰구간 없음). 그 외 시나리오는 "예측 정보 없음" |

차트 아래에 요약 문장과 `일별 가격 표 보기`(상태 포함 원래 값)가 있습니다. 값이 없는 날은 0으로 그리지 않고 null로 둡니다.
게시글 카드는 상세 화면이 아직 없어(SCRUM-31) 링크하지 않고 `/board`로만 연결합니다.

## 재사용 구성 요소

- `src/components/common/LoadingState.vue` / `EmptyState.vue` / `ErrorState.vue` — 공통 상태 화면
- `src/components/common/AsyncContent.vue` — status에 따라 위 세 화면과 정상 slot을 전환
- `src/composables/useAsyncData.js` — `status`, `data`, `error`, `run`, `retry` 제공
- `src/config/env.js` — 공개 환경 변수 단일 진입점 (`env.apiBaseUrl`, `isMockEnabled`, `mockEntryPath`)
- `src/api/httpClient.js` — `createHttpClient({ baseUrl, fetch, headers, credentials })`, `get/post/put/patch/delete`.
  headers는 표준 HeadersInit(Headers·튜플·객체)이며 이름 대소문자와 무관하게 요청 > 클라이언트 기본 > 내장 Accept 순으로 덮어씀
  (한 source 안의 중복 이름은 Headers 표준대로 ", "로 합쳐짐, 잘못된 이름은 TypeError로 거부).
  JSON 직접 반환, 204·빈 본문은 `null`, 오류는 `ApiError`(HTTP status, problem+json `code`·`errors` 보존),
  네트워크 오류는 `kind: 'network'`, 취소는 원래 `AbortError`. 상대·절대 기본 경로, `query`(null 생략·배열 반복), `signal` 지원
- `src/api/client.js` — `VITE_API_BASE_URL` 기본 클라이언트 (`apiClient`)
- `src/api/errorPresentation.js` — `describeApiError(error)`: 401/403/404/503 등 화면 분류·고정 문구·재시도 여부·세션 의미
- `src/components/common/ApiErrorState.vue` — API 오류 공통 상태 화면 (`AsyncContent`가 `ApiError`를 받으면 자동 사용)
- `src/api/pagination.js`, `src/composables/usePageList.js` — 1부터 시작하는 번호 목록 (처음/이전/다음/마지막, 범위 밖 빈 페이지).
  응답 검증: page 1~2147483647 정수(BE Integer), size 1~100, totalElements·totalPages 0 이상 정수. 화면 종료 시 진행 중 요청 무효화
- `src/composables/useCursorList.js` — 커서 목록 (첫 요청 cursor 생략, nextCursor 그대로 전달, null이면 중단, 중복 요청·목록 혼합 방지)

```vue
<script setup>
import AsyncContent from '@/components/common/AsyncContent.vue'
import { useAsyncData } from '@/composables/useAsyncData'
const { status, data, error, retry } = useAsyncData(() => fetchSomething())
</script>

<template>
  <AsyncContent :status="status" :data="data" :error="error" @retry="retry">
    <template #default="{ data }">…</template>
  </AsyncContent>
</template>
```

## 테스트

`npm test` (`tests/*.test.mjs`, Node 내장 테스트):

- `httpClient` — 기본 경로·절대 경로·query 인코딩, JSON/204/빈 본문, problem+json status·code·errors 보존, 비JSON·잘못된 오류 본문, 네트워크 오류, AbortSignal
- `errorPresentation` — mock problem+json으로 401/403/404/503 분류·재시도·세션 의미, 서버 detail 미노출
- `pagination` — 처음/이전/다음/마지막, 범위 밖 빈 content, 빈 목록, 실패 후 재시도, 빠른 연속 이동
- `cursorList` — 알림·팔로워 첫/다음/마지막/빈 목록, nextCursor 그대로 전달, 실패 페이지 재시도, 중복 조작, 목록 혼합 방지, 팔로잉 재사용
- `priceSeries` — 내림차순→오름차순, 값 없음 null 유지(0 금지), 값 없음·빠진 날짜에서 선 끊기, 상태별 개수, 비교 불가
- `priceExplorer` — 지역→카탈로그·개요→기간 가격·예측·관련 글, 사라진 품목 대체, 빠른 지역·기간 변경 시 늦은 응답 무시, 미수집·결측·오류 재시도·예측
- `buildIsolation` — `NODE_ENV=development VITE_USE_MOCK=true` 빌드 + `check:build` 통과, 누출된 표식이 있으면 `check:build`가 실패하는지

## CI

`.github/workflows/frontend-ci.yml` — `dev`/`main` 대상 PR과 `dev` push에서 Node 24로
`npm ci` → `npm test` → `npm run build` → `npm run check:build` → 같은 빌드·검사를 `NODE_ENV=development VITE_USE_MOCK=true`로
한 번 더(빌드 격리 회귀 검사) 실행합니다. 배포 구성은 포함하지 않습니다.

## 범위 밖 (후속 작업)

- 토큰 보관·`Authorization` 주입, `AUTH_TOKEN_EXPIRED` 재발급·원 요청 재전송, 로그인 상태 변경 (W09 SCRUM-23)
- 기능군별 실제 API 목록 화면과 확정 디자인
- 팔로잉(M-10) 커서 적용 확정 (API 명세 가안)
