# agrihungry-front

AgriHungry 프론트엔드 (Vue 3 + JavaScript, Vite, Vue Router).

이 저장소는 SCRUM-17 기준 **공통 화면 기반**만 담고 있습니다. 기능군(A–E) 진입 라우트, 잘못된 경로 처리,
공통 로딩·빈 상태·오류 화면, 개발용 mock 진입점, 최소 CI가 포함되며 실제 기능·상세 디자인·HTTP 클라이언트(SCRUM-19)는 포함하지 않습니다.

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
| `npm run check:build` | `dist/` 검사: mock 코드·경로 미포함, API 기본 경로 적용, 비밀값 패턴 없음 |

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
| B 홈/가격 | `/`, `/prices` | 홈(기능군 링크 모음), 가격 임시 화면 |
| C 게시판 | `/board` | 임시 진입 화면 |
| D 프로필 | `/profile` | 임시 진입 화면 |
| E 알림 | `/notifications` | 임시 진입 화면 |
| 잘못된 경로 | 그 외 모든 경로 | 404 화면 + 홈으로 이동 |
| DEV | `/dev/mock-states` | 개발 mock 전용 (위 표 참고) |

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

## 재사용 구성 요소

- `src/components/common/LoadingState.vue` / `EmptyState.vue` / `ErrorState.vue` — 공통 상태 화면
- `src/components/common/AsyncContent.vue` — status에 따라 위 세 화면과 정상 slot을 전환
- `src/composables/useAsyncData.js` — `status`, `data`, `error`, `run`, `retry` 제공
- `src/config/env.js` — 공개 환경 변수 단일 진입점 (`env.apiBaseUrl`, `isMockEnabled`, `mockEntryPath`)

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

## CI

`.github/workflows/frontend-ci.yml` — `dev`/`main` 대상 PR과 `dev` push에서 Node 24로
`npm ci` → `npm run build` → `npm run check:build` → 같은 빌드·검사를 `NODE_ENV=development VITE_USE_MOCK=true`로
한 번 더(빌드 격리 회귀 검사) 실행합니다. 배포 구성은 포함하지 않습니다.

## 범위 밖 (후속 작업)

- HTTP 클라이언트, 페이지 번호·커서 처리, 401/403/404/503 매핑, 인증 refresh (SCRUM-19)
- 기능군별 실제 화면과 확정 디자인
