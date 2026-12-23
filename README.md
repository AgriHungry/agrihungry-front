# agrihungry-front

AgriHungry 프론트엔드 (Vue 3 + JavaScript, Vite, Vue Router, Pinia, Axios). 운영 주소는 `https://app.agrimate.site`(Vercel)이고 API는 `https://api.agrimate.site`(BE 저장소 agrihungry-back-spring)다.

처음 만든 범위(이후 SCRUM에서 아래 각 절의 화면과 실제 BE 연동이 더해졌다):

- SCRUM-17: 기능군(A–E) 진입 라우트, 잘못된 경로 처리, 공통 로딩·빈 상태·오류 화면, 개발용 mock 진입점, 최소 CI
- SCRUM-60: 공통 HTTP 클라이언트, 페이지 번호·커서 목록 처리, 401/403/404/503 공통 상태 화면, 개발 전용 API mock 화면, 계약 회귀 테스트
- SCRUM-23 (FE, mock 기준): 회원가입·로그인 화면, access token 메모리 보관, 공통 재발급·원 요청 1회 재전송, 탭 간 재발급·로그아웃 직렬화, 개발 전용 인증 mock
- SCRUM-42: B1 홈·B2 가격 화면 (지역·품목·기간 선택, 최신 소매가, 기간 차트, 예측 없음 상태, 관련 글 2개) — 개발 mock 데이터 기준

현재는 위에 더해 실제 BE 연동(인증·가격·예측·게시판·프로필·팔로우·알림 SSE), 소셜 로그인·비밀번호 재설정·탈퇴, 챌린지, 출하 지켜보기, AI 농사 도우미, 유료 구독(agrimate 플러스)과 디자인 v5.1 화면이 있다. 기능 스위치(`VITE_AI_CHAT`·`VITE_CHALLENGE`·`VITE_SHIPMENT_WATCH`·`VITE_SUBSCRIPTION`)의 코드 기본값은 꺼짐이고, 운영 빌드는 Vercel 환경 변수로 켠다. 인증은 아래 [인증 (SCRUM-23)](#인증-scrum-23) 참고.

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
| `VITE_PRICE_API` | 비어 있음(꺼짐) | `live`이면 홈·가격 화면이 실제 가격·관련 글 API(I-0~I-4, P-1)를 호출 (SCRUM-47). 개발 서버에서 `VITE_USE_MOCK=true`이면 mock이 우선 |
| `VITE_NOTIFICATION_STREAM` | 비어 있음(켜짐) | 알림 SSE(N-5, SCRUM-74). `off`면 연결하지 않고 미읽음 수 폴링만. 개발 서버에서 `VITE_USE_MOCK=true`이면 연결하지 않음. [알림 SSE](docs/scrum74-notification-sse.md) |
| `VITE_OAUTH_PROVIDERS` | 비어 있음(버튼 없음) | 로그인 화면의 소셜 로그인 버튼 (SCRUM-28). `google`, `naver`를 쉼표로. [소셜 로그인과 콜백](docs/scrum28-oauth-callback.md) |
| `VITE_SOCIAL_WITHDRAWAL` | 비어 있음(꺼짐) | 비밀번호 없는 소셜 계정(google·naver)의 탈퇴 (SCRUM-28, M-15~M-18 → M-6). `true`일 때만 켜지고 복귀 경로 `/auth/oauth/reauth`가 등록됨. **운영에서 켜려면 BE 조건이 먼저**입니다(조건은 `.env.example`의 `VITE_SOCIAL_WITHDRAWAL` 주석). 아래 "회원 탈퇴" |
| `VITE_PASSWORD_RESET` | 비어 있음(켜짐) | 비밀번호 찾기·재설정 화면(`/password-reset`, A-10~A-12)과 로그인 화면의 링크 (SCRUM-28). **기본 켜짐**이고 `false`일 때만 꺼짐(대소문자·앞뒤 공백은 무시, `true`·`1`·`yes`·오타 등 그 밖의 값은 모두 켜짐). 운영 BE의 메일 발송은 켜져 있습니다(2026-12-04부터). 가입 문서 v1의 "재설정 기능은 현재 제공하지 않습니다" 문장은 v1에 그대로 두고 v2(SCRUM-141)에서 바로잡았습니다. 아래 "비밀번호 찾기·재설정" |
| `VITE_AI_CHAT` | 비어 있음(꺼짐) | AI 농사 도우미 화면 (SCRUM-109, AI-1~AI-3). 값이 `true`인 경우에만 켜짐. 꺼져 있으면 진입 버튼이 없고 `/ai`는 404 화면. 아래 "AI 농사 도우미" |
| `VITE_CHALLENGE` | 비어 있음(꺼짐) | 챌린지 메뉴·화면 (SCRUM-113·114, CH-1~CH-11). 값이 `true`인 경우에만 켜짐: 주요 메뉴 다섯 번째에 챌린지가 생기고 `/challenges`·`/challenges/new`·`/challenges/:challengeId`가 등록되며 홈에 "진행 중인 내 챌린지" 카드가 생김. 꺼져 있으면 주요 메뉴는 4개이고 세 경로는 404 화면, 홈 카드도 없음. 알림은 스위치와 무관하게 헤더 프로필 메뉴에 있음. 아래 "챌린지" |
| `VITE_SHIPMENT_WATCH` | 비어 있음(꺼짐) | 출하 전 시세 지켜보기 (SCRUM-119, WG-1~WG-8). 값이 `true`인 경우에만 켜짐: `/watch`·`/watch/:groupId`가 등록되고(회원 전용), 헤더 프로필 메뉴에 "출하 지켜보기", 가격 화면에 "출하 지켜보기에 담기" 버튼이 생김. 꺼져 있으면 두 경로는 404 화면이고 진입 버튼도 없음. 작물 추가의 지역·품목 선택은 가격 카탈로그를 쓰므로 실제 BE에서는 `VITE_PRICE_API=live`도 필요. 아래 "출하 지켜보기" |
| `VITE_SUBSCRIPTION` | 비어 있음(꺼짐) | 유료 구독 agrimate 플러스 화면 (SCRUM-130). 값이 `true`인 경우에만 켜짐. 꺼져 있으면 구독 경로는 404 화면이고 진입점·안내·등급 표시가 없음. 아래 "유료 구독" |
| `VITE_TOSS_CLIENT_KEY` | 비어 있음 | 토스페이먼츠 **API 개별 연동 테스트 클라이언트 키**(`test_ck_…`)만. 다른 값이면 구독 시작·카드 변경을 막고 안내. 비어 있으면 개발 서버는 가짜 카드 등록, 빌드는 "준비 중". 비밀 키는 넣지 않음 |
| `VITE_SIGNUP_EFFECTIVE_DATE` | 비어 있음(시행 전) | 가입 문서 v1을 공개 배포한 KST 날짜 (SCRUM-21). 잘못된 값·원문 작성일 이전은 빌드 실패 |
| `VITE_SIGNUP_EFFECTIVE_DATE_V2` | 비어 있음(시행 전) | 가입 문서 v2를 공개 배포한 KST 날짜 (SCRUM-141). 규칙은 v1과 같음. 가입 화면은 버전·URL 변수를 v2로 바꾸기 전까지 그대로 |
| `VITE_SIGNUP_EFFECTIVE_DATE_V3` | 비어 있음(시행 전) | 가입 문서 v3를 공개 배포한 KST 날짜 (SCRUM-144). 규칙은 v1과 같음. 가입 화면은 버전·URL 변수를 v3로 바꾸기 전까지 그대로 |
| `VITE_SIGNUP_DOCUMENT_VERSION`, `VITE_SIGNUP_TERMS_URL`, `VITE_SIGNUP_PRIVACY_URL` | 비어 있음(꺼짐) | 가입 문서 버전 기록 연결 (SCRUM-21). 셋 다 설정해야 켜지고 일부·위험한 URL, 시행일이 없거나 시행일 전인 저장소 문서는 빌드 실패. BE 확인·설정 뒤에만 설정. [가입 문서 동의 연결](docs/signup-document-consent.md) |
| `AGRIHUNGRY_DEV_API_PROXY_TARGET` | 비어 있음(꺼짐) | 개발 서버 전용 `/api` 프록시 대상 로컬 BE origin. `VITE_` 값이 아니라 번들에 들어가지 않음 (아래 "로컬 BE 연결") |
| `AGRIHUNGRY_DEV_SYNTHETIC_PRICE` | 비어 있음(꺼짐) | 개발 서버 전용 합성 가격 시연(SCRUM-77). `true`는 `VITE_PRICE_API=live`·mock off·로컬 프록시와 함께만 허용. `build`·`preview`는 읽지 않음. [합성 가격의 로컬 시연](docs/synthetic-price-local-demo.md) |

mock 진입점(`/dev/mock-states`) 동작:

| 실행 방식 | `VITE_USE_MOCK` | mock 진입점 |
| --- | --- | --- |
| `npm run dev` | `true` | 열림, 하단 개발 진단 푸터에 `DEV 상태 확인` 링크 표시(메뉴 줄 밖) |
| `npm run dev` | `false` 또는 미설정 | 404 화면 |
| `npm run build` / `preview` | 값과 무관 | 404 화면, 코드 자체가 번들에서 제거됨 (`check:build`로 확인) |

mock 진입점은 `import.meta.env.DEV`(NODE_ENV에 따라 바뀜)가 아니라 `vite.config.js`의 `command === 'serve'`에서 정한
컴파일 타임 상수 `__AGRIHUNGRY_DEV_SERVER__`로만 열립니다. 따라서 `NODE_ENV=development`로 빌드해도 포함되지 않습니다.

```powershell
# 회귀 확인 (CI의 Build isolation 단계와 동일)
$env:NODE_ENV='development'; $env:VITE_USE_MOCK='true'; npm.cmd run build; npm.cmd run check:build
Remove-Item Env:NODE_ENV, Env:VITE_USE_MOCK
```

현재 적용된 값은 개발 서버(`npm run dev`)에서만 모든 화면 하단(footer)에 `API 기본 경로 / 모드 / mock on|off`로 표시됩니다. 빌드 결과물(`build`/`preview`)에서는 footer 자체를 그리지 않습니다.
값을 바꾼 뒤에는 개발 서버를 재시작합니다. 셸 환경 변수가 `.env`보다 우선합니다.

```sh
VITE_USE_MOCK=false npm run dev                        # bash
$env:VITE_USE_MOCK='false'; npm.cmd run dev            # PowerShell
VITE_API_BASE_URL=/custom/api npm run build && VITE_API_BASE_URL=/custom/api npm run check:build
```

## 로컬 BE 연결 (개발 프록시, SCRUM-76, 선택)

기본 `VITE_API_BASE_URL=/api/v1`은 상대 경로라 프록시가 없으면 개발 서버가 `/api/v1/...` 요청에 SPA HTML을 돌려줍니다
(`httpClient`는 `ApiError` `kind: 'parse'`). 로컬 BE에 붙일 때만 `AGRIHUNGRY_DEV_API_PROXY_TARGET`을 켭니다. **기본은 꺼짐**입니다.

```powershell
# BE가 http://localhost:8080 에서 실행 중일 때 (mock은 반드시 끔)
$env:VITE_USE_MOCK='false'; $env:AGRIHUNGRY_DEV_API_PROXY_TARGET='http://localhost:8080'; npm.cmd run dev
Remove-Item Env:VITE_USE_MOCK, Env:AGRIHUNGRY_DEV_API_PROXY_TARGET
```

```sh
VITE_USE_MOCK=false AGRIHUNGRY_DEV_API_PROXY_TARGET=http://localhost:8080 npm run dev   # bash
```

`.env.local`에 `VITE_USE_MOCK=false`와 `AGRIHUNGRY_DEV_API_PROXY_TARGET=http://localhost:8080`을 적어도 됩니다(git 제외 파일).
시작 로그에 `[dev api proxy] /api/* -> http://localhost:8080`이 보이면 켜진 것입니다.

| 항목 | 동작 |
| --- | --- |
| 전달 범위 | `/api`, `/api/...`, `/api?...`만 BE로 전달. `/`, `/prices`, `/apiary`, `/__mock-auth` 등은 Vite가 처리 |
| 헤더 | `Host`는 FE origin 유지(`changeOrigin: false`), `X-Forwarded-Host/Proto/For` 추가. 요청 `Cookie`·`Origin`과 응답 `Set-Cookie`는 그대로 전달 → refresh 쿠키가 FE origin에 붙음, CORS 불필요 |
| 허용 대상 | `http`/`https` + loopback(`localhost`, `127.0.0.0/8`, `[::1]`)의 origin만. 경로·query·fragment·계정 정보(`user:pw@`)가 있으면 개발 서버가 시작되지 않음. 오류 메시지에 입력 원문을 출력하지 않음 |
| BE가 꺼져 있을 때 | `/api` 요청은 502 (SPA HTML로 숨지 않음) |
| `VITE_USE_MOCK=true`와 함께 | **거부**: 개발 서버가 오류로 시작되지 않음. 인증 mock은 일부 `/api/v1` 경로만 응답하고 나머지를 다음 미들웨어로 넘기므로, 같이 켜면 mock 응답과 BE 응답이 섞임. mock 확인은 대상을 비우고, BE 확인은 mock을 끔 |
| `VITE_API_BASE_URL` | 상대 경로이고 `/api` 아래일 때만 허용. 절대 URL(브라우저가 BE를 직접 호출)이나 `/custom/api`처럼 `/api` 밖이면 거부 |
| `npm run build` / `preview` | 값을 읽지 않음. 프록시 없음, 대상 주소는 번들에 없음 (`check:build`가 확인) |

다른 포트로 띄우면(예: 기존 5173을 그대로 두고 `-- --port 5174 --strictPort`) 그 포트가 브라우저 origin이므로
BE의 `CORS_ALLOWED_ORIGINS`·Origin 검사 허용값·OAuth 콜백 등록값도 같은 포트로 맞춰야 합니다.
스테이징·원격 BE는 이 프록시 대상이 아닙니다(리버스 프록시 구성, 루트 문서 SCRUM-76 §4).

**현재 상태 (2026-12-01)**: BE `origin/dev` `7c86aba`에는 A-1~A-6(가입·로그인·refresh·로그아웃)과 Origin 검사·CORS·refresh 쿠키 설정이 있고,
OAuth(A-7/A-8)와 M-1은 아직 없습니다. 이 프록시 경유로 로컬 HTTP(`localhost`, `Secure` 없음) 실제 BE와 가입·로그인·refresh·로그아웃·다중 탭 흐름을
격리 환경에서 확인했습니다(SCRUM-23 브라우저 점검). HTTPS·`Secure` 쿠키·운영 도메인·배포 호스트에서는 확인하지 않았습니다(SCRUM-52/76, 15 D26·D28 미정).
배포 환경에는 이 개발 프록시가 없으므로 `/api/v1` 상대 경로를 쓰려면 배포 호스트에서 같은 origin으로 BE에 전달하는 구성이 따로 필요합니다.

> 후속 결과 (2026-12-23 기준): 위 "현재 상태"는 2026-12-01 기록이다. 이후 BE에 OAuth(A-7/A-8)와 M-1 이하 API가 구현됐고, 운영은 HTTPS의 `app.agrimate.site`(FE)와 `api.agrimate.site`(BE)에서 가동 중이다. 운영 HTTPS에서 가입·로그인·새로고침 유지·로그아웃·비밀번호 재설정은 2026-12-17~18 통합 QA로 확인했다. [인증 인수 근거의 후속 메모](docs/scrum23-auth-acceptance.md) · [Notion 51 통합 QA 점검표](https://app.notion.com/p/439790e5641881cd9883d81161428668)

## Vercel 배포 설정 (SCRUM-76)

> 후속 결과 (2026-12-23 기준): 이 절의 "배포 미검증"·"도메인 미확정"은 2026-12-01~06 작성 시점의 표현이다. 현재 `app.agrimate.site`는 Vercel에 배포돼 있고 API는 `https://api.agrimate.site`(EC2, Caddy)다([BE README 6장](https://github.com/AgriHungry/agrihungry-back-spring#6-시스템-아키텍처)). 2026-12-23 공개 응답에서 `/`·`/login` 직접 접근은 200 HTML, `/api/v1/prices`는 FE 도메인에서 Vercel 404(아래 "미설정이면" 설명과 같음), `https://www.agrimate.site/prices?x=1`은 308로 `https://app.agrimate.site/prices?x=1`에 넘어가는 것을 확인했다. Preview(`*.vercel.app`) 정책·Framework Preset·TLS·DNS 설정 값은 확인하지 않았다.

**대표 주소는 `https://app.agrimate.site`입니다.** `www.agrimate.site`와 루트 `agrimate.site`는 `vercel.json` `redirects`(호스트 조건, 308)로 같은 경로·쿼리를 `app`으로 넘깁니다. BE CORS가 `app` Origin만 허용하기 때문입니다(SCRUM-88, 배포 뒤 확인은 위 후속 결과, 테스트: `tests/vercelHostRedirect.test.mjs`).

`vercel.json`은 history 라우터의 직접 접근·새로고침용 SPA fallback 한 개와 위 호스트 넘김 한 개만 둡니다. 도메인·BE 주소·Secrets·빌드 설정은 넣지 않습니다.
근거: Vercel은 Vite SPA의 deep link가 기본으로 동작하지 않아 `rewrites`로 `/index.html`에 보내라고 안내하고
([Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite)), rewrite보다 빌드 산출물 파일이 먼저 응답합니다
("precedence is given to the filesystem prior to rewrites being applied", [vercel.json rewrites](https://vercel.com/docs/project-configuration/vercel-json#rewrites)).
공식 예시(`/(.*)`)는 `/api/...`·없는 자산까지 `index.html` 200으로 돌려주므로 아래처럼 범위를 좁혔습니다.

| 요청 | 처리 |
| --- | --- |
| 산출물에 있는 파일 (`/assets/*.js`, `/favicon.png`) | 그 파일 |
| `/`, `/login`, `/prices/`, `/apiary`, 라우터에 없는 `/nope` | `index.html` 200 → 라우터가 화면 또는 NotFound 화면을 그림 (없는 화면도 HTTP는 200) |
| `/api`, `/api/...` | fallback 안 함 → 404 |
| `/assets/...` 중 없는 파일, 마지막 경로 조각에 `.`이 있는 경로 (`/favicon.ico`, `/x.js`) | fallback 안 함 → 404 |

새 화면 경로가 `/api`·`/assets/`로 시작하거나 마지막 조각에 `.`을 넣으면 fallback을 받지 못합니다. `npm run check:build`가
라우터의 모든 정적 `path`, 위 404 경로, 산출물 파일을 이 규칙에 대입해 어긋나면 실패합니다(테스트: `tests/vercelSpaRouting.test.mjs`).

**API 주소 (`VITE_API_BASE_URL`)**: 빌드 시 번들에 들어가는 값이라 Vercel 프로젝트의 Environment Variables(Production·Preview)에
등록하고 값을 바꾸면 재배포해야 합니다(41-7). 별도 API 하위 도메인을 쓰면 `https://api.<도메인>/api/v1` 형태의 절대 URL을 넣습니다(운영의 API 도메인은 `api.agrimate.site`).

- **미설정이면** 기본 `/api/v1`(상대)로 FE 자신의 도메인에 요청합니다. 이 설정은 `/api`를 BE로 전달하지 않으므로(같은 origin 전달 규칙 없음)
  응답은 Vercel 404이고, `httpClient`는 `ApiError` `kind: 'http'`, `status: 404`(Problem Details 아님)로 처리합니다. 화면은 열리지만
  가입·로그인·refresh, `VITE_PRICE_API=live`의 가격 요청은 모두 실패합니다. Vercel 404 본문 형식은 확인하지 않았습니다.
- **절대 URL이면** 브라우저가 BE를 교차 origin으로 호출합니다. BE `CORS_ALLOWED_ORIGINS`·Origin 검사에 FE origin이 정확히 있어야 하고,
  refresh 쿠키(`SameSite=Lax`)는 FE와 API가 같은 사이트(같은 등록 도메인의 하위 도메인)일 때만 요청에 붙습니다.
  `*.vercel.app` Preview 주소와 커스텀 API 도메인은 다른 사이트라 Preview에서는 refresh가 동작하지 않으며, Preview URL은 배포마다 바뀌어
  정확 일치 Origin 목록과도 맞지 않습니다(15 D26·D28, 41-7 미결).

**확인하지 않은 것**(작성 시점 기준. 프로젝트 연결·배포 주소·API origin은 위 후속 결과로 확인됨): Vercel 프로젝트 연결 여부, Framework Preset·Build Command·Output Directory(`npm run build` → `dist/`를 가정),
실제 Vercel의 rewrite·404 응답, 배포 주소·Preview 정책·API origin·TLS·DNS. 로컬 판정은 Vercel 공식 문서의 순서(파일 → rewrite → 404)와
Vercel CLI 변환 라이브러리 `@vercel/routing-utils` 6.6.1이 이 `source`를 `^(?:<source>)$` 정규식으로 바꾸는 것을 저장소 밖에서 대조한 근사입니다.
같은 라이브러리에서 `\.` 같은 백슬래시 이스케이프는 변환 중 사라져 의미가 바뀌므로 `source`에는 `[.]`처럼 이스케이프 없는 형태만 씁니다.
배포 후 확인: `/login` 등 직접 접근 200 HTML, `/api/v1/...`가 HTML 200이 아닌지, `/assets/없는파일.js` 404.

## 라우트

| 기능군 | 경로 | 화면 |
| --- | --- | --- |
| A 가입/로그인 | `/login`, `/signup` | 로그인(A-4)·회원가입(A-1~A-3) 폼. 로그인 상태면 헤더 오른쪽의 프로필 버튼 메뉴(내 프로필·알림·로그아웃(A-6)) |
| A 가입/로그인 | `/password-reset` | 비밀번호 찾기·재설정(A-10~A-12). 기본으로 등록되고 `VITE_PASSWORD_RESET=false`이면 등록되지 않아 404 화면 |
| A 가입/로그인 | `/auth/oauth/callback` | 소셜 로그인 콜백 (A-8 도착, [소셜 로그인과 콜백](docs/scrum28-oauth-callback.md)) |
| A 가입/로그인 | `/auth/oauth/signup` | 소셜 최초 가입 (A-9, 이메일 확인 A-13·A-14, [소셜 가입](docs/scrum28-social-signup.md)) |
| A 가입/로그인 | `/legal/v1/terms`·`/legal/v1/privacy`, `/legal/v2/*`, `/legal/v3/*` | 가입 문서 이용약관·개인정보 처리방침 (로그인 불필요, [가입 문서 동의 연결](docs/signup-document-consent.md)) |
| D 프로필 | `/auth/oauth/reauth` | 소셜 탈퇴 본인 확인의 복귀 (M-16 → FE). `VITE_SOCIAL_WITHDRAWAL=true`일 때만 등록, 꺼져 있으면 404 화면 (아래 "회원 탈퇴") |
| B 홈/가격 | `/`, `/prices` | B1 홈·B2 가격 (아래 "홈·가격 화면" 참고) |
| B 홈/가격 | `/challenges`, `/challenges/new`, `/challenges/:challengeId` | 챌린지 목록(CH-2·CH-7)·관리자 등록(CH-1)·상세와 참여·인증(CH-3~CH-6, CH-8~CH-11). `VITE_CHALLENGE=true`일 때만 등록, 꺼져 있으면 404 화면 (아래 "챌린지") |
| B 홈/가격 | `/watch`, `/watch/:groupId` | 출하 관찰 그룹 목록(WG-1·WG-2)·그룹 상세(WG-3~WG-8). 로그인 필요. `VITE_SHIPMENT_WATCH=true`일 때만 등록, 꺼져 있으면 404 화면 (아래 "출하 지켜보기") |
| B 홈/가격 | `/ai` | AI 농사 도우미. `VITE_AI_CHAT=true`일 때만 등록, 꺼져 있으면 404 화면 (아래 "AI 농사 도우미") |
| C 게시판 | `/board`, `/board/posts/:postId`, `/board/new`, `/board/posts/:postId/edit` | 목록(P-1)·상세(P-2)·작성(P-4)·수정(P-5)·삭제(P-6). mock on이면 개발 mock, 그 외 실제 BE (아래 "게시판 화면" 참고) |
| C 게시판 | `/search` | 글 검색 (P-1 `keyword`, 로그인 불필요, 아래 "게시판 화면" 참고) |
| D 프로필 | `/profile`, `/members/:memberId` | 내 프로필·공개 프로필·팔로우 (아래 "프로필·팔로우 화면" 참고) |
| D 프로필 | `/profile/password`, `/profile/withdrawal` | 비밀번호 변경(M-5)·회원 탈퇴(M-6), 로그인 필요 (아래 "인증 (SCRUM-23)"의 해당 절) |
| D 프로필 | `/subscription`, `/subscription/manage`, `/subscription/card/success`, `/subscription/card/fail` | 유료 구독 agrimate 플러스. `VITE_SUBSCRIPTION=true`일 때만 등록, 꺼져 있으면 404 화면 (아래 "유료 구독") |
| E 알림 | `/notifications` | 알림 목록(N-1~N-4) (아래 "알림·공통 상태 화면" 참고) |
| 잘못된 경로 | 그 외 모든 경로 | 404 화면 + 홈으로 이동 |
| DEV | `/dev/mock-states`, `/dev/api-pages`, `/dev/api-cursor`, `/dev/api-errors`, `/dev/auth` | 개발 mock 전용 (위 표 참고) |

접근성: `Tab` 첫 이동 시 `본문 바로가기` 링크, 현재 메뉴 `aria-current="page"`, 화면 이동 시 본문으로 포커스 이동과
`aria-live` 안내, 브라우저 탭 제목(`<화면> | Agrimate`) 갱신.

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

`npm run dev` + `VITE_USE_MOCK=true`에서 확인합니다. 화면은 운영과 같은 `createHttpClient`(Axios)를 쓰고 전송만 개발 mock 서버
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

팔로잉(M-10)도 팔로워(M-11)와 같은 커서 목록으로 확정됐습니다(15 D14, 2026-12-02 팀 결정, 변경 가능). 같은 `useCursorList`를 재사용할 수 있게 두고 테스트에서 mock으로 확인합니다.

### 공개 프로필 mock — M-7 · M-8 (SCRUM-58, 화면 없음·테스트로 확인)

`mockApiServer.js`가 `GET …/members/{memberId}`(M-7 `PublicProfile`)와 `GET …/members/{memberId}/posts?page&size`(M-8 `Page<PostSummary>`)를
응답합니다. 확인은 `tests/publicProfileContract.test.mjs`로 합니다. 실제 프로필 화면·디자인과 BE 연동은 포함하지 않습니다.

| 항목 | mock 동작 |
| --- | --- |
| 회원 | 7 농부김씨(모든 mock 게시글 작성자), 5 초보농부(글·관계 없음 → 빈 목록), 100번대·200번대(회원 7의 팔로워·팔로잉), 9 탈퇴 회원 |
| 통계 (D32) | M-1과 M-7이 같은 집계 함수 사용. 게시글 수·받은 좋아요 합 = M-8 목록, 팔로잉·팔로워 수 = M-10·M-11 목록 |
| 응답 필드 | M-7은 `memberId,nickname,bio,profileImageUrl` + 네 통계 + `joinedAt`(YYYY-MM-DD) + `isMe,isFollowing`. 이메일·소셜·role 없음 |
| M-8 | page 1부터, 기본 size 20·최대 100, 작성일·ID 내림차순. page 0·음수·size 범위 밖은 400 `INVALID_INPUT`, 범위 밖 page는 빈 `content` |
| 404 | 미존재·탈퇴 회원의 M-7·M-8(및 M-10·M-11)은 `MEMBER_NOT_FOUND` |
| viewer | 기본 게스트(`isMe`·`isFollowing` false). `createMockApiServer({ viewerMemberId })`·`server.setViewer(id \| null)`·`createDevApi({ viewerMemberId })`로만 바꿈. `Authorization` 헤더는 읽지 않음 — **실제 인증·권한 확인이 아님** |
| 없는 경로 | 타인 좋아요 목록(`/members/{id}/liked-posts`)은 만들지 않음 → 404 `RESOURCE_NOT_FOUND` (M-9는 본인 전용) |

M-10·M-11 목록 항목의 `isFollowing`·`isMe`도 모든 회원(회원 7 포함)에서 M-7과 같은 팔로우 관계·mock viewer로 계산합니다. 게스트는 둘 다 false,
viewer 자신인 항목은 `isMe` true·`isFollowing` false입니다. 회원 7 목록의 순서·건수는 이전과 같습니다.

mock 가정(명세 미확정): 본인 프로필의 `isFollowing`은 false, M-8에서 회원 404를 page/size 검증보다 먼저 판단. 팔로잉·팔로워 커서와 작성글·좋아요한 글 페이지 번호는 15 D14(2026-12-02 팀 결정)에 따르며, 이 mock이 정한 것이 아닙니다.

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
예측(I-4) 상태·차트는 [SCRUM-48](docs/scrum48-price-prediction-chart.md)을 따릅니다. 지역 코드·품목·단위·가격은 모두 바뀔 수 있는 **표본 값**이며 화면에도 mock 표본임을 표시합니다.

- 홈 머리(v5.1, SCRUM-128·161·165): 과수원 사진이 헤더 뒤부터 "오늘의 가격" 카드 뒤까지 깔리고(767px 이하는 모바일용 사진) 제목(h1 하나)과 보조 문장이 오른쪽 정렬로 놓인다. 768px 이상에서는 사진 위에 알약 버튼(출하 지켜보기·AI 도우미, 각 스위치가 켜졌을 때만)과 스크롤 단서 "오늘의 가격 보기"가 있고, 헤더는 사진 위에서만 투명하다. 767px 이하의 바로가기(출하 지켜보기·AI 도우미)는 챌린지 카드 아래, 게시판 최근 글 위에 있다. 카드 안 가격 출처 줄은 없고(SCRUM-159) 출처는 사이트 하단 한 곳이다(아래 "공통 틀과 웹 글꼴").
- 지역 선택(홈·가격 공통, SCRUM-156·167): I-0 응답의 순서·개수 그대로인 목록을 선택 창(767px 이하 시트, 768px 이상 가운데 대화상자)에서 고른다. 가격 화면은 현재 지역 이름과 `지역 바꾸기` 버튼 하나이고, 홈은 "오늘의 가격" 카드 제목 안의 `[지역 ⌄]` 글자 버튼이다. 고르면 창이 닫히고 초점이 그 버튼으로 돌아온다. Tab은 창 안을 돌고 Esc·`닫기`·바깥 누름으로 닫는다.
- 다시 불러오기(SCRUM-128): 지역·품목·기간을 바꾸면 이전 내용을 그대로 두고 구역에 `aria-busy`와 옅은 표시만 한 뒤 응답이 오면 한 번에 바꾼다. 실패하면 이전 내용을 내리고 오류와 `다시 시도`를 보인다. 첫 진입에만 스켈레톤(`SkeletonBlock`)을 쓰며 150ms 안에 응답이 오면 그리지 않는다.
- 홈 본문(SCRUM-99·128·167): `오늘의 가격` 카드(제목 안의 지역 버튼, `더보기` 링크, 품목별 줄, 카드 맨 아래 기준일·비교 기준일)와 `최근 글`(P-1 `size=4`, 767px 이하는 2건만 표시). 767px 이하는 처음 6개 품목과 `품목 더보기`, 768px 이상은 모든 품목을 3열 칸으로 보인다. 품목 줄을 누르면 그 지역·품목의 가격 화면으로 간다. 홈에는 품목 선택 상자·차트·표·예측 안내가 없다.
- 가격 화면(SCRUM-99·131·156·167, 시안 v2 B2): 767px 이하에서는 `가격` 제목 줄 → 품목 줄(`품목 바꾸기`) → 지역(`지역 바꾸기`) → 최신 소매가·이전보다·기간 최저·최고 요약 → `출하 지켜보기에 담기`·`이 시세 물어보기` 버튼(각 스위치가 켜졌을 때만) → `가격 흐름` 카드(기간 칸, 차트) → 예측 카드(`예측 가격`) → 일별 표(기본 접힘) → 관련 글 순서다. 768px 이상은 선택 카드 아래 두 열(왼쪽 가격 흐름·일별 표, 오른쪽 요약·`가격 예측`)이다.
- 품목 선택 시트(시안 B3): 품목 줄의 `품목 바꾸기`가 모달 대화상자를 연다(767px 이하는 아래 시트, 768px 이상은 가운데 대화상자. 품목이 하나면 버튼이 없다). 선택한 지역의 I-2 응답에 없는 품목은 흐리게 `이 지역 자료 없음`으로 보이고 고를 수는 있다(가격 화면의 시트는 품목별 가격 줄을 보이지 않는다). Tab은 시트 안을 돌고, Esc·`닫기`·바깥 누름·품목 선택으로 닫히며 `품목 바꾸기`로 초점이 돌아온다. 열려 있는 동안 뒤 화면은 스크롤되지 않는다.
- 가격 기록 없음(시안 B4): 기간 가격 응답이 비어 있으면(오류와 구분) `최근 기록된 소매가격이 없어요`, 설명, 지역 선택 창을 여는 `다른 지역(시) 눌러보기`, 예측 안내를 보여 준다.
- 관련 글 카드(P-1 `size=2`): 실제 API(`live`)에서는 제목이 글 상세(`/board/posts/{postId}`)로 연결됩니다. 가격 mock의 표본 글은 게시판 mock에 없어 연결하지 않습니다. 분류·품목 태그, `사진 첨부`, 조회 수는 응답에 있을 때만 보입니다. 가격 화면에서 관련 글이 없으면 `#품목 관련 글`·`아직 글이 없습니다`와 `#품목 관련 글 쓰러 가기`(`/board/new?itemId=`) 버튼을 한 카드에 둡니다(SCRUM-166).
- 수집 시각은 화면에 표시하지 않습니다(SCRUM-159로 가격 출처·수집 시각 줄이 없어짐). 자료가 전혀 없을 때는 "이 지역은 아직 수집된 가격이 없습니다"로 표시합니다.
- 주소의 품목(`item=`)은 첫 가격 개요 요청이 실패하거나 그 전에 지역을 바꿔도 유지합니다.

| 실행 방식 | `/`, `/prices` |
| --- | --- |
| `npm run dev` + `VITE_USE_MOCK=true` | 개발 mock 가격 서버(`src/mocks/price/`)로 동작, 상단에 `[DEV] mock 시나리오` 선택 |
| mock 꺼짐 + `VITE_PRICE_API=live` (SCRUM-47) | 앱 기본 API 클라이언트로 실제 API 호출. 응답의 `source`가 `KAMIS`, `priceType`이 `RETAIL`, `currency`가 `KRW`가 아니거나(없는 경우 포함) 목록·Page 모양이 다르면 '응답을 처리할 수 없습니다' 오류로 표시 (mock 데이터로 대체하지 않음) |
| mock 꺼짐 + `VITE_PRICE_API` 비어 있음 (기본) / `npm run build`·`preview` 기본 | "가격 정보는 아직 연결되지 않았습니다" 안내만 표시, API 요청 없음. mock 모듈은 번들에서 제거 (`check:build`) |

선택값은 주소에 남습니다 (`/prices?region=3211&item=1&period=3m`). 개발 시나리오는 `mock=` 값입니다.

| `mock=` | 확인할 상태 |
| --- | --- |
| `normal` (기본) | 일요일 휴장 구간은 회색 띠(올리면 "거래 없음")이고 앞뒤 실제 값은 같은 색 선으로 이음(7일 넘게 벌어진 구간만 옅은 선, SCRUM-171). 포항(3711)은 지원하지만 미수집 → 빈 상태. 강릉(3214)에는 양파가 없어 양파 선택 중 강릉으로 바꾸면 배추로 바뀌고 안내 표시 |
| `missing` | 미거래·수집 실패·결측 섞임. 양파 최신 값 없음(결측), 무는 비교 가능한 이전 관측 없음 → "비교 불가" |
| `empty` | 모든 지역 미수집 (baseDate·collectedAt null, prices []), 관련 글 없음 |
| `error` / `error-once` | 가격 요청 실패 → `다시 시도` / 첫 요청만 실패 후 재시도 성공 |
| `slow` | 요청마다 지연이 달라 빠르게 바꾸면 늦은 응답이 도착 → 마지막 선택만 표시 |
| `prediction-range` | 기준일 +1·7·14·28일 네 점과 참고용 범위: 마지막 실측점에서 점선, 점마다 세로 범위 막대 |
| `prediction` | 일별 예측: 빈 원 + 이어지는 날짜의 점선 (신뢰구간 없음). `prediction*`이 아닌 시나리오(오류 제외)는 "예측 정보 없음" |
| `prediction-sparse` | 1·7·14·28일 뒤의 드문 점, 지난 대상일이 실측과 겹침 |
| `prediction-old` | 기준일은 있지만 조회 범위에 점 없음 → "선택한 기간에는 예측이 없습니다" |
| `prediction-unit` | 예측 단위가 실측과 다름 → 예측을 그리지 않고 안내 |
| `prediction-unavailable` / `prediction-error` | 예측만 503 `PRICE_API_UNAVAILABLE`(재시도 버튼 없음) / 예측만 500(`다시 확인`) |

차트 아래에 요약 문장과 `일별 가격 표`(`표 펼쳐 보기`, 상태 포함 원래 값)가 있습니다. 값이 없는 날은 0으로 그리지 않고 null로 둡니다. 차트는 마지막 실제 값을 "오늘"(세로 점선)까지 수평 실선으로 잇고 거기서 예측 점선이 시작합니다(SCRUM-171).
게시글 카드는 실제 API(`live`)에서는 글 상세로 연결하고, 상세가 없는 mock 표본 글만 링크하지 않습니다(위 "관련 글 카드").

실제 API 연결 확인 (SCRUM-47): BE 가격 API(SCRUM-41)·게시글 목록 API(SCRUM-30)가 로컬 BE에 준비된 뒤
`VITE_USE_MOCK=false`, `VITE_PRICE_API=live`, `AGRIHUNGRY_DEV_API_PROXY_TARGET=http://localhost:8080`으로 `npm run dev`를 실행합니다.
BE에 해당 경로가 없으면 각 영역에 404 오류 화면이 나옵니다. 예측(I-4)도 계약을 검사합니다(SCRUM-48).

BE의 일회용 합성 가격 서버(`source=SYNTHETIC`)는 위 live 모드에서 거부됩니다. 로컬 개발 서버에서 합성 표시와 함께 보려면
[합성 가격의 로컬 시연](docs/synthetic-price-local-demo.md)(SCRUM-77)을 따릅니다.

## 챌린지 (SCRUM-114)

영농 인증 챌린지: 관리자가 기간·목표 횟수를 정해 등록하고, 회원은 참여한 뒤 진행 중인 날에 하루 한 번 인증합니다. 달성도 = min(인증 수, 목표) ÷ 목표. 계약은 Notion 35 API 명세 6-2절(CH-1~CH-11), BE는 SCRUM-112입니다. 시세 맞히기(PRICE_GUESS)·달성 알림·챌린지 수정·다른 회원의 인증 보기는 범위 밖입니다. `VITE_CHALLENGE=true`일 때만 켜집니다.

| 화면 | 내용 |
| --- | --- |
| `/challenges` | 탭 "전체 챌린지 (N)"·"내 챌린지 (N)"(N은 각 목록의 `totalElements`), 전체 탭의 상태 필터(전체·진행 중·예정·종료), 카드(대표 이미지, 제목, 기간, 상태, 참여자 수, 목표, 내 참여 상태·달성도), 번호 쪽 이동. 탭·필터·쪽은 주소 query(`?tab=mine&status=ONGOING&page=2`). 비로그인은 내 챌린지 탭에서 로그인 안내. 관리자에게만 "챌린지 등록" 버튼. 삭제된 챌린지(`deleted:true`)는 내 챌린지에만 "삭제된 챌린지"로 남고 상세 링크가 없음 |
| `/challenges/:challengeId` | 상세: 참여 전(참여하기·비로그인은 로그인하고 참여하기)·참여 중("오늘 인증하기" → 메모·사진(선택)을 적는 시트, 비워 두고 저장해도 됨)·오늘 인증 완료(다시 누를 수 없음, 메모·사진 덧붙이기)·예정(미리 참여, 인증은 시작일부터)·달성·종료 미달성·그만둠(종료 전이면 다시 참여하기)·종료된 챌린지. "N회 인증 · 목표까지 M회"와 막대(100%에서 멈추고 `progressbar`로 값이 읽힘). 내 인증 기록(날짜·"N회차"·메모·사진)은 진행 중이고 참여 중일 때만 수정·삭제. 그만두기·삭제는 확인을 거침. 관리자(`canDelete`)에게 삭제. 인증 사진은 눌러 크게 봄. 767px 이하의 그만두기·삭제는 위 줄의 "관리" 시트에 있음 |
| `/challenges/new` | 관리자 등록(CH-1). 로그인 필요, 관리자(M-1 `role` ADMIN)가 아니면 권한 안내. 입력 오류와 서버의 `errors` 필드 오류는 필드 옆에 표시. 등록한 뒤 상세로 이동 |
| 홈 | 로그인했고 스위치가 켜졌을 때 "진행 중인 내 챌린지" 카드: 내 챌린지 중 진행 중·참여 중·삭제되지 않은 것 최대 2개, 달성도, 오늘 인증 전이면 "인증하러 가기". 없거나 읽기에 실패하면 아무것도 그리지 않음 |

- "N회차"는 저장 값이 아니라 화면이 날짜 오름차순으로 세어 붙입니다(중간 인증을 지우면 번호가 당겨집니다).
- 이미지: 올리기 전에 형식(대표 이미지 JPEG·PNG·WebP, 인증 사진 JPEG·PNG)과 크기(20,000,000바이트)를 화면에서 먼저 안내합니다. 인증 사진 주소는 Bearer 토큰이 있어야 읽히므로 인증된 요청으로 받아 blob 주소로 보여 주고 화면을 떠나면 해제합니다.
- 오류 안내: 계약의 코드(ALREADY_CHECKED_IN·CHALLENGE_ENDED·CHALLENGE_NOT_ONGOING·CHALLENGE_NOT_FOUND·CHALLENGE_NOT_JOINED·CHECKIN_NOT_FOUND·INVALID_IMAGE·IMAGE_TOO_LARGE·IMAGE_STORAGE_UNAVAILABLE·AUTH_FORBIDDEN·429·503)마다 한국어 안내가 있고(`src/features/challenges/challengeContract.js`의 `describeChallengeError`), 409·404 뒤에는 화면 상태를 서버 값으로 다시 맞춥니다. 401은 기존 세션 처리에 맡깁니다.
- 코드: `src/features/challenges/`(계약·화면 규칙·API·소스), `src/components/challenges/`, `src/views/challenges/`, `src/styles/challenge.css`, mock은 `src/mocks/challenge/`.
- 화면 모양(SCRUM-133, 디자인 v5.1): 챌린지와 출하 지켜보기의 입력·관리 창은 767px 이하에서 아래 시트, 768px 이상에서 가운데 대화상자인 한 부품(`components/common/FormSheet.vue`)이고, 첫 진입은 카드 모양 스켈레톤입니다.
- 개발 mock: `VITE_USE_MOCK=true`와 `VITE_CHALLENGE=true`로 개발 서버를 켜면 CH-1~CH-11과 인증 사진 읽기를 mock이 흉내 냅니다(예정·진행 중·종료, 참여 전·참여 중·달성·미달성·그만둠·삭제됨 시드, 날짜는 오늘 기준). 일반 회원은 `mock-farmer@example.test`, 관리자는 `mock-admin@example.test`(비밀번호는 `mock-server/authMock.js`). `/dev/mock-states`의 "챌린지 mock 상태"에서 계약의 오류를 다음 요청에 걸 수 있습니다. 실제 BE와 R2 저장소는 연결해 확인하지 않았습니다(작성 시점). 이후 2026-12-17~18 운영 QA J7에서 일반 회원의 목록·참여·오늘 인증(사진 포함)·수정·삭제·그만두기, 관리자 계정의 등록과 목표 달성(7-9)을 운영 BE로 확인했습니다(끝난 챌린지 7-1·7-3은 운영에 없어 12-18 기준 미확인). [Notion 51 통합 QA 점검표](https://app.notion.com/p/439790e5641881cd9883d81161428668)

## 출하 지켜보기 (SCRUM-119)

출하할 작물(품목·지역)과 출하 예정일을 관찰 그룹에 담고, 등록할 때의 소매 시세(기준가)와 지금 시세를 비교해 봅니다. 계약은 BE 저장소(AgriHungry/agrihungry-back-spring) `docs/watch/shipment-watch-contract.md` v1.1(WG-1~WG-8), BE는 SCRUM-118입니다. `VITE_SHIPMENT_WATCH=true`일 때만 켜집니다. 자세한 화면·동작·실제 BE 연결 방법은 [docs/scrum119-shipment-watch.md](docs/scrum119-shipment-watch.md). **Figma**: "서비스 와이어프레임" 파일의 "디자인 초안 (Mobile · PC)" 페이지에 제안 프레임이 있습니다. PC 제안(P1~P9)은 이 구현을 기준으로 그렸고, 모바일 제안(W1~W6)은 구현 전 초안이라 구현과 다르며 구현을 기준으로 삼습니다.

| 화면 | 내용 |
| --- | --- |
| `/prices?region=&item=` | "출하 지켜보기에 담기" → 시트: 지금 보는 품목·지역으로 채우고, 기존 그룹(WG-6) 또는 새 그룹(WG-2 + 항목 1개), 출하 예정일(오늘~+365일), 메모(선택). 비로그인은 로그인 화면(redirect)으로 |
| `/watch` | 내 그룹 목록: 이름, 작물 수, 가까운 출하일, 상태 요약(서버가 `summary: null`이면 숨김). 새 그룹 만들기(빈 그룹), 빈 목록 안내 |
| `/watch/:groupId` | 항목 카드(품목·지역·단위·출하일·메모·지난 출하일·현재 제공되지 않는 품목), 소매 시세 실측 비교(상태 7종, 기준가·최신가·관측일·변화량·변화율), 예측(상태 5종, 실측과 다른 모양). 그룹 관리(이름 바꾸기·삭제), 항목 관리(출하일·메모 고치기·제거), 작물 추가(지역 선택 칸·품목 선택 시트 재사용) |

- 오류 안내: 계약 8장의 코드마다 한국어 안내(`src/features/watch/watchContract.js`의 `describeWatchError`). 404 그룹 없음은 목록으로 돌아가고, 404 항목 없음은 다시 읽어 맞춥니다. 503 `PRICE_API_UNAVAILABLE`은 작물 추가만 막습니다.
- 코드: `src/features/watch/`(계약·화면 규칙·API·소스), `src/components/watch/`, `src/views/watch/`, `src/styles/watch.css`, mock은 `src/mocks/watch/`.
- 개발 mock: `VITE_USE_MOCK=true`와 `VITE_SHIPMENT_WATCH=true`로 개발 서버를 켜면 WG-1~WG-8을 mock이 흉내 냅니다. 시드 그룹 3개는 `mock-farmer@example.test`에 있습니다. `/dev/mock-states`의 "출하 지켜보기 mock 상태"에서 서버 가격 조회 꺼짐, 실측·예측 상태, 다음 요청의 오류를 바꿉니다. 실제 BE와는 아직 연결해 확인하지 않았습니다(작성 시점). 이후 2026-12-17 운영 QA J4(4-1~4-16)에서 그룹·항목의 만들기·수정·삭제, 한도(그룹 20·항목 30), 중복·범위 오류 안내, 예측 참고값 표시를 운영 BE로 확인했고 오름·내림·같음 표시(4-13)는 새 관측이 없어 12-18까지 미확인입니다. [Notion 51 통합 QA 점검표](https://app.notion.com/p/439790e5641881cd9883d81161428668)

## AI 농사 도우미 (SCRUM-109)

시안 `v2_ai_chat_mobile`(AI-M1~M8)·`v2_ai_chat_pc`, 계약은 BE `docs/ai/chat-api.md`·`crop-coaching-api.md`. 음성 질문(M9)은 없습니다.
`VITE_AI_CHAT=true`일 때만 켜집니다(코드 기본은 꺼짐. 처음에는 운영 반영을 꺼진 상태로 했으나 지금 운영은 켜져 있어 2026-12-17 운영 QA에서 시세 질문·사진 코칭을 확인했습니다. [Notion 51 통합 QA 점검표](https://app.notion.com/p/439790e5641881cd9883d81161428668) J8-가).

| 항목 | 동작 |
| --- | --- |
| 진입 | 홈·가격 화면의 떠 있는 "AI 도우미" 버튼(768px 이상 홈에서 사진 위 "AI 도우미" 버튼이 보이는 동안은 겹치지 않게 숨김, SCRUM-171), 홈 머리의 "AI 도우미" 버튼·767px 이하 홈 바로가기, 가격 화면의 "이 시세 물어보기"(보고 있는 지역·품목의 예시 질문). 1200px 이상은 오른쪽 패널, 그보다 좁으면 `/ai` 화면 |
| 회원 전용 | 비회원은 화면에서 로그인 안내 → `/login?redirect=…`로 돌아옴 |
| 대화 | 탭 메모리에만 둠(새로고침하면 사라지고 브라우저 저장소를 쓰지 않음). 로그인이 끝나면 버림. AI-1에는 답을 받은 대화만, 계약의 개수·길이에 맞게 오래된 것부터 빼고 보냄. 사진 코칭은 넣지 않음 |
| 요청 | 한 번에 하나. FE 제한 60초(서버 45초). 남은 횟수(AI-3)는 화면 진입과 각 요청 뒤 다시 읽음 |
| 사진 | JPEG·PNG, 10,000,000바이트 이하를 보내기 전에 검사. 저장하지 않고 미리보기 object URL은 가장 최근 사진 하나만 두며 새 사진·로그인 종료 때 해제 |
| 근거 | 큰 숫자는 `evidence` 값만. `source`가 `KAMIS`가 아니면(`SYNTHETIC` 포함) "시험용 자료" 표시. 링크는 `/prices?…` 주소만 |
| 횟수 안내 | 오류가 났을 때 횟수가 돌아왔는지는 응답으로 알 수 없어 화면이 단정하지 않음 |

코드: `src/features/ai/`(계약·API·대화 상태), `src/components/ai/`, `src/views/ai/`, `src/styles/ai.css`.

### 개발 mock

`VITE_USE_MOCK=true`와 `VITE_AI_CHAT=true`로 개발 서버를 켜면 `mock-server/aiMock.js`가 `/api/v1/ai/*`에 답합니다(실제 BE·GMS를 부르지 않고 사진 내용을 읽지 않음).
`mock-farmer@example.test` / `mock-pass-1234`로 로그인한 뒤 `/dev/mock-states`의 "AI 도우미 mock 상태"에서 고릅니다(고른 상태는 바꿀 때까지 유지).

| 상태 | 확인하는 화면 |
| --- | --- |
| 정상 | 시세 답(M3), 사진은 후보 고르기(M5) → 고르면 코칭 |
| 지원 품목 코칭 / 미지원 작물 / 작물 아님 | M6 / M7 / 다시 올리기 |
| 시험용 자료 근거 / 지역 비교 근거 | `SYNTHETIC` 표시 / 지역별 목록 |
| 느린 응답 | M4(20초, 12초 뒤 안내 문구 변경)와 취소 |
| 429 / 503 / 504 | M8 한도 / 잠시 쓸 수 없음 / 답이 늦어짐 |
| 확인 토큰 무효 | 후보를 누르면 "사진을 다시 올려 주세요" |
| 기능 꺼짐 | AI-3 `available:false` → 입력 막힘 |

## 유료 구독 (agrimate 플러스, SCRUM-130)

BE 계약은 BE 저장소의 `docs/subscription/subscription-contract.md`입니다.
유료 혜택은 AI 하루 횟수 확대뿐이며 가입 문서(약관)는 고치지 않았습니다.

- **기본 꺼짐**입니다. `VITE_SUBSCRIPTION`의 값이 `true`인 경우에만 켜집니다.
- **테스트 결제만** 씁니다. 클라이언트 키는 `test_ck_`로 시작하는 것만 받고 실제로 청구되지 않습니다. 요금제·구독 관리·카드 등록 복귀 화면에 "지금은 테스트 결제로 운영합니다. 카드를 등록해도 실제로 청구되지 않습니다."를 보입니다.
- **운영에서 켜기:** Vercel 환경 변수 `VITE_SUBSCRIPTION=true`와 `VITE_TOSS_CLIENT_KEY`(토스 테스트 클라이언트 키)를 넣고 다시 배포합니다(빌드 시점 값). BE의 `SUBSCRIPTION_ENABLED`와 함께 켜야 합니다. FE만 켜면 `/subscription/plan`이 503이라 진입점이 없고, 주소로 들어오면 "지금은 이용할 수 없습니다"가 보입니다. 키를 비우면 "구독 결제를 준비하고 있습니다"가 보입니다.

| 경로 | 화면 |
| --- | --- |
| `/subscription` | 무료·플러스 비교, 이용 조건, 동의 후 구독 시작. 요금제 안내는 비로그인도 볼 수 있고(SCRUM-153) 구독 시작은 로그인으로 안내 |
| `/subscription/manage` | 상태, 다음 결제, 카드 변경, 해지·해지 취소, 환불, 결제 내역 (로그인 필요) |
| `/subscription/card/success`, `/subscription/card/fail` | 카드 등록창의 복귀 화면. 주소의 `authKey`는 읽은 뒤 지우고 한 번만 보냄. 비로그인이면 로그인 뒤 돌아와 처리 |

- 켜면 내 프로필과 계정 메뉴에 `Agrimate 플러스` 또는 `구독 관리`, AI 화면의 한도 소진 카드(무료 회원)와 결제 실패 안내 띠가 생깁니다. `/subscription/plan`이 503이면 진입점이 없습니다.
- 카드 등록 왕복 동안 이 탭의 `sessionStorage`에 `customerKey`·동의한 약관 버전만 보관합니다.

### 기존 공용 코드에 닿는 변경

같은 파일을 고치는 작업은 아래를 확인해 주세요. 오른쪽은 스위치(`VITE_SUBSCRIPTION`)가 꺼져 있을 때 달라지는 것입니다.

| 파일 | 더한 것 | 꺼져 있을 때 |
| --- | --- | --- |
| `components/profile/WithdrawalPanel.vue` | 안내 목록 아래 `after-notes` 슬롯 | 슬롯을 채우지 않아 화면이 같음 |
| `components/profile/SocialWithdrawalPanel.vue` | 안내 목록 아래 `after-notes` 슬롯 | 슬롯을 채우지 않아 화면이 같음 |
| `views/profile/WithdrawalView.vue` | 두 패널의 `after-notes`에 구독 안내 | 안내 컴포넌트를 만들지 않고 요청도 없음 |
| `features/account/accountMenu.js` | `subscription` 인자(로그아웃 앞 항목) | 값이 없어 항목이 늘지 않음 |
| `components/account/AccountMenu.vue` | 구독 저장소를 읽어 항목 전달 | 저장소를 만들지 않아 메뉴가 같음 |
| `components/ai/AiChat.vue` | 비로그인 문구, 한도 소진 안내, 결제 실패 띠 | 저장소를 만들지 않아 문구·요청이 같음 |
| `components/ai/AiPhotoEntry.vue` | `plusOffer` 속성(한도 소진 안내) | 값이 없어 화면이 같음 |
| `components/ai/AiStateCard.vue` | `message` 속성(기본 문구 바꾸기) | 값이 없어 기본 문구 |
| `components/profile/MyProfilePanel.vue` | 플러스 표시·진입점 | 만들지 않아 화면이 같음 |
| `components/common/ConfirmDialog.vue` | `danger` 속성(기본 `true`) | 기본값이라 기존 확인 창이 같음 |
| `api/errorPresentation.js` | `SUBSCRIPTION_*` 오류 코드의 문구 | 구독 API를 부르지 않아 쓰이지 않음. 다른 코드의 문구는 같음 |
| `router/index.js` | 구독 경로 등록(`router/subscriptionRoutes.js`) | 등록하지 않아 구독 주소는 404 화면 |
| `App.vue` | 요금제 확인(`ensurePlan`) | 저장소를 만들지 않아 요청이 없음 |
| `config/env.js` | `subscription`·`tossClientKey` | `subscription`이 `false`. 다른 값은 같음 |
| `styles/ai.css` | 결제 실패 띠 모양 | 그 요소가 없어 보이는 것이 같음 |

로컬에서 보기:

1. **화면만(mock)**: `VITE_SUBSCRIPTION=true VITE_AI_CHAT=true VITE_USE_MOCK=true npm run dev`. mock 계정으로 로그인하고, 상태는 `/dev/mock-states`의 "구독 mock 상태"에서 고릅니다.
2. **가짜 결제사 BE + 가짜 카드 등록**: BE를 계약 문서 5장대로 켜고(`SUBSCRIPTION_ENABLED=true`, `SUBSCRIPTION_GATEWAY=fake`, 암호화 키), FE는 `VITE_SUBSCRIPTION=true VITE_USE_MOCK=false AGRIHUNGRY_DEV_API_PROXY_TARGET=http://localhost:8080 npm run dev`, `VITE_TOSS_CLIENT_KEY`는 비웁니다. 카드 등록창 자리에 결과(`authKey` 접두어)를 고르는 개발용 화면이 나옵니다.
3. **토스 테스트 키가 있을 때**: FE에 `VITE_TOSS_CLIENT_KEY=test_ck_…`, BE에 `SUBSCRIPTION_GATEWAY=toss`와 `TOSS_SECRET_KEY=test_sk_…`(BE에만). 테스트 환경의 등록창 입력 값은 아래와 같습니다.
   - 카드 종류(개인·법인), 카드 번호 16자리, 유효기간, 주민등록번호 앞 7자리, 약관 동의. 비밀번호 입력과 문자 본인 인증 단계는 나오지 않았습니다.
   - 카드 번호는 가짜여도 되지만 앞 6자리는 승인되는 발급사 것이어야 합니다. 승인된 앞자리: `451842`, `540926`, `536648`, `949019`, `461771`, `409216`. `433012`는 등록창이 카드 등록 단계에서 거절하고 `failUrl`로 보냅니다(`code=NOT_SUPPORTED_CARD_TYPE`, BE에는 요청이 가지 않음). 서버 API에 카드 번호를 직접 보내 발급하면 빌링키는 나오고 승인에서 거절됩니다.

**확인한 것** (2026-12-11, 토스 테스트 키):

- 카드 등록창(iframe) 왕복: `requestBillingAuth` 뒤 `successUrl`에 `customerKey`·`authKey`가 붙어 돌아옵니다. 그 `authKey`로 서버에서 빌링키 발급, 990원 승인·취소, 빌링키 삭제까지 됐습니다.
- 이 FE 화면(mock 모드 + 실제 클라이언트 키): `/subscription` → 등록창 → `/subscription/card/success`에서 "agrimate 플러스를 시작했습니다"가 보이고 주소에 쿼리가 남지 않습니다. 당시 mock의 짧은 `customerKey`는 브라우저에서 임시로 우회했고, mock을 고친 뒤 우회 없이 등록창 왕복을 다시 확인해 통과했습니다.
- 등록창을 닫으면(상단 "결제 취소") `failUrl`로 가지 않고 `requestBillingAuth`가 `USER_CANCEL`로 거절됩니다.
- 같은 `authKey`로 빌링키 발급을 두 번 보내면 두 번째는 404 `NOT_FOUND`입니다.
- `customerKey`는 영문 대소문자·숫자·`-` `_` `=` `.` `@`로 된 22~255자여야 합니다. 어긋나면 SDK가 `INVALID_CUSTOMER_KEY`로 거절합니다.

**실제 BE 연동 통합 확인** (2026-12-14, BE `c37538d`의 `SUBSCRIPTION_GATEWAY=toss` + FE `c6ba5a8` + 토스 테스트 환경):

- 시작, 복귀 뒤 새로 고침·뒤로 가기, 해지·해지 취소, 환불, 다시 구독, 갱신, 갱신 거절 → `PAST_DUE` → 만료, 카드 변경(`ACTIVE`·`PAST_DUE`), 탈퇴, 스위치 끔에서 화면과 DB가 계약대로였습니다.
- 여기서 나온 화면 문구 3건(등록 거절 사유, 탈퇴 화면의 구독 안내, `PAST_DUE`의 환불 칸)은 그 뒤에 고쳤고, 실제 BE·토스로는 다시 확인하지 않았습니다.

**확인하지 못한 것**:

- 휴대전화에서 카드 앱을 거치는 등록, 실제 휴대전화에서의 등록창.
- AI 화면의 한도·안내. 통합 확인 환경에 AI 설정이 없어 API 응답으로만 확인했습니다(하루 질문·사진: 플러스 100·30, 무료 30·10).

## 게시판 화면 (SCRUM-31)

BE `PostController`·`PostRequestParser`·`PostResponses`(P-1·P-2·P-4·P-5·P-6) 모양에 맞춘 화면입니다. 이미지 첨부·좋아요·댓글은 아래 "이미지·좋아요·댓글 (SCRUM-35)"에서 다룹니다. 조회수 증가는 범위 밖입니다.

| 실행 방식 | 데이터 |
| --- | --- |
| `npm run dev` + `VITE_USE_MOCK=true` | 개발 mock (`src/mocks/post/`, 브라우저 메모리). 실제 BE를 부르지 않음 |
| 그 외 (mock off 개발 서버, `build`·`preview`·배포) | 실제 BE: 앱 기본 `apiClient`(`VITE_API_BASE_URL` + 인증 인터셉터). 알림(SCRUM-50)과 같은 방식. mock 모듈은 번들에서 제거(`check:build`) |

실제 BE 확인 (로컬): `$env:VITE_USE_MOCK='false'; $env:AGRIHUNGRY_DEV_API_PROXY_TARGET='http://localhost:8080'; npm.cmd run dev` (위 "로컬 BE 연결").
프록시 없이 mock만 끄면 `/api/v1/posts`가 SPA HTML로 와서 '응답을 처리할 수 없습니다'가 표시됩니다(가짜 데이터로 대체하지 않음).

- 응답 검사: P-1 Page·PostSummary, P-2/P-4/P-5 PostDetail을 BE 레코드 필드·타입대로 확인(`postContract.js`). 다르면 kind `parse` 오류 화면.
  P-6은 204. HTTP 상태 자체(P-4 201 등)는 공통 클라이언트가 노출하지 않으므로 본문만 검사합니다.
- **품목 카탈로그(I-1 `GET /items`, SCRUM-41)는 선택 의존**입니다. BE의 `/items`는 가격 조회 API가 꺼져 있으면(기본) 503이고, 게시글의 품목 이름은 기본으로 BE 설정 카탈로그
  (`app.community.items`)에서 P-1·P-2 응답으로 옵니다. I-1이 실패하면 품목 필터만 비활성(주소의 `itemId` 필터는 계속 적용), 작성은 품목 없이, 수정은 기존 품목 유지로 동작합니다.
  I-1의 `itemId`는 BE 게시글 품목 카탈로그와 같아야 합니다(다르면 작성·수정에서 404 `ITEM_NOT_FOUND` → 품목 필드 안내).

| 항목 | 동작 |
| --- | --- |
| 목록 `/board` | 말머리 세그먼트(전체/자유/병해충/작물)·품목 select(I-1 region 생략)·정렬(최신/조회/좋아요). 값은 주소 query(`category`·`itemId`·`sort`·`page`, 기본값 생략)에 남고 바꾸면 page 1부터. 다시 불러오는 동안에는 이전 목록을 두고 첫 진입만 스켈레톤. 한 쪽은 10건(SCRUM-170)이고 쪽 이동은 768px 이상이 번호 버튼 `‹ 1 2 3 … ›`(현재 쪽 초록 배경, 이름 "N쪽", `aria-current`), 767px 이하가 `‹ 1 / 5 ›`(처음·마지막은 3쪽 이상일 때만)입니다. 범위 밖 page는 빈 상태 + `마지막 페이지로 이동`이고 쪽 이동은 그리지 않습니다. 767px 이하는 `글쓰기`가 오른쪽 아래에 뜨고 쪽 이동 줄 위 8px에서 멈춥니다(SCRUM-171). 목록 카드에는 `(수정됨)` 표시가 없습니다(SCRUM-168). 검색은 `/search`가 맡습니다 |
| 검색 `/search` | P-1 `keyword` 조회(제목·본문, 로그인 불필요, 새 API 없음). 검색어가 없으면 최근 검색어, 있으면 결과(`?keyword=`·`sort`·`page`). 검색할 때마다 이력에 쌓아 뒤로 가면 앞 상태로, 글에서 뒤로 가면 보던 결과와 스크롤 자리로 돌아옵니다. 767px 이하에서 입력 전은 헤더·하단 탭 없이, 결과는 하단 탭만 둡니다. 1200px 이상은 상단 검색창에서 Enter. 최근 검색어는 이 기기의 localStorage에만(최신순 10개, 같은 말은 앞으로, 공백·100자 초과는 저장 안 함, 로그아웃해도 유지, 저장소를 못 쓰면 저장 없이 동작). 예전 주소 `/board?keyword=`·`/board#search`는 `/search`로 넘깁니다(말머리·품목 필터는 버림) |
| 상세 `/board/posts/:id` | 목록 query를 이어받아 `목록으로`·이전 글(더 오래된 글)·다음 글(더 새로운 글)에 그대로 넘김. 이전/다음은 필터와 무관한 전체 순서이고 없으면 비활성. `isMine`이면 수정, `canDelete`면 삭제(가운데 확인 창, 기본 초점 `취소` → P-6 → 목록으로). 로그인 상태에서 탈퇴하지 않은 남의 글에는 작성자 줄에 팔로우(M-12·M-13, 초기값 `author.isFollowing`) |
| 작성·수정 | 로그인 필수(비로그인은 '로그인이 필요합니다' + 로그인 이동). 수정은 `isMine`일 때만 폼을 열고, 저장은 바뀐 필드만 PATCH(품목 해제는 `itemId: null`). D09: CRLF·CR→LF, 코드포인트 기준 제목 1~100·본문 1~5000, 공백만 거부(앞뒤 공백은 유지). 저장하지 않은 입력이 있는 채로 앱 안에서 나가면(`← 뒤로`·`취소`·메뉴·브라우저 뒤로 가기) 확인 창(`계속 작성`·`나가기`)을 띄웁니다. 탭 닫기·새로고침·주소창 이동은 같은 조건에서 브라우저의 기본 나가기 확인이 뜹니다(SCRUM-105). 표시된 필드 오류는 그 필드를 유효하게 고치면 바로 사라집니다. 새 글 요청에는 `Idempotency-Key`를 붙입니다(SCRUM-176, `idempotencyKey.js`): 저장 결과를 알 수 없었던 직전 요청과 본문이 같으면 같은 키를 다시 보내 BE가 처음 만든 글을 돌려주고, 본문이 바뀌거나 화면을 다시 열면 새 키라 글이 겹칠 수 있습니다 |
| 배치(v5.1, SCRUM-132) | 767px 이하의 상세·작성·수정은 흰 위 줄(뒤로·제목, 상세는 `⋮`)이 헤더를 대신합니다. 작성·수정은 하단 탭도 숨기고 저장 버튼은 폼 아래 하나입니다. 상세는 하단 탭을 남깁니다. `⋮`(`내 글 관리`·`글 관리`)은 모든 폭에서 관리 시트(PC는 가운데 창)를 열고 수정·삭제는 여기에만 있습니다. 첨부 사진은 767px 이하에서 한 장씩 넘기고(끝에서 멈춤), 누르면 크게 봅니다(밀기·화살표 키·Esc). 댓글 작성 칸은 모든 폭에서 목록 위입니다. 1200px 이상의 상세는 오른쪽에 작성자 카드(M-7 작성 글·팔로워)와 같은 품목의 다른 글을 둡니다. 뒤로 링크는 767px 이하에서 게시판·검색·알림에서 온 경우 직전 화면으로 돌아갑니다 |
| 오류 | 404 `POST_NOT_FOUND`·403 `AUTH_FORBIDDEN`·401·503은 공통 `ApiErrorState` 문구(서버 원문 미표시) + `게시판 목록으로`. 400 `errors[]`·404 `ITEM_NOT_FOUND`는 해당 필드에 정해진 문구. 실패해도 입력값 유지 |

mock 구성: `src/mocks/post/postMockServer.js`(게시글 24건, fetch 모양의 처리 함수) + `mockPostSource.js`. 앱과 같은 `createHttpClient` + `createAuthInterceptors(authSession)`을 쓰고
전송만 mock으로 바꿉니다. 게시글 mock은 토큰을 해석하지 않고 Authorization을 개발 인증 mock의 `GET /members/me`에 물어 memberId·role을 얻습니다.
SCRUM-60 `mockApiServer.js`(`/dev/api-pages`의 P-1·P-2)는 바꾸지 않았습니다. 작성·수정·삭제는 탭 메모리에만 남습니다(새로고침 시 초기화).

| 확인 | 방법 |
| --- | --- |
| 본인 글 수정·삭제 | `mock-farmer@example.test` / `mock-pass-1234`로 로그인(memberId 100 목업농부) → 24·20번 등 목업농부 글 |
| 타인 글 | 23번(농부김씨): 수정·삭제 버튼 없음. 로그인하면 팔로우 버튼(게시글 mock의 `isFollowing`은 항상 false). `/board/posts/23/edit` 직접 진입 → '권한이 없습니다' |
| 없는 글 | `/board/posts/9999` → '요청한 정보를 찾을 수 없습니다' (라우트 404와 별개). `/board/posts/abc` → 라우트 404 |
| 탈퇴 작성자·수정됨 | 21번 '탈퇴한 회원', 22번 '수정됨' |
| 검색 | `tomato`(대소문자 무시, mock 가정) → 19번, `100%` → 18번(와일드카드 아님), `친환경`(본문만) → 23번 |
| 만료 | `/dev/auth`에서 `access 만료시키기` 뒤 작성 → 공통 재발급 후 1회 재전송 |

mock 가정(명세 미확정, 테스트로 고정하지 않음): 검색어 대소문자 무시, JSON `1.0`을 정수로 받음, 잘못된 JSON 본문과 인증 실패의 우선순위.

## 이미지·좋아요·댓글 (SCRUM-35)

BE `agrihungry-back-spring` SCRUM-32 소스(`PostImageController`·`PostImageService`·`ImageUploadValidator`·`ProfileController`·`PostLikeController`·
`CommentController`·`CommentRequestParser`·`MemberSearchController`, `docs/db/post-image.md`)를 읽고 맞춘 화면입니다.
2026-12-03에 BE `5207747`(PR #38 병합) 소스와 API 명세 v2를 다시 대조했습니다. 이 BE 커밋·실제 R2·배포 BE에 이 화면을 연결해 확인하지는 않았습니다(작성 시점). 이후 2026-12-17 운영 QA J6에서 글 작성·수정·삭제, 사진 첨부(1장·여러 장·한도·큰 파일·이미지 아님), 댓글, 좋아요, 언급, 알림 연동을 운영 화면으로 확인했습니다. [Notion 51 통합 QA 점검표](https://app.notion.com/p/439790e5641881cd9883d81161428668)
데이터 소스는 게시판과 같습니다(mock on 개발 서버 = 탭 메모리 mock, 그 외 = 앱 `apiClient`). 프로필 이미지는 `src/features/profile/profileImageSource.js`가 같은 규칙으로 고릅니다.

| 기능 | API | FE 동작 |
| --- | --- | --- |
| 게시글 이미지 임시 업로드 | P-3 `POST /post-images` multipart `file` | 고르면 바로 업로드. 선택 순서대로 자리를 먼저 만들고 동시에 올림(늦게 끝나도 자리 유지). 최대 5장(실패 항목 제외), 넘는 파일은 올리지 않고 안내 |
| 미리보기 | `GET /post-images/{id}/preview` (Bearer) | 공통 클라이언트 `responseType: 'blob'` → `URL.createObjectURL`. 응답 `url`(API origin 절대 주소)이 아니라 `VITE_API_BASE_URL` + imageId로 요청해 인증 인터셉터(재발급·1회 재전송)를 그대로 씀. 빼기·화면 종료 시 `revokeObjectURL` |
| 취소 | P-9 `DELETE /post-images/{id}` | 업로드 완료 항목 빼기 → P-9. 404(만료·이미 취소)는 조용히 끝, 그 밖의 실패는 첨부에서 빼고 "24시간 뒤 자동 삭제" 안내. 업로드 중 빼기는 요청 중단. 저장하지 않고 화면을 떠나면 임시 업로드를 P-9로 취소(최선 노력). 저장 응답 전에 떠나면 저장이 실패한 경우에만 취소 |
| 첨부·재배치·해제 | P-4/P-5 `imageIds` | 화면 순서 = position. ↑/↓ 버튼으로 순서 변경. P-4는 첨부가 있을 때만, P-5는 id·순서가 바뀐 경우에만 보냄(빈 배열 = 모두 해제). 업로드 중·실패 항목이 있으면 저장을 막음. 404 `IMAGE_NOT_FOUND`(만료 등)는 이미지 칸 문구, 다른 입력은 유지 |
| 첨부 이미지 표시 | P-2 `images[].url` (공개 `/content` 또는 레거시 공개 URL) | `<img src>` 그대로. `url`이 null(BE `public-base-url` 미설정)이면 자리만 표시 |
| 프로필 이미지 | M-3 `PUT /members/me/profile-image`, M-4 `DELETE` | `/profile`의 이미지 영역(SCRUM-38 화면이 재사용). 고른 파일 로컬 미리보기 → 바꾸기, 삭제는 확인 후. 실패해도 고른 파일·현재 이미지 유지 |
| 좋아요 | P-7 201 `{postId,isLiked,likeCount}`, P-8 204 | 상세에서 토글. 응답 전에 다른 글로 이동하거나 다시 조회하면 새 화면은 바로 누를 수 있고, 이전 요청의 늦은 응답은 반영하지 않음. P-8은 개수를 화면에서 1 줄임. 409 `ALREADY_LIKED`·404 `LIKE_NOT_FOUND`는 서버 상태에 맞춤. 비로그인은 로그인 링크 |
| 댓글 | R-1 목록(page, 오름차순)·R-2 작성·R-3 삭제 | 삭제 댓글은 "삭제된 댓글입니다" 자리 유지. D09(LF, 1~500 코드포인트). 작성 뒤 마지막 페이지로. `canDelete`일 때만 삭제(글 삭제와 같은 확인 창). 실패해도 입력 유지. 새 댓글 요청에도 새 글과 같은 규칙의 `Idempotency-Key`를 붙임(SCRUM-176) |
| 언급 | M-14 `GET /members?nickname&size` (회원 전용) | `@접두어` 입력 중(한글 조합 중 포함) 250ms 뒤 검색 → 고르면 검색한 `@접두어` 자리에 `@닉네임 ` 삽입. 본문에 `@닉네임` 토큰이 남은 회원만 `mentionMemberIds`로 보냄(뒤에 공백·문장부호·조사·`님`/`씨`는 허용, `@김`→`@김치`처럼 다른 글자가 이어지면 제외, 겹치면 긴 닉네임. 선택 안 한 닉네임이 조사와 같은 글자로 이어지는 경우(`@김이`)는 조사로 봄). 404 `MEMBER_NOT_FOUND`는 댓글 칸 문구 |
| 공유 | BE API 없음 (API 명세 v2: URL 복사와 기기 공유) | 상세 주소(`/board/posts/{id}`, 목록 필터 제외)를 클립보드에 복사. 실패하면 주소를 보여 주고 직접 복사. Web Share API가 있는 브라우저에는 `기기로 공유` 버튼(닫으면 아무 안내 없음, 실패하면 주소 복사로 전환) |

- 파일 규칙: JPEG·PNG·WebP, 장당 20,000,000바이트(같은 값 허용). FE 사전 검사(크기, 선언 형식이 비어 있지 않고 세 형식이 아닌 경우)는 안내용이며
  최종 판단은 서버 시그니처 판정(400 `INVALID_IMAGE`)·크기(413 `IMAGE_TOO_LARGE`)입니다. 선언 형식이 비어 있는 파일은 서버에 맡깁니다.
- multipart: `FormData`에 `file` 하나만 넣고 `Content-Type`을 지정하지 않습니다(`httpClient`가 FormData에는 붙이지 않음, boundary는 브라우저가 정함). 테스트로 고정.
- 오류 문구는 `describeImageError`·`describeCommentError`의 고정 문구만 쓰고 서버 `detail`은 표시하지 않습니다.
- mock: 게시글 mock이 P-3·P-9·preview·content·imageIds·P-7·P-8·R-1~R-3·M-14를, `src/mocks/profile/`이 M-1(이미지 필드)·M-3·M-4를 흉내 냅니다.
  첨부·프로필 이미지 주소는 탭 메모리 Blob의 object URL입니다(mock 가정, 실제 BE는 `/content`·공개 버킷 URL). 23번 글에 언급·삭제 자리·탈퇴 작성자 댓글이 있습니다.

남은 일·의존성:

- 로컬 BE(`424d449`)·로컬 저장소 연동은 PR #19 때 확인(SCRUM-35 댓글 기록). 이후 BE·FE 변경분의 실제 BE·R2·브라우저 연동은 대기였고(작성 시점, 운영에서는 위 12-17 QA로 확인됨), 로컬에서 쓰려면: 로컬 BE에서 `POST_IMAGE_STORAGE=local`과 `POST_IMAGE_PUBLIC_BASE_URL`(프록시를 쓰면 FE origin, 예 `http://localhost:5173`)을 켜야 P-3이 503이 아닙니다.
  `public-base-url`이 FE origin과 다르면 첨부 이미지 `<img>`는 교차 origin 요청(BE가 `Cross-Origin-Resource-Policy: cross-origin`을 붙임)이 됩니다.
- 브라우저 탭 닫기·새로고침으로 떠나면 P-9를 보내지 않습니다(BE가 24시간 뒤 만료 처리). 업로드 응답 전에 취소한 파일도 서버에 남았다면 만료에 맡깁니다.
- 끌어 놓기 재배치·이미지 확대 보기·업로드 진행률·EXIF 제거 없음. (작성 시점의 "디자인 미반영 최소 배치"는 v5.1 반영(SCRUM-128·132·157·170 등)으로 더는 맞지 않습니다.)
- 좋아요 취소(P-8) 뒤 개수는 다음 상세 조회 때 서버 값으로 맞춰집니다. 댓글 실시간 갱신 없음.
- 언급 대상 범위(본인 제외 등)는 BE가 팀 확인 전이라 좁히지 않습니다. 공유 API·OG 태그는 없습니다. 실제 모바일 기기의 공유 창은 확인하지 않았습니다.

## 프로필·팔로우 화면 (SCRUM-38)

BE `agrihungry-back-spring` origin/dev `424d449`의 `ProfileController`·`FollowController`·응답 DTO를 읽고 맞췄습니다. 실제 BE 연결로는 확인하지 않았습니다(작성 시점). 이후 2026-12-17~18 운영 QA에서 닉네임·소개 변경(1-13), 프로필 사진 올리기·바꾸기·지우기(1-14), 팔로우·언팔로우·목록(6-27), 남의 프로필·좋아요 누른 글(6-28)을 운영 화면으로 확인했습니다. [Notion 51 통합 QA 점검표](https://app.notion.com/p/439790e5641881cd9883d81161428668)
데이터 소스는 `src/features/profile/profileSource.js`(mock on 개발 서버 = 탭 메모리 mock, 그 외 = 앱 `apiClient`)입니다.

| 화면 | API | FE 동작 |
| --- | --- | --- |
| `/profile` (본인 전용) | M-1, M-2, M-3·M-4 | 비로그인은 로그인 안내만(API 호출 없음). 바뀐 필드만 PATCH, 비운 자기소개는 `null`. 409 `NICKNAME_DUPLICATED`는 닉네임 칸 |
| `/members/:memberId` (공개) | M-7 (선택 인증) | 이메일 등 본인 전용 값 없음. 로그인 상태가 바뀌면 다시 조회. 404 `MEMBER_NOT_FOUND`는 공통 404 |
| 작성글 / 좋아요한 글 | M-8 / M-9 `GET /members/me/liked-posts` | 둘 다 **페이지 번호**(`?tab=liked&page=2`). 좋아요한 글 탭은 `/profile`에만 |
| 팔로워 / 팔로잉 | M-11 / M-10 | **커서** "더 보기" |
| 팔로우 / 해제 | M-12 201 / M-13 204 | 409 `ALREADY_FOLLOWING`·404 `NOT_FOLLOWING`은 서버 상태에 맞춤. 성공 뒤 프로필 통계를 다시 조회 |

미확정·남은 일: Jira 선행 SCRUM-23·36·37 인수 대기(작성 시점. 세 이슈는 12월 4~6일에 완료 처리됨). 팔로잉·팔로워 커서(15 D14)와 자기소개 규칙(D13: 최대 255 유니코드 코드포인트, NUL·짝 없는 서로게이트 거부, 명시적 `null`은 삭제·필드 생략은 유지)은 2026-12-02 팀 결정(변경 가능)입니다.
좋아요한 글 공개 설정은 없습니다. 사진 업로드의 실제 저장소 검증(W21 합동)은 남아 있습니다(작성 시점. 이후 운영 화면의 사진 올리기·바꾸기·지우기는 위 QA 1-14에서 확인).

### 프로필 화면 배치 (SCRUM-103, 시안 v2 D1~D6)

- 내 프로필(SCRUM-103, SCRUM-169에서 바뀜): 제목 `프로필` → 요약 카드(사진·별명·소개·이메일·가입일, `작성 글`·`받은 좋아요`, `팔로잉 N명`·`팔로워 N명`, `수정` 버튼) → 계정 메뉴(`출하 지켜보기`·플러스 구독 줄은 각 스위치가 켜졌을 때만, `알림`, `공개 프로필 보기`, `비밀번호 변경`은 비밀번호가 있는 계정만) → 탭(`내가 쓴 글`·`좋아요 누른 글`·`팔로워 N명`·`팔로잉 N명`) → 목록 → `회원 탈퇴 안내 보기`. 로그아웃은 헤더의 계정 메뉴에 있고 프로필 화면에는 없습니다. 팔로우 목록은 별도 화면이 아니라 이 탭입니다.
- 프로필 수정은 같은 화면의 요약 카드 자리에서 바로 합니다(라우트 없음). `수정`을 누르면 카드가 사진(`사진 바꾸기`·`사진 지우기`)과 별명·자기소개 입력(`취소`·`저장`)으로 바뀌고, 고른 사진은 `저장`을 누를 때 함께 올라갑니다. 예전의 767px 이하 위 줄(`← 뒤로`·`프로필 수정`·`저장`)과 접기 상태는 없습니다.
- 저장하지 않은 별명·소개나 올리지 않은 사진이 있는 채로 다른 화면으로 가면 확인 창(`계속 수정`·`나가기`)을 띄웁니다(모든 폭). 탭 닫기·새로고침·주소창 이동은 같은 조건에서 브라우저의 기본 나가기 확인이 뜨고(SCRUM-105), 로그아웃은 묻지 않습니다.
- 회원 프로필(`/members/:memberId`)·비밀번호 변경·회원 탈퇴는 `meta.focused`입니다. 767px 이하에서 헤더·하단 탭 대신 위 줄(`← 뒤로`·제목)을 씁니다.

| `← 뒤로`를 누른 화면 | 가는 곳 |
|---|---|
| 회원 프로필 | 앱 안의 직전 화면. 직전이 없거나, 소셜 로그인 콜백이거나, 가드가 되돌려 보내는 화면(로그인 상태의 로그인·가입, 로그아웃 상태의 보호 화면)이면 게시판. 탭·페이지를 옮긴 뒤에는 한 단계 전 탭·페이지 |
| 비밀번호 변경, 회원 탈퇴 | 내 프로필. 직전이 내 프로필이면 그 이력으로 돌아가고, 아니면 지금 이력을 내 프로필로 바꿈 |

## 알림·공통 상태 화면 (SCRUM-104, 시안 v2 E1~E6)

- 알림 목록: 제목 `알림`과 `모두 읽음` → 읽지 않은 수 → 카드(종류 태그, `● 읽지 않음`/`읽음` 글자, 내용, 시각, 안내·버튼) → `알림 더 보기` 또는 `모든 알림을 확인했습니다.`. 읽지 않은 카드는 옅은 초록 바탕 + 초록 테두리 + 글자 표시를 함께 씁니다. 보관 기간 문구는 계약에 없어 두지 않습니다.
- 이동(SCRUM-105): `보기`를 누르면 읽음 처리를 보내고 결과를 기다리지 않고 이동합니다(`읽음 표시`는 이동 없이 읽음만). 게시글 대상(새 글·댓글·언급)은 게시글 상세(`/board/posts/:postId`), 팔로우는 회원 프로필(`/members/:memberId`)입니다. 게시글 상세에는 댓글 위치 이동이 없어 `commentId`는 쓰지 않습니다. 삭제된 글·탈퇴 회원은 대상 화면의 안내를 따르고, 대상이 없는 알림(`target` 없음·ID 없음)은 버튼 없이 안내만 합니다. 헤더·하단 탭의 알림 종은 알림 목록으로만 갑니다. 767px 이하에서 알림 목록에서 연 게시글 상세의 `← 뒤로`는 알림 목록으로 돌아갑니다(다른 진입, 이전/다음 글로 옮긴 뒤, 768px 이상의 `게시판 목록으로`는 게시판 목록).
- 불러오는 중(`LoadingState`, 홈·가격의 `SkeletonBlock`을 쓰는 구역은 제외): 안내 글자 + 뼈대 카드 3장(카드 안·가격 구역·알림 `더 보기`는 1장). 뼈대는 읽지 않고, 움직임 줄이기 설정에서는 멈춰 있습니다.
- 빈 상태: 둥근 사각 아이콘(줄표, 게시판 검색·필터 결과 없음은 `?`). 767px 이하는 카드 없이 둡니다.
- 오류: 다시 시도할 수 있으면 새로 고침 아이콘과 테라코타 `다시 시도`, 아니면 `!`와 채운 이동 버튼. 767px 이하의 403은 카드 없이 둡니다. 문구·버튼 목적지는 `errorPresentation.js` 그대로입니다.
- 로그인 유도: 로그인 필요 상태와 401은 아이콘 없이 제목·설명·채운 버튼, 비로그인 댓글 안내는 크림 상자입니다. 시안의 로그인 시트는 만들지 않았고 가드의 이동 규칙은 같습니다.
- 프로필 글 목록의 페이지 버튼은 767px 이하에서 한 줄입니다(팔로워·팔로잉은 `더 보기` 방식).

## 재사용 구성 요소

- `src/components/common/LoadingState.vue` / `EmptyState.vue` / `ErrorState.vue` — 공통 상태 화면
- `src/components/common/AsyncContent.vue` — status에 따라 위 세 화면과 정상 slot을 전환
- `src/composables/useAsyncData.js` — `status`, `data`, `error`, `run`, `retry` 제공
- `src/config/env.js` — 공개 환경 변수 단일 진입점 (`env.apiBaseUrl`, `isMockEnabled`, `mockEntryPath`)
- `src/api/httpClient.js` — `createHttpClient({ baseUrl, headers, credentials, env, interceptors })`, `get/post/put/patch/delete`·`stream` (Axios, 아래 "HTTP 클라이언트: Axios" 절).
  headers는 표준 HeadersInit(Headers·튜플·객체)이며 이름 대소문자와 무관하게 요청 > 클라이언트 기본 > 내장 Accept 순으로 덮어씀
  (한 source 안의 중복 이름은 Headers 표준대로 ", "로 합쳐짐, 잘못된 이름은 TypeError로 거부).
  JSON 직접 반환, 204·빈 본문은 `null`, 오류는 `ApiError`(HTTP status, problem+json `code`·`errors` 보존),
  네트워크 오류는 `kind: 'network'`, 취소는 원래 `AbortError`. 상대·절대 기본 경로, `query`(null 생략·배열 반복), `signal` 지원
- `src/api/client.js` — `VITE_API_BASE_URL` 기본 클라이언트 (`apiClient`). `interceptors` 옵션으로 인증 인터셉터(`src/auth/authInterceptors.js`) 연결.
  인터셉터가 던진 `ApiError`(재발급 실패)는 network 오류로 감싸지 않고 그대로 전달
- `src/api/errorPresentation.js` — `describeApiError(error)`: 401/403/404/503 등 화면 분류·고정 문구·재시도 여부·세션 의미
- `src/components/common/ApiErrorState.vue` — API 오류 공통 상태 화면 (`AsyncContent`가 `ApiError`를 받으면 자동 사용)
- `src/api/pagination.js`, `src/composables/usePageList.js` — 1부터 시작하는 번호 목록 (처음/이전/다음/마지막, 범위 밖 빈 페이지).
  응답 검증: page 1~2147483647 정수(BE Integer), size 1~100, totalElements·totalPages 0 이상 정수. 화면 종료 시 진행 중 요청 무효화
- `src/composables/useCursorList.js` — 커서 목록 (첫 요청 cursor 생략, nextCursor 그대로 전달, null이면 중단, 중복 요청·목록 혼합 방지)
- `src/api/contractChecks.js` — 계약 파일(`*Contract.js`)이 함께 쓰는 응답 형식 검사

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
- `axiosHttpClient` — 전송을 바꾸지 않은 운영 설정(Axios fetch 어댑터)으로 테스트 안의 HTTP 서버를 호출: 서버가 받는 헤더·본문, `credentials`, Bearer 부착, 만료 재발급 뒤 1회 재전송,
  재시도하지 않는 경우, `ApiError` 변환(problem+json·비JSON·연결 끊김), 취소, 스트림을 조각으로 읽기·취소 시 연결 종료
- `errorPresentation` — mock problem+json으로 401/403/404/503 분류·재시도·세션 의미, 서버 detail 미노출
- `pagination` — 처음/이전/다음/마지막, 범위 밖 빈 content, 빈 목록, 실패 후 재시도, 빠른 연속 이동
- `cursorList` — 알림·팔로워 첫/다음/마지막/빈 목록, nextCursor 그대로 전달, 실패 페이지 재시도, 중복 조작, 목록 혼합 방지, 팔로잉 재사용
- `priceSeries` — 내림차순→오름차순, 값 없음 null 유지(0 금지), 값 없음·빠진 날짜에서 선 끊기, 상태별 개수, 비교 불가
- `priceExplorer` — 지역→카탈로그·개요→기간 가격·예측·관련 글, 사라진 품목 대체, 빠른 지역·기간 변경 시 늦은 응답 무시, 미수집·결측·오류 재시도·예측
- `buildIsolation` — `NODE_ENV=development VITE_USE_MOCK=true` 빌드 + `check:build` 통과, 누출된 표식이 있으면 `check:build`가 실패하는지,
  개발 프록시 대상을 설정한 빌드도 통과하고 대상 주소가 번들에 없는지(있으면 `check:build` 실패, 주소 원문 미출력)
- `authSession` — 실제 `session.js`·`authInterceptors.js`·`httpClient.js`를 HTTP로 띄운 인증 mock + 브라우저 쿠키 저장소 대역 + Web Locks·BroadcastChannel 대역(두 탭)에 연결:
  메모리 보관·HttpOnly 쿠키, A-5/A-6 credentials·JSON `{}`, 한 탭 Promise 공유, 동시 만료 1회 재발급·1회 재전송, 재전송 최대 1회,
  FormData 재전송·스트림 미재전송, 대기 중 취소, 두 탭 동시 만료(잠금 있음/없음 대조), 갱신 중 로그아웃, 종료 뒤 늦은 응답, REUSED 전파,
  Web Locks 미지원, 503 유지·재시도, 코드 없는 503·타임아웃 차단, 첫 로딩, 로그아웃 503·연결 실패
- `authRefreshBarrier` — 같은 구성으로 회전 여부 불명확 뒤 origin 전체 차단: 잠금을 기다리던 탭(타임아웃·코드 없는 503, BroadcastChannel 유무),
  이후 새 탭 첫 로딩 무요청, 안전한 503은 차단하지 않음, 로그인 성공으로만 해제, 늦은 `refresh-uncertain`·`session-started` 알림,
  표식 읽기 실패와 저장소 없음(fail closed), 표식 쓰기 실패 시 A-5 전 차단(대기 탭·새 탭 무요청, 저장소 복구 후 로그인으로 복구),
  성공한 재발급의 요청 중 표식 해제(두 탭 차례 재발급 유지), 쿠키 없는 첫 방문 401은 표식 없음, 요청 중 비정상 종료 뒤 새 탭 무요청,
  표식 지우기 실패 시 이후 재발급 차단, 표식에 비밀 없음, 기본 `window.localStorage` 사용, Web Locks 요청 거부(SecurityError)
- `watchModel` (SCRUM-119) — 실측 상태 7종·예측 5종 문구, 그룹 요약(null이면 숨김), 이름·메모·출하일 규칙, WG-2/6/7 본문(바뀐 필드만·메모 지우기 null), 오류 코드별 문구
- `watchMock` (SCRUM-119) — API 모듈의 경로·메서드·본문·응답 검사, mock의 401·소유권 404·검사 순서·409 중복·제한·카탈로그 404·WG-2 롤백·WG-7 기준가 유지·정렬·가격 조회 꺼짐·표시 모드·오류 주입
- `watchSwitch` (SCRUM-119) — `VITE_SHIPMENT_WATCH` 꺼짐/켜짐 경로, 회원 전용 가드, 프로필 메뉴·가격 화면 진입 버튼, 항목 카드·실측·예측·그룹 카드·가격 화면 시트 SSR 렌더링
- `postContract` — D09(줄바꿈 정규화·코드포인트 길이·공백만 거부·NUL/짝 없는 서로게이트), 목록 query 해석·왕복, P-4/P-5 본문(바뀐 필드만), 상세 형식 검사
- `livePostSource` — 실제 BE 모드: P-1 query 이름·기본값 생략·공개 요청(Authorization 없음), P-2 Bearer, P-4 JSON 본문(imageIds 없음), P-5 바뀐 필드만, P-6 204,
  ProblemDetail status·code·errors 보존, BE 레코드와 다른 응답·SPA HTML은 parse 오류, I-1 404여도 게시글 API 동작
- `postMockContract` — 게시글 mock의 PostSummary·PostDetail 필드, page 1부터·범위 밖·400, 필터·검색·정렬(동률 처리), 이전/다음(전체 순서·끝 null),
  비회원/작성자/ADMIN 권한 표시, 401·403·404·503, 작성 201·Location·LF 정규화, 수정 생략/해제, 삭제 후 재연결, 품목이 가격 mock I-1과 같음, 인증 인터셉터 재발급 1회 재전송
- `postImageLifecycle` (SCRUM-35) — FormData Content-Type 미지정·boundary, blob 응답·오류, 미리보기 Bearer·재발급 재전송, 사전 검사와 서버 판단(400·413·503),
  선택 순서 유지·재배치, 최대 5장, object URL 생성·해제, P-9 취소(404 무시·실패 안내), 업로드 중 취소, 폼 종료 정리, 만료 미리보기 404,
  P-4/P-5 imageIds(첨부·재배치·해제·만료·남의 이미지 404), 프로필 M-3·M-4(교체·삭제·400·413·503·응답 형식)
- `postReactions` (SCRUM-35) — 좋아요 201/409/204/404·401, 댓글 목록(삭제 자리·언급·viewer별 권한)·작성(LF·언급 중복)·검증·삭제(403·관리자·404), M-14, 언급 삽입·전송 규칙, D09, 공유 주소
- `reactionActions` (SCRUM-35) — 좋아요 결과 반영(댓글 수 유지·409/404)·요청 세대(글 이동 뒤 독립 조작·늦은 응답·오류 무시), 언급 토큰 경계(겹치는 한글 닉네임·조사), 기기 공유(닫기·실패 구분), 언급 삽입 위치, 저장 중 폼 종료 때의 P-9 지연
- `socialLogin`·`socialLoginViews` (SCRUM-28) — 버튼 설정·A-7 주소, `status` 값, 콜백의 표시·표식 유무와 다른 계정 탭, A-5 실패, query 정리 순서, 두 화면 SSR 초기 렌더링
- `signup` — 입력 검증, A-1/A-2 중복·늦은 응답 무시·입력 변경 무효화·429, A-3 중복·약관·검증 오류 분류
- `signupDocuments` (SCRUM-21) — 가입 문서 설정 off/ready/invalid, 위험한 URL·버전 형식·작성일·시행일 검사, `documentVersion` 포함·제외, `TERMS_VERSION_MISMATCH`, 가입·문서 화면 SSR 초기 렌더링, 빌드 성공·실패
- `authPasswordChange` (SCRUM-28) — M-5: 새 토큰 반영·현재 기기 유지·다른 탭의 새 토큰, credentials·Bearer·비밀번호/토큰 비노출, 재로그인 필요 200, 400·503 두 종류(자동 재시도 없음),
  응답 유실·타임아웃, 만료 뒤 1회 재전송, 변경 도중의 늦은 401(같은 탭·다른 탭), 로그아웃·정보 지우기 뒤 늦은 응답, 이전 로그인·잠금 없음이면 무요청, 입력 검사와 안내 문구
- `authMockIsolation` — `vite.config.js`가 개발 서버 + mock on에서만 인증 mock을 연결하는지, 실제 Vite 개발 서버 mock on/off 응답
- `devApiProxy` — 프록시 대상 검사(스킴·loopback·origin만·계정 정보 거부, 오류에 원문 없음), 기본 꺼짐, build·preview 제외, mock 동시 사용 거부,
  실제 Vite 개발 서버(임의 포트) → 가짜 로컬 BE: JSON·`Set-Cookie`·`Cookie`·`Host`·`X-Forwarded-*` 전달, `/api` 밖 미전달, BE 꺼짐 502, 꺼짐 시 SPA HTML

## 인증 (SCRUM-23)

API 명세 v2 §1(A-1~A-6)과 "FE 재발급 기준안"을 구현했습니다. 자동 테스트는 개발용 mock과 브라우저 대역을 씁니다. 실제 백엔드·쿠키·Redis 확인의 범위
(격리 로컬 HTTP, 배포 HTTPS)와 남은 조건은 [SCRUM-23 인증 인수 근거](docs/scrum23-auth-acceptance.md)에 구분해 적었습니다. 이 문서는 Jira 완료 판정이 아닙니다.

- `src/auth/session.js` — 세션 상태. access token은 모듈 클로저(메모리)에만 두고 상태·URL·브라우저 저장소·로그에 남기지 않습니다.
  refresh는 HttpOnly 쿠키로만 오가며 JS가 읽지 않습니다(`credentials: 'include'`). A-5/A-6은 `Content-Type: application/json` + `{}`.
  흐름별 코드는 같은 폴더의 `sessionRefresh.js`(재발급·첫 로딩)·`sessionLogout.js`·`sessionPasswordChange.js`·`sessionExternalLogin.js`(외부 로그인 완료),
  응답 분류는 `sessionResponses.js`, 차단 표식·로그인 순번은 `refreshBarrier.js`에 있습니다.
- 첫 로딩에 공통 재발급(A-5) 1회. 쿠키가 없을 때의 401은 안내 없이 비로그인. 첫 로딩의 회전 여부 불명확은 "확인하지 못했습니다" 안내만(재로그인 강요 없음).
- 세션 안내는 탭의 실제 상태를 따릅니다. 토큰 없이 쿠키의 세션을 다시 얻은 탭은 이전 로그아웃·종료 안내를 지웁니다. 첫 로딩이 503이라 `다시 시도`를
  기다리는 탭은 다른 탭의 종료·불명확 알림이 오면 그 안내로 바꾸고, 표식 때문에 요청할 수 없으면 `다시 시도`가 재로그인 안내를 보여줍니다.
- 로그인(A-4)도 잠금 안에서 실행해 다른 탭의 재발급과 쿠키 갱신이 엇갈리지 않게 하고, `session-started`(토큰 없음, 로그인 순번만)를 알립니다.
  비로그인 탭은 새 쿠키로 세션을 가져오고, 이전 세션 토큰을 가진 탭은 그 로그인을 끝냅니다(다른 계정 상태를 이어 쓰지 않음).
  그 로그인 뒤의 쿠키로 이미 세션을 얻은 탭은 늦게 도착한 알림을 무시합니다(localStorage `agrihungry-auth-login-seq`, 잠금 안에서만 증가하는 정수).
- 만료 응답을 받은 요청의 토큰이 이미 지워졌다면(로그아웃·다른 탭 종료·이 탭 정보 지우기) 재발급하지 않습니다(세션 부활 방지).
- `src/auth/authInterceptors.js` — `apiClient`의 Axios 인터셉터. 401 `AUTH_TOKEN_EXPIRED`에서만 재발급 후 원 요청을 **한 번만** 다시 보냅니다.
  401 `AUTH_UNAUTHORIZED`는 세션 종료. 로그인·재발급·로그아웃은 인터셉터 없는 별도 클라이언트(`authClient`)라 재귀하지 않습니다.
- 한 탭: 진행 중 재발급 Promise 공유. 여러 탭: Web Locks(`agrihungry-auth-session`)로 재발급·명시적 로그아웃 직렬화.
  잠금을 얻은 뒤 세션 세대·토큰을 다시 확인하고, 세션이 끝난 뒤 도착한 응답은 버립니다(로그아웃을 되살리지 않음).
- 토큰을 가진 탭의 재발급(만료 응답·`다시 시도`)은 쿠키가 같은 로그인의 것일 때만 보냅니다(로그인 순번이 같거나 그 사이 비밀번호 변경만 있었음,
  `agrihungry-auth-password-chain`에 정수만 기록). 다른 로그인이 있었으면 알림 전이라도 요청 없이 이전 세션을 끝냅니다. 지금 쿠키의 세션을
  가져오는 것은 토큰이 없는 탭(첫 로딩·로그인 알림 등)뿐이며, 이전 로그인으로 보낸 요청은 새 로그인의 토큰으로 다시 보내지 않습니다.
- 명시적 로그아웃(A-6)도 같은 대조를 합니다(SCRUM-28). 누른 로그인과 지금 쿠키의 로그인이 다르면 **보내지 않고** 이 탭의 이전 로그인만
  끝냅니다(`로그아웃했습니다` 표시·다른 탭 알림 없음, 이전 로그인의 서버 세션은 만료까지 남을 수 있음). 순번을 읽을 수 없으면 로그인 상태를
  유지하고 보내지 않았음을 알립니다. 실패한 로그아웃의 `다시 시도`에도 같은 대조를 적용합니다.
- 세션 종료(로그아웃 성공, A-5의 `AUTH_UNAUTHORIZED`·`AUTH_REFRESH_REUSED`, 보호 요청의 `AUTH_UNAUTHORIZED`)는 `BroadcastChannel`(`agrihungry-auth`)로 다른 탭에 알립니다. 메시지에는 종류·사유(보호 요청의 401은 로그인 순번도)만 있습니다.
  보호 요청의 401 알림은 그보다 **뒤의 로그인**으로 세션을 얻은 탭에는 적용하지 않습니다(SCRUM-28, 이전 세션 탭의 늦은 401). 순번이 같거나 모르면 종료합니다.
- Web Locks 미지원(예: `http://<LAN IP>`처럼 보안 컨텍스트가 아닌 주소)·잠금 요청 거부(SecurityError)·localStorage 접근 불가
  → 첫 로딩은 안내 없이 비로그인, 로그인·로그아웃은 잠금 없이 가능, 만료 시 자동 재발급 없이 재로그인 안내. 거부된 탭은 잠금을 다시 요청하지 않습니다.
- 재발급 503: problem+json `AUTH_STATE_UNAVAILABLE`이면 세션 유지 + 일시 장애 안내 + `다시 시도`. 이 응답은 회전을 시작하지 않았다는 **가정**(아래 팀 확인 대상)이며 차단 표식을 남기지 않습니다.
  코드 없는 503(프록시)·타임아웃(8초)·연결 끊김·기타 응답은 회전 여부 불명확 → 같은 쿠키로 자동 재시도하지 않고 재로그인 안내.
- 불명확 차단은 origin 전체에 적용됩니다. 모든 재발급은 잠금을 얻은 뒤 localStorage `agrihungry-auth-refresh-barrier`를 읽고, 값이 있으면 보내지 않습니다.
  A-5를 보내기 **전에** 잠금 안에서 요청 중 표식(`{"v":1,"at":<ms>,"pending":true}`, 토큰·쿠키·계정·세션 식별자 없음)을 쓰고 다시 읽어 확인합니다.
  쓰기가 확인되지 않으면(용량 초과 등) A-5를 보내지 않고 재로그인을 안내합니다(`storage-unavailable`, 쿠키는 소비되지 않음).
  결과가 확정이면(성공, 401, 안전한 503 가정) 잠금을 놓기 전에 표식을 지우고, 타임아웃·연결 끊김·코드 없는 503·잘못된 200·응답 전 탭 종료 등 불명확이면
  `{"v":1,"at":<ms>}`로 남깁니다(바꾸지 못해도 요청 중 표식이 남아 차단). 그래서 이미 잠금을 기다리던 탭, 새로 연 탭, 새로고침한 탭, 비정상 종료 뒤의 첫 로딩도
  소비됐을 수 있는 쿠키를 보내지 않습니다(BroadcastChannel `refresh-uncertain` 알림은 열린 탭의 화면을 맞추는 보조 수단일 뿐).
  남은 표식은 잠금 안에서 성공한 명시적 로그인(A-4)만 지웁니다. 실패한 로그인·로그아웃·시간 경과로는 지우지 않고, 읽을 수 없거나 형태가 다른 값,
  지우기 실패도 차단으로 봅니다(fail closed). 늦게 도착한 `refresh-uncertain`은 표식이 없거나 요청 중 표식이면 무시합니다(그 뒤의 새 로그인을 끝내지 않음).
- 로그아웃은 만료된 것으로 아는 access를 보내지 않고, `AUTH_TOKEN_EXPIRED`를 받으면 재발급(쿠키 회전) 없이 refresh 쿠키만으로 한 번 더 보냅니다
  (mock은 만료 access를 거절하는 엄격한 변형으로 구현).
- 로그아웃 503·연결 실패: 서버 폐기를 주장하지 않고 로그인 상태 유지 + `로그아웃 다시 시도`(A-6은 이미 끝난 세션에도 204) 또는 `이 탭에서만 로그인 정보 지우기`.
- 회원가입: 이메일·닉네임은 입력칸을 벗어날 때(blur) A-1/A-2 확인(별도 `중복 확인` 버튼 없음, SCRUM-92). 확인에 실패하면 `가입하기`를 누를 때 다시 확인. 입력이 바뀌면 이전 결과·진행 중 요청을 무효화하고 늦은 응답은 버립니다.
  제출 시 확인되지 않은 값은 다시 확인, 제출 중 입력·버튼 비활성(중복 제출 방지). A-3의 `EMAIL_DUPLICATED`·`NICKNAME_DUPLICATED`·`TERMS_REQUIRED`·`INVALID_INPUT`은
  정해진 문구로 필드에 연결(서버 원문 미표시). 가입 성공 → `/login` 이동(완료 안내는 메모리로 전달, URL에 이메일 없음).
  MVP는 마케팅을 발송하지 않으므로(D02) 수신 동의 입력이 없고 A-3 `agreements.marketing`은 항상 false입니다.
  문서 링크와 `agreements.documentVersion`은 세 빌드 변수를 모두 올바르게 설정했을 때만 연결하며 기본은 꺼짐입니다(꺼져 있어도 가입 가능).
  저장소의 문서 v1(`/legal/v1/terms`, `/legal/v1/privacy`)은 2026-12-04에 작성했고, 시행일은 공개 배포 때 `VITE_SIGNUP_EFFECTIVE_DATE`로 정합니다.
  v2(`/legal/v2/terms`, `/legal/v2/privacy`)는 2026-12-15에 작성했고 시행일 변수는 `VITE_SIGNUP_EFFECTIVE_DATE_V2`입니다(2026-12-15에 시행·전환됨).
  v3(`/legal/v3/terms`, `/legal/v3/privacy`)는 탈퇴한 지 30일이 지난 회원의 개인정보 정리를 반영해 2026-12-15에 작성했고 시행일 변수는 `VITE_SIGNUP_EFFECTIVE_DATE_V3`입니다(2026-12-16에 시행·전환됨, SCRUM-144. BE 저장소 `docs/design/wbs.md`·`gantt.md`의 운영 확인 기록, 12-17 운영 QA 1-3은 문서 v3 동의로 가입).
  `TERMS_VERSION_MISMATCH`는
  새로고침 안내 + 동의 해제 + 제출 차단입니다(자동 재전송 없음). [가입 문서 동의 연결](docs/signup-document-consent.md)
- 소셜 로그인은 시작 버튼(기본 꺼짐)과 콜백 화면까지 있습니다([소셜 로그인과 콜백](docs/scrum28-oauth-callback.md)). 소셜 최초 가입(A-9)과 가입 이메일 확인(A-13·A-14) 화면은 콜백 뒤에 있습니다([소셜 가입](docs/scrum28-social-signup.md)). 실제 제공자·BE와 맞물린 확인은 작성 시점에는 하지 않았고, 2026-12-17 운영 QA(3-1~3-9)에서 Google 가입·재로그인·탈퇴를 확인했습니다(네이버는 실행하지 않음). 비밀번호 찾기·재설정은 화면이 있고 기본 켜짐입니다(아래). 회원 탈퇴는 비밀번호 계정이 기본이고, 소셜 전용 계정은 `VITE_SOCIAL_WITHDRAWAL=true`일 때만 됩니다(아래).

### 인증 화면 배치 (SCRUM-101, 시안 v2 A1~A5)

로그인·회원가입·비밀번호 찾기/재설정·소셜 가입은 767px 이하에서 헤더와 하단 탭을 숨기고 고정된 위 줄(`← 뒤로`·화면 제목)을 씁니다. 768px 이상은 헤더가 있는 카드 배치이고 `← 뒤로`는 없습니다. 흐름·검증·요청은 바뀌지 않습니다.

| `← 뒤로`를 누른 화면 | 가는 곳 |
|---|---|
| 로그인 | 앱 안의 직전 화면. 직전이 없거나, 로그인이 필요한 화면(가드가 다시 로그인으로 보냄)이거나, 다른 인증 화면이면 홈. `redirect` 주소는 목적지로 쓰지 않음 |
| 회원가입, 비밀번호 찾기 1단계, 소셜 가입(코드 단계 밖) | 로그인. 직전이 로그인이면 그 이력으로 돌아가고(`redirect` 유지), 아니면 지금 이력을 로그인으로 바꿈 |
| 비밀번호 찾기 2단계(코드), 소셜 가입 코드 단계 | 이메일 입력 단계(`이메일 다시 입력`과 같음) |
| 비밀번호 재설정(3단계) | 처음 단계(`처음부터 다시 하기`와 같음) |

- 회원가입·소셜 가입에서 입력(소셜 가입은 코드 단계 포함)이 있는 채로 앱 안에서 나가면 확인 창(`계속 입력`·`나가기`)을 띄웁니다(모든 폭). 문서 `내용 보기`는 새 창이라 입력이 유지됩니다. 탭 닫기·새로고침·주소창 이동(문서 버전 불일치 때의 `새로고침` 버튼 포함)은 같은 조건에서 브라우저의 기본 나가기 확인이 뜨며(SCRUM-105), 입력은 어디에도 저장하지 않습니다.
- 로그인의 비밀번호 칸에는 `글자 보기`(`aria-pressed`)가 있고 제출하면 다시 가립니다. 비밀번호 찾기는 767px 이하에서는 비밀번호 칸 아래, 768px 이상에서는 아래 이동 줄에 있습니다.
- 시안과 다른 점: `중복 확인` 버튼(SCRUM-92), 가입의 `비밀번호 다시 입력`, `필수 약관 모두 동의`는 만들지 않았고, 소셜 버튼 문구는 `Google로 계속하기`·`네이버로 계속하기`를 유지합니다.

### 비밀번호 변경 (M-5, SCRUM-28) — `/profile/password`

내 프로필의 계정 메뉴 `비밀번호 변경`(비밀번호가 없는 계정에는 숨김). `PATCH /members/me/password` + Bearer + `{currentPassword, newPassword}`, `credentials: 'include'`.
새 비밀번호는 10자(코드포인트) 이상·UTF-8 72바이트 이하(D03)를 화면에서도 확인합니다. 비밀번호는 화면 입력과 요청 본문에만 있고 결과가 정해지거나 화면을 벗어나면 지웁니다.

| 응답 | 처리 |
| --- | --- |
| 200 `{accessToken, tokenType, expiresIn}` | 잠금 안에서 새 토큰 반영 + 로그인 순번 증가, 이 기기 로그인 유지. 다른 탭은 새 쿠키로 새 토큰을 받음 |
| 200 `{passwordChanged: true, reauthenticationRequired: true}` | 모든 탭 종료, 로그인 화면 + "새 비밀번호로 다시 로그인" |
| 503 `PASSWORD_CHANGE_OUTCOME_UNKNOWN` | 세션·쿠키 유지, 자동 재시도 없음, 로그아웃 후 새 비밀번호 확인 안내. 이후 401이면 같은 취지의 안내로 종료 |
| 503 `AUTH_STATE_UNAVAILABLE`, 400, 429 | 변경 없음, 세션 유지, 폼에 안내 |
| 401 `AUTH_TOKEN_EXPIRED` / `AUTH_UNAUTHORIZED` | 공통 재발급 뒤 1회만 다시 보냄 / 세션 종료 |
| 타임아웃(15초)·연결 끊김·코드 없는 5xx·형태가 다른 2xx | 쿠키 회전 여부 불명 → 불명확 표식 + 세션 종료, 새 비밀번호 → 기존 비밀번호 순으로 확인 안내 |

- 재발급·로그인·로그아웃과 같은 Web Locks 안에서 보냅니다. Web Locks·localStorage를 쓸 수 없으면 **보내지 않습니다**. 보내기 전에 로그인 순번이 이 탭의 로그인과 같은지 확인합니다.
- 서버는 커밋 즉시 이전 access를 거절하므로, 응답을 기다리는 동안 그 토큰의 401(같은 탭의 다른 요청, 같은 로그인의 다른 탭 알림)은 보류합니다. 새 토큰을 받으면 버리고, 받지 못하면 적용합니다.
  명시 로그아웃 알림은 보류하지 않으며, 세션이 끝난 뒤 도착한 M-5 응답은 반영하지 않습니다.
- 탭 알림은 `session-started`(`reason: 'password-changed'`, 순번)이며 토큰·비밀번호는 없습니다. 바로 이전 순번의 세션을 가진 탭(또는 그 변경 도중 401로 잃은 탭)만 따라오고, 로그아웃·정보 지우기한 탭은 되살리지 않습니다.

### 비밀번호 찾기·재설정 (A-10~A-12, SCRUM-28) — `/password-reset`, 기본 켜짐

**설정:** 기본 켜짐. 끄려면 `VITE_PASSWORD_RESET=false`(`.env.example` 참고, 명시적으로 `false`일 때만 꺼짐: 대소문자·앞뒤 공백은 무시하고, 설정이 없거나 비어 있거나 `true`·`1`·`yes`·오타 등 그 밖의 값은 모두 켜짐, 빌드 때 정해짐). 꺼져 있으면 로그인 화면에 링크가 없고 `/password-reset`은 라우터에 등록되지 않아 "페이지를 찾을 수 없습니다" 화면이 나옵니다.
**운영 BE의 메일 발송은 켜져 있습니다(2026-12-04부터). 2026-12-06에 개발 단계라는 이유로 기본을 켜짐으로 바꿨습니다. 가입 문서 v1의 "재설정(이메일 발송) 기능은 현재 제공하지 않습니다" 문장은 v1에 그대로 두고 v2(SCRUM-141)에서 바로잡았습니다.** 발송 수단이 꺼진 환경(BE `PASSWORD_RESET_MAIL_ENABLED=false`)에서는 A-10이 503 `PASSWORD_RESET_UNAVAILABLE`이고, 화면은 그 오류를 그대로 안내합니다.
(꺼짐 빌드에도 화면 코드 조각은 번들에 있으나 어디에서도 연결되지 않습니다.)

흐름(한 화면, 단계마다 제목·첫 입력으로 포커스 이동, 안내는 `role="status"`, 오류는 `role="alert"`+`aria-describedby`):
① 이메일 → `POST /auth/password-reset/codes` ② 6자리 코드(`inputmode="numeric"`, `autocomplete="one-time-code"`) → `POST …/verifications`
③ 새 비밀번호 + 확인 → `PATCH /auth/password-reset` ④ 로그인 화면으로 이동, "비밀번호를 바꿨습니다. 새 비밀번호로 로그인해 주세요."(가입 완료 안내와 같은 방식, 메모리 전달, 주소에 값 없음).
자동 로그인은 없고 요청에 쿠키를 보내지 않습니다(`credentials: 'omit'`). 새 비밀번호 규칙은 비밀번호 변경과 같습니다(10자 이상, 72바이트 이하).

- 코드 5분·발급별 실패 5회·재전송 간격 60초·재전송하면 이전 코드 무효·resetToken 10분 일회용(Notion D07, BE `PasswordResetStore`·`AuthRateLimiter` 기준). 남은 시간은 눈에만 보이고(`aria-hidden`) 스크린 리더에는 1분 이하일 때만 알립니다. 0이 되면 화면에 "코드 시간이 지났습니다"를 보이고(`role="status"`) 코드 확인 버튼을 잠그며, 눌러도 요청 없이 같은 안내를 합니다. 다시 보내기는 60초(429면 서버가 말한 시간) 동안 잠기며 요청도 보내지 않습니다. 대기 시간은 오류 문구와 같은 단위(`14분 뒤`)로 보입니다.
- 2단계에는 입력한 이메일을 그대로 보여 줍니다(오타 확인용, 가입 여부와 무관). 3단계에는 비밀번호 관리자가 계정을 알 수 있게 같은 이메일을 `autocomplete="username"` 읽기 전용 칸으로 둡니다. 다시 보내기가 성공하면 코드 입력칸으로 포커스가 옵니다. `aria-invalid`는 입력 값 때문에 생긴 오류(형식·틀린 코드·비밀번호 조건)에만 붙고 연결·서버 장애·요청 제한·만료에는 붙지 않습니다.
- **"이메일 다시 입력"(2단계 → 1단계)**: 같은 이메일로 다시 요청하고 앞서 보낸 코드의 남은 시간을 알며 아직 유효하면 요청 없이 2단계로 돌아옵니다(남은 시간·재전송 잠금·실패 횟수 유지. 서버는 같은 이메일 재발급을 60초 동안 429로 막고 이전 코드는 그대로 유효합니다). 남은 시간을 모르는 코드(429 뒤 "이미 받은 코드 입력"·재전송 응답 유실)는 유효한지 말할 수 없으므로 누른 보내기를 실제로 요청하고 결과(202·429)에 따라 안내합니다. 다른 이메일이면 새로 시작합니다. 이 화면에서 이미 코드 확인에 성공한 이메일은(서버가 그 코드를 지웠으므로) 429여도 "이미 받은 코드 입력"을 권하지 않고 대기 시간만 안내합니다(새로고침 뒤에는 알 수 없어 권합니다).
- **1단계가 429**(새로고침 뒤 같은 이메일을 다시 요청한 경우 등): "방금 코드를 보냈거나 요청이 많습니다. N 뒤에 다시 보낼 수 있습니다"와 함께 **"이미 받은 코드가 있으면 입력하기"** 버튼을 보여 코드 단계로 갈 수 있게 합니다(요청 없음). 이때 남은 시간·실패 횟수는 알 수 없으므로 남은 시간을 보이지 않고 "코드는 받은 지 5분 동안 쓸 수 있습니다"만 안내하며, FE가 추정해 입력을 잠그지 않고 서버 응답만 따릅니다(429는 가입 여부와 무관하게 오므로 계정이 있는지 드러내지 않습니다).
- **재전송 응답이 유실되거나 서버 오류로 끝난 경우**(연결 실패·응답 해석 실패·코드 없는 502·504 등 5xx·503 `AUTH_STATE_UNAVAILABLE`. BE는 저장 전 대상 조회와 Redis 저장에서 같은 코드로 실패해 가를 수 없다. 저장될 수 없는 503 `PASSWORD_RESET_UNAVAILABLE`·429·400은 제외): 서버가 새 코드를 발급했는지 모르므로 이전 발급의 실패 횟수·만료 시각으로 입력을 잠그지 않고(같은 "시간을 모름" 상태) 서버 응답을 따릅니다. "새 코드가 이미 보내졌을 수 있습니다"를 안내합니다.
- 안내는 계정이 있는지 알려 주지 않습니다(A-10은 가입 여부와 무관하게 같은 202): "가입된 이메일이면 인증 코드를 보냈습니다."
- 코드·새 비밀번호·재설정 토큰은 메모리에만 있고(토큰은 `createPasswordResetFlow` 안에만, 화면 상태에 없음) 저장소·주소·로그에 쓰지 않습니다. 화면을 떠나면 진행 중 요청을 취소하고 입력·토큰을 지우며, 늦은 응답은 버립니다. 요청 중 같은 단계의 중복 제출은 무시합니다.
  입력 중에는 `unsavedInput`에 등록해 로그인 복원이 끝나도 라우터가 이 화면에서 옮기지 않습니다. 로그인 상태에서는 로그인·가입처럼 홈으로 보냅니다(`guestOnly`).

| 상황 (서버 코드) | 화면 문구 요지 | 다음 행동 |
| --- | --- | --- |
| A-10 503 `PASSWORD_RESET_UNAVAILABLE` | 비밀번호 찾기를 지금은 사용할 수 없습니다. 나중에 다시 이용해 주세요 | 없음 |
| 429 (+`Retry-After`) | 방금 코드를 보냈거나 요청이 많습니다. N초·분 뒤에 다시 보낼 수 있습니다 | 다시 보내기는 그 시간까지 잠김. 1단계면 "이미 받은 코드가 있으면 입력하기"(이 화면에서 이미 확인에 쓴 코드가 있는 이메일은 제외) |
| A-11 `RESET_CODE_INVALID` | 코드가 맞지 않습니다. 남은 기회는 N번입니다 | 다시 입력 |
| 같은 발급에서 5번 틀림(FE가 셈) | 코드를 5번 틀려서 이 코드는 더 쓸 수 없습니다 | 인증 코드 다시 받기 |
| A-11 `RESET_CODE_EXPIRED`(또는 만료 뒤 `RESET_CODE_INVALID`) | 코드 사용 시간이 지났습니다. "인증 코드 다시 보내기"를 눌러 주세요 | 다시 보내기 |
| 형식이 틀린 코드 (FE 검사 / 400 `INVALID_INPUT`) | 인증 코드는 숫자 6자리입니다 | 요청 없음·실패 횟수 불산입 |
| A-12 `RESET_TOKEN_INVALID` (앞선 오류 없음, 또는 결과를 모르는 시도 뒤) | 인증 시간이 지났거나 이미 쓴 인증입니다. 처음부터 다시 해 주세요 (이미 바뀌었다면 새 비밀번호로 로그인해 보세요) | 이메일 단계로 |
| A-12 `RESET_TOKEN_INVALID` (바로 앞 시도가 `AUTH_STATE_UNAVAILABLE`뿐) | 비밀번호가 바뀌지 않았습니다. 처음부터 다시 해 주세요 | 이메일 단계로 |
| A-12 `PASSWORD_RESET_OUTCOME_UNKNOWN` | 바뀌었는지 확인하지 못했습니다. 먼저 새 비밀번호로 로그인해 보세요. 안 되면 처음부터 다시 | 자동 재전송 없음 |
| A-12 503 `AUTH_STATE_UNAVAILABLE` | 서버가 잠시 바쁩니다. 잠시 뒤에 다시 눌러 주세요. 계속 안 되면 처음부터 다시 해 주세요 | 같은 단계에서 다시, "처음부터 다시 하기" |
| 그 밖의 503 `AUTH_STATE_UNAVAILABLE` 등 | 서버가 잠시 바쁩니다. 잠시 뒤에 다시 눌러 주세요 | 같은 단계에서 다시 |
| 연결 실패 | 서버에 연결할 수 없습니다. 인터넷 연결을 확인하고 다시 눌러 주세요 | 같은 단계에서 다시 |

BE 계약과 지시서의 차이(BE 코드를 따름): (1) "실패 횟수 초과"를 알리는 별도 오류 코드가 없다. 5번째 실패에 서버가 코드를 지우지만 응답은 그때도 `RESET_CODE_INVALID`이고 이후도 같으므로, FE가 발급별 실패를 세어 안내한다(다른 탭·기기의 시도는 알 수 없다).
(2) A-11에는 요청 제한(429)이 없고, 429는 A-10에만 온다(이메일 3회/15분·IP 20회/시간·같은 이메일 60초). (3) A-12의 `AUTH_STATE_UNAVAILABLE`은 토큰을 이미 소비한 뒤(트랜잭션 시작·갱신 실패)에도 나며 그때 비밀번호는 바뀌지 않는다. BE는 소비한 토큰을 되살리지 않으므로 같은 토큰 재시도는 반드시 `RESET_TOKEN_INVALID`다. 그래서 이 오류 뒤 안내는 "잠시 뒤 다시 눌러 주세요. 계속 안 되면 처음부터"이고, 이어서 온 `RESET_TOKEN_INVALID`는 "비밀번호가 바뀌지 않았습니다. 처음부터 다시 해 주세요"다. "이미 바뀌었을 수 있다"는 앞선 오류 없이 온 토큰 무효와 결과 불명(연결 실패·코드 없는 5xx가 낀 경우 포함)에만 쓴다. `commit` 실패만 `PASSWORD_RESET_OUTCOME_UNKNOWN`(결과 불명)이다.

**개발 mock**(`VITE_USE_MOCK=true`): 인증 mock이 A-10~A-12를 처리합니다. 계정이 있는 이메일(`mock-farmer@example.test` 등)의 인증 코드는 항상 `123456`이고(실제 메일 없음), 없는 이메일은 같은 202를 받지만 어떤 코드도 맞지 않습니다(BE와 같음).
틀린 코드 5번 → 횟수 초과, 같은 이메일을 60초 안에 다시 보내면 429(`Retry-After`). `/dev/auth`의 버튼: 다음 코드 요청 503(발송 불가)·429(30초), 다음 코드 확인 만료, 다음 재설정 토큰 무효·503(토큰 소비 전)·503(토큰 소비 후, 같은 토큰은 토큰 무효)·결과 불명(미반영/반영됨).
화면은 `VITE_USE_MOCK=true npm run dev`(PowerShell: `$env:VITE_USE_MOCK='true'; npm.cmd run dev`)로 확인합니다(기본 켜짐이라 재설정 설정은 필요 없습니다). mock은 `src/` 밖에 있어 번들에 들어가지 않습니다(`check:build`가 조작 이름·mock 오류 본문을 검사).
테스트: `tests/passwordReset.test.mjs`(흐름·오류 문구·실제 mock 연동), `tests/passwordResetView.test.mjs`(설정 기본 켜짐·`false`일 때만 꺼짐, 라우트 등록, 화면 마운트 동작).

### 회원 탈퇴 (M-6, SCRUM-89) — `/profile/withdrawal`

내 프로필의 `회원 탈퇴 안내 보기`(눈에 띄지 않는 작은 링크). 화면: 탈퇴하면 생기는 일 안내 → `위 내용을 확인했고 탈퇴에 동의합니다` → `현재 비밀번호` →
`탈퇴하기`(위험 색) → 화면 안 확인 단계(`취소`가 앞, `네, 탈퇴합니다`) → 요청. 폼의 `취소`는 프로필로, 확인 단계의 `취소`(Esc 포함)는 폼으로 돌아갑니다(입력 유지).
`POST /members/me/withdrawal` + Bearer + `{"agreed": true, "password": "<현재 비밀번호>"}`(공백을 다듬지 않음), `credentials: 'include'`. 한 번만 보내며 자동 재시도는 없습니다.
M-1의 `hasPassword`가 `false`인 소셜 전용 계정에는 비밀번호 폼을 보이지 않습니다. `VITE_SOCIAL_WITHDRAWAL`이 꺼져 있거나(기본) `socialProviders`에 google·naver가 없으면 "지금은 이 화면에서 탈퇴할 수 없다"는 안내만 보이고, 그 밖에는 아래 "소셜 계정의 탈퇴"를 씁니다.

#### 소셜 계정의 탈퇴 (SCRUM-28, `VITE_SOCIAL_WITHDRAWAL=true`)

계약은 BE `docs/deployment/SCRUM-27-social-withdrawal.md`를 따릅니다. 요청은 모두 Bearer + `credentials: 'include'`입니다.

1. `/profile/withdrawal`: 안내 → 동의 → `Google로 본인 확인`/`네이버로 본인 확인` → M-15 `POST /auth/oauth2/{provider}/reauth`(본문 없음) → `authorizationUrl`이 계정 정보 없는 절대 https일 때만 최상위 이동(개발 서버는 같은 origin·loopback http도 허용).
2. 복귀 `/auth/oauth/reauth?status=…`: `status`만 읽고 주소에서 바로 지웁니다. 세 값이 아니면 `FAILED`. 앱 첫 로딩의 A-5로 같은 세션이 복구되기를 기다리며, 로그인 상태가 아니면 요청 없이 "다시 로그인한 뒤 처음부터"를 안내합니다(자동으로 로그인 화면에 보내지 않음).
3. `SUCCESS`: M-17 `{}`. `NEED_EMAIL_CODE`: `코드 받기` → M-18 `{}` → 6자리 코드 → M-17 `{code}`. `FAILED`: 안내와 `처음부터 다시`.
4. 마지막 확인 `네, 탈퇴합니다`를 눌러야만 M-6 `{agreed:true, reauthToken}`을 보냅니다. 증명 시간(`expiresIn`)이 지나면 보내지 않습니다. 완료 뒤는 비밀번호 경로와 같습니다.

`reauthToken`과 코드는 메모리에만 두고, 어떤 요청도 자동으로 다시 보내지 않습니다(인증 단계의 `AUTH_TOKEN_EXPIRED`만 기존처럼 재발급 뒤 한 번). 새로고침하면 처음부터입니다. BE 설정 `OAUTH_WITHDRAWAL_REAUTH_FE_CALLBACK_URL`의 경로는 `/auth/oauth/reauth`여야 합니다.

**확인하지 않은 것:** 실제 BE·Google·네이버와의 왕복, 운영 메일(작성 시점. 이후 2026-12-17 운영 QA 3-7에서 Google 본인 확인 → 이메일 코드 → 탈퇴 왕복을, 2-4에서 비밀번호 재설정 메일 도착을 확인했고 네이버는 실행하지 않았습니다. [Notion 51 통합 QA 점검표](https://app.notion.com/p/439790e5641881cd9883d81161428668)). **운영에서 켜기 전 필요:** BE 기동 조건과 운영 승인(`.env.example`의 `VITE_SOCIAL_WITHDRAWAL` 주석). 검증된 이메일이 없는 계정의 복구 절차와 문의 경로는 정해지지 않았습니다.

개발 mock: `VITE_USE_MOCK=true` + `VITE_SOCIAL_WITHDRAWAL=true`로 실행하고 `mock-social@example.test` / `mock-pass-1234`로 로그인합니다. 가짜 제공자 화면에서 세 결과를 고르고, 메일 코드는 `654321`입니다. 오류는 `/dev/auth`의 `다음 소셜…`·`다음 탈퇴…` 버튼으로 냅니다.

| 응답 | 처리 |
| --- | --- |
| 204 | 이 탭의 로그인 정리(토큰 폐기·알림 SSE 종료, 서버 로그아웃 요청 없음), 다른 탭에도 종료 알림(`reason: 'withdrawn'`), 홈으로 이동 + "탈퇴가 완료되었습니다" |
| 400 `INVALID_CURRENT_PASSWORD` | 비밀번호 칸 오류(칸을 비움), 동의 표시 유지 |
| 400 `REAUTH_REQUIRED` | 소셜 계정 안내(탈퇴할 수 없음) |
| 400 `INVALID_INPUT` / 그 밖의 4xx | 칸별 안내 또는 "탈퇴는 처리되지 않았습니다" |
| 429 `TOO_MANY_REQUESTS` | `Retry-After`가 있으면 남은 시간("30초 뒤"), 없으면 "잠시 후" |
| 503 `AUTH_STATE_UNAVAILABLE` | 일시 장애 안내(탈퇴 여부를 단정하지 않음 — 이미 처리됐다면 다음 요청이 401로 로그인이 풀림) |
| 401 | 기존 세션 종료 흐름(안내는 세션 안내 영역). `AUTH_TOKEN_EXPIRED`는 공통 재발급 뒤 한 번만 다시 보냄 |
| 타임아웃(15초)·연결 끊김·코드 없는 5xx | 탈퇴 여부를 알 수 없음 → 자동 재시도 없이 "로그아웃한 뒤 다시 로그인해 확인" 안내, 세션 유지 |

재발급·로그인·비밀번호 변경과 같은 Web Locks 안에서, 로그인 순번이 이 탭의 로그인과 같을 때만 보냅니다(성공 응답이 공유 refresh 쿠키를 지우므로). 잠금·저장소가 없으면 보내지 않습니다.
인증 mock의 M-6은 BE 규칙(`agreed` JSON `true`만, 비밀번호 1~1000자·72바이트 초과는 불일치, `reauthToken`은 항상 `REAUTH_TOKEN_INVALID`)을 따르고, 성공하면 그 계정의 모든 세션을 폐기하며
이후 로그인·재발급이 실패합니다. 같은 이메일로 다시 가입할 수 있습니다.

**mock 계정 복구:** mock 상태는 개발 서버 프로세스 메모리에 있어 **브라우저 새로고침으로는 돌아오지 않습니다.** 탈퇴한 `mock-farmer@example.test` 등은 `/dev/auth`의 `mock 초기화` 버튼
(또는 `POST /__mock-auth/control` `{"action":"reset"}`)이나 개발 서버 재시작으로 되살립니다. 탈퇴 오류 확인은 `/dev/auth`의 `다음 회원 탈퇴 503·429·REAUTH_REQUIRED·응답 유실`을 쓰세요.

### 인증 mock 확인 — `/dev/auth`

`VITE_USE_MOCK=true npm run dev`(PowerShell: `$env:VITE_USE_MOCK='true'; npm.cmd run dev`)에서만 동작합니다.
Vite 개발 서버 미들웨어(`mock-server/authMock.js`)가 `${VITE_API_BASE_URL}`의 `/auth/login|refresh|logout`, `/members`, `/members/email-availability`,
`/members/nickname-availability`, `/members/me`, `/members/me/password`, `/members/me/withdrawal`, `/auth/password-reset`(`/codes`·`/verifications` 포함), `/auth/oauth2/{provider}/reauth`, `/members/me/withdrawal-verifications`(`/email-codes` 포함)와 조작 경로 `/__mock-auth/*`를 처리합니다. 세션은 개발 서버 메모리에 있어 같은 브라우저의 탭들이 공유하고,
refresh는 `HttpOnly; SameSite=Lax; Path=/api/v1/auth` mock 쿠키입니다. 이 미들웨어는 `src/` 밖에 있어 번들에 들어가지 않고, mock off·`vite build`·`vite preview`에서는 연결되지 않습니다
(VITE_API_BASE_URL이 절대 URL이면 요청이 개발 서버로 오지 않으므로 mock이 동작하지 않습니다).

| 가짜 값 (mock 전용) | 용도 |
| --- | --- |
| `mock-farmer@example.test` / `mock-pass-1234` | 로그인 계정 |
| `taken@example.test`, 닉네임 `중복닉네임` | A-1/A-2 중복 |
| `race@example.test`, 닉네임 `경합닉네임` | 확인은 사용 가능, A-3에서 중복 (확인 직후 다른 가입) |
| `slow@example.test` / `limit@example.test` | A-1 늦은 응답(2초) / 429 |

`/dev/auth`의 버튼: access 만료시키기, 다음 재발급 3초 지연·503·코드 없는 503·응답 유실(서버는 회전, 응답은 10초 뒤), 서버에서 먼저 회전(→ REUSED),
서버 세션 모두 폐기, 다음 로그아웃 503, 다음 로그인 503,
다음 비밀번호 변경의 3초 지연·재로그인 필요·503·결과 불명(미반영/반영됨)·응답 유실, 다음 회원 탈퇴의 503·429(30초)·REAUTH_REQUIRED·응답 유실, 소셜 탈퇴 재인증(M-15~M-18, M-6 증명 거절)의 불가·429·만료·짧은 증명, 비밀번호 찾기·재설정(A-10~A-12)의 발송 불가·429·만료·토큰 무효·503·결과 불명, 초기화(탈퇴한 계정도 복구). 화면에 mock 서버의 호출 수(refresh 등)·세션·요청 기록(경로·상태만)이 표시됩니다. 토큰·쿠키 값은 어디에도 표시하지 않습니다.
조작 경로 `POST /__mock-auth/control`은 `Content-Type: application/json`과 같은 Origin 요청만 받습니다.

두 탭 확인 예:
1. 탭 A `/login`에서 가짜 계정으로 로그인 → 탭 B로 `/dev/auth` 열기(첫 로딩 재발급으로 로그인 상태).
2. `다음 재발급 3초 지연` → `access 만료시키기` → 두 탭에서 `보호 요청 M-1 ×3 동시`: 6건 모두 200, refresh 호출 +2(탭마다 1회, 차례로), REUSED 없음.
3. 탭 A `로그아웃` → 탭 B에 "다른 탭에서 로그인이 종료" 안내. `다음 로그아웃 503`을 먼저 누르면 A는 로그인 유지 + `로그아웃 다시 시도`.

### 팀 확인 대상 (임의로 확정하지 않음)

- 가입 문서: v1은 2026-12-04부터 운영에서 시행 중(2026-12-15 읽기 전용 확인). v2는 2026-12-15, v3는 2026-12-16에 시행·전환함(위 "가입 문서" 설명). 원문을 직접 검토·승인한 기록은 없고, 처리 위탁·국외 이전·파기 절차 등은 미확인 ([가입 문서 동의 연결](docs/signup-document-consent.md))
- 비밀번호 조합·최대 길이(41-5 인코더 정책): 회원가입 화면은 10자 이상만 확인 (M-5 화면은 D03의 72바이트 상한도 확인)
- "회전을 시작하지 않았음을 보장하는 503"의 식별 방법: 현재는 서버가 만든 problem+json `AUTH_STATE_UNAVAILABLE`을 그 보장으로 간주
  (BE dev `58fdcb9` 코드는 조회 실패를 이 코드로, 회전 명령 뒤의 실패를 `AUTH_REFRESH_OUTCOME_UNKNOWN`으로 나눕니다. 팀 확정 기록은 아닙니다)
- BE의 Redis 명령 제한 시간: 작성 시점의 격리 BE에서는 Redis를 멈추면 재발급 503이 약 60초 뒤에 와 FE 제한 시간(8초)이 먼저 지났습니다. 지금 BE 설정(`application.yml`)은 명령 제한 2초이며, 그 설정으로 503이 오는 시간은 다시 재지 않았습니다
- A-6이 만료된 access + 유효 refresh 쿠키에서 204를 주는지(가안). FE는 `AUTH_TOKEN_EXPIRED`면 쿠키만으로 1회 재시도, 401 `AUTH_UNAUTHORIZED`/`AUTH_REFRESH_REUSED`는 종료, 그 외 401은 실패로 표시
- 같은 브라우저에서 다른 탭이 새로 로그인했을 때 기존 탭 처리(현재: 이전 로그인 종료 안내)
- 운영 도메인·쿠키 속성(Secure, Path), 허용 Origin (운영 도메인은 `app.agrimate.site`·`api.agrimate.site`로 정해졌고, 쿠키 속성·허용 Origin 값은 이 문서에서 확인하지 않음)
- Web Locks 미지원·잠금 거부·localStorage 접근 불가 환경의 재로그인 안내(명세 초기안의 확장)
- 회전 여부 불명확 표식을 localStorage에 두는 방식(비밀 아닌 값, 시간 만료 없음, 명시적 로그인으로만 해제)

### 알려진 한계

- 다른 탭의 로그아웃 알림보다 먼저 잠금을 얻은 탭은 삭제된 쿠키로 A-5를 보내 401을 받고 스스로 종료합니다(세션을 되살리지는 않음).
- 불명확 표식은 FE origin 단위입니다. refresh 쿠키를 공유하는 다른 FE origin, 이 수정 전 빌드를 연 탭은 표식을 모릅니다.
  소셜 로그인 `SUCCESS` 콜백은 같은 탭이 버튼으로 시작한 지 10분 안인 경우에만, 시작 전의 표식을 무시하고 A-5를 보내 성공 뒤 표식을
  해제하고 로그인 순번을 올립니다. 503이면 다시 시도할 수 있고, 시작 뒤에 쓰인 표식은 차단합니다(SCRUM-28).
  그 밖의 도착(직접 접근 등)은 표식을 바꾸지 않아 표식이 남아 있으면 로그인되지 않습니다. 남는 틈은 [소셜 로그인과 콜백](docs/scrum28-oauth-callback.md#알려진-한계).
- 표식 쓰기가 안 되는 동안(용량 초과 등)은 자동 재발급이 없어 access 만료(30분)마다 다시 로그인해야 합니다. 표식 지우기가 실패하면 표식이 남아
  이후 자동 재발급이 막힙니다(재로그인 필요). 요청 중 탭이 비정상 종료돼도 표식이 남아 다음 첫 로딩은 "확인하지 못했습니다" 안내 + 재로그인입니다.
- Web Locks가 거부된 탭의 잠금 없는 로그인·로그아웃은 잠금을 쓰는 다른 탭의 재발급과 직렬화되지 않습니다. 잠금 없는 로그인은 표식을 지우지 않고
  순번 없이 `session-started`를 보내므로 다른 탭은 이전 세션을 끝냅니다(fail closed).
- access 만료 전 선제 재발급은 하지 않습니다(명세: `AUTH_TOKEN_EXPIRED`에서만 진입).
- 배포 HTTPS에서는 가입·로그인·새로고침 재발급·로그아웃만 확인 기록이 있었습니다. 이후 12-16~18 운영 QA에서 두 기기 로그인 뒤 한쪽 로그아웃(2-11), 30분 넘게 둔 뒤 이어짐(2-12)이 확인됐습니다([Notion 51 통합 QA 점검표](https://app.notion.com/p/439790e5641881cd9883d81161428668)). 여러 탭의 동시 만료, 503, 타임아웃은 배포 환경에서 확인한 기록이 없습니다.
- 다른 탭의 새 로그인 알림이 도착하기 전의 이전 세션 탭은 재발급·M-5·명시적 로그아웃을 보내지 않습니다(SCRUM-28). 다만 아래는 막지 않습니다.
  - 순번 없이 로그인한 탭(Web Locks 없음·거부, localStorage 불가)의 로그아웃은 대조할 근거가 없어 기존대로 보냅니다(잠금을 기다리는 사이
    세션이 끝난 경우는 제외). 이때 access가 유효하지 않으면 BE는 공유 쿠키의 세션을 폐기합니다.
  - 개발용 mock의 A-6은 access와 쿠키의 세션이 달라도 BE처럼 400을 주지 않고 access의 세션을 폐기하며 쿠키를 지웁니다.
  - 로그인 순번은 잠금 안에서 성공한 로그인에서만 올라갑니다. 잠금이 거부된 탭의 로그인이나, 쿠키는 적용됐지만 FE가 응답을 읽지 못한 로그인은 알아낼 수 없습니다.
- M-5의 서버 커밋과 세션 승격 사이에 실행된 로그아웃(A-6)은 폐기 없이 204일 수 있습니다(BE 기재). FE는 같은 origin에서만 둘을 직렬화합니다.
- M-5 알림을 모르는 이전 빌드의 탭은 이를 새 로그인으로 보고 자기 세션을 끝냅니다.

## CI

`.github/workflows/frontend-ci.yml` — `dev`/`main` 대상 PR과 `dev` push에서 Node 24로
`npm ci` → `npm test` → `npm run build` → `npm run check:build` → 같은 빌드·검사를 `NODE_ENV=development VITE_USE_MOCK=true`로
한 번 더(빌드 격리 회귀 검사) 실행합니다. 배포는 하지 않으며, `check:build`는 `vercel.json` fallback 규칙을 산출물에 대입하는 로컬 판정만 합니다.

## 범위 밖 (후속 작업)

- SCRUM-23 남은 인수: 배포 HTTPS의 실패·다중 탭 경로(여러 탭의 동시 만료·503·타임아웃), 팀 확인 항목 ([인증 인수 근거](docs/scrum23-auth-acceptance.md#남은-조건))
- 2026-12-23 기준 이미 구현된 항목: 소셜 가입(A-9)·이메일 확인, 비밀번호 재설정, 탈퇴 화면(W14), 기능군별 실제 API 화면, 디자인 v5.1(SCRUM-128 이후). 이 절의 이전 목록에 있었으나 구현돼 뺐습니다.

## 전역 상태 저장소 (SCRUM-90)

Pinia 저장소(`src/stores/`: 로그인 상태·내 정보·알림·가격 기준 데이터)는 세션 모듈을 감싸 비추는 층입니다. 구조와 새 화면에서 쓰는 법은 [Pinia 저장소 구조](docs/scrum90-pinia-stores.md).

## HTTP 클라이언트: Axios (SCRUM-95)

공통 요청 계층은 [Axios](https://axios-http.com/) 1.22.0(`package.json`에 고정) 인스턴스 위에 있습니다. 화면·저장소는 Axios를 직접 부르지 않고
`createHttpClient`가 만든 클라이언트(`get/post/put/patch/delete`, 알림용 `stream`)를 씁니다.

### 구성

| 파일 | 하는 일 |
| --- | --- |
| `src/api/httpClient.js` | `createHttpClient({ baseUrl, headers, credentials, env, interceptors })`. `axios.create`로 인스턴스를 만들고 API 명세 v2 §0 공통 계약(경로·query 조립, JSON 직렬화, 응답 해석, 오류 변환)을 지킵니다 |
| `src/auth/authInterceptors.js` | `createAuthInterceptors({ session })`. 인스턴스에 요청·응답 인터셉터를 답니다 |
| `src/api/client.js` | 앱 기본 클라이언트 `apiClient` = `VITE_API_BASE_URL` + 인증 인터셉터 |
| `src/auth/appSession.js` | `authClient`: 인터셉터가 없는 클라이언트. 인증 API(A-1~A-6)와 공개 API에 써서 재발급이 재귀하지 않습니다 |
| `src/mocks/mockTransport.js` | 개발 mock·테스트가 전송만 바꿀 때 쓰는 `env` 옵션(`mockEnv(handler)`). 인스턴스·인터셉터·어댑터·오류 변환은 운영과 같습니다 |

- **어댑터는 `fetch`로 고정합니다**(`adapter: 'fetch'`, Axios가 제공하는 어댑터). 브라우저 기본인 XHR 어댑터는 같은 출처 요청에서 쿠키를 뺄 수 없어
  비밀번호 재설정의 `credentials: 'omit'`을 지킬 수 없고, 응답 본문을 스트림으로 읽을 수 없습니다. 테스트(Node)도 같은 어댑터를 탑니다.
- `credentials`는 Axios `withCredentials`로 옮깁니다: `'include'` → `true`(refresh 쿠키), `'omit'` → `false`, 지정하지 않으면 `same-origin`.
- Axios 기본 동작 중 계약에 없는 것은 끕니다: XSRF 쿠키 → 헤더 복사, `User-Agent: axios/…`, 본문이 있는 메서드의 기본 `Content-Type`, 기본 본문·응답 변환.
  `FormData`에는 `Content-Type`을 붙이지 않습니다(multipart boundary는 브라우저가 정함).
- **요청마다 제한 시간이 있습니다**(응답 본문을 다 받을 때까지, 재발급 대기·재전송 포함). 값은 `src/api/httpClient.js`의 상수입니다.

  | 요청 | 제한 |
  | --- | --- |
  | 일반 요청 | 20초 (`REQUEST_TIMEOUT_MS`) |
  | 파일을 올리는 요청(본문이 `FormData`·`Blob`·`File`) | 300초 (`UPLOAD_TIMEOUT_MS`) |
  | 이미지 내려받기(글 사진 미리보기·챌린지 인증 사진) | 300초 (`IMAGE_DOWNLOAD_TIMEOUT_MS`, `imageContract.js`. 업로드 상한 20MB) |
  | AI(대화·코칭·사용량) | 60초 (`aiApi.js`, 서버 예산 45초) |
  | 구독 쓰기(카드 등록·시작·변경·해지·재개·환불) | 100초 (`subscriptionApi.js`). 구독 읽기는 일반 요청 |
  | 알림 스트림(SSE, `stream()`) | 없음 |

  요청 옵션 `timeoutMs`로 바꿉니다(숫자면 그 값, `0`·`null`이면 제한 없음). 넘기면 `kind: 'network'`(cause `TimeoutError`) `ApiError`이며,
  쓰기 요청은 서버가 저장했을 수 있어 `isSaveOutcomeUnknown`이 참입니다(원 요청이 401 `AUTH_TOKEN_EXPIRED`로 거절된 뒤 다시 보내기 전에 끝난 것은 처리되지 않았으므로 거짓). 더 짧은 제한이 필요한 곳(재발급·로그아웃·비밀번호 변경 등)은 `src/auth/sessionResponses.js`의 `callWithTimeout`처럼
  호출자가 `AbortSignal`을 걸며 먼저 지나는 쪽이 끊습니다. 자동 재시도와 업로드 진행률은 없습니다.

### 인터셉터가 하는 일

- 요청: 메모리의 access token이 있으면 `Authorization: Bearer`를 붙입니다. 호출자가 준 `Authorization`은 바꾸지 않습니다.
- 응답(오류): 이 인터셉터가 토큰을 붙인 요청의 401만 봅니다.
  - `AUTH_TOKEN_EXPIRED`에서만 `session.refresh` 뒤 원 요청을 **정확히 한 번** 다시 보냅니다. 동시 요청은 재발급 하나를 공유합니다(`sessionRefresh.js`).
  - `AUTH_UNAUTHORIZED`는 재발급하지 않고 `session.handleUnauthorized`로 알립니다(다시 보낸 요청의 것도).
  - 재발급이 실패하면 `503 AUTH_STATE_UNAVAILABLE`(일시 장애, 로그인 유지) 또는 `401 AUTH_UNAUTHORIZED` `ApiError`.
  - 재발급을 기다리다 취소하면 그 요청만 끝나고 공유 재발급은 계속됩니다. 다시 보낼 수 없는 본문(`ReadableStream`)은 원래 401을 그대로 돌려줍니다.

### 오류 변환

`AxiosError`는 밖으로 내보내지 않습니다(요청 설정에 토큰·본문이 들어 있음). 화면이 받는 형태는 `src/api/ApiError.js` 하나입니다.

| 상황 | 결과 |
| --- | --- |
| 2xx가 아닌 응답 | `kind: 'http'`, HTTP `status`, problem+json이면 `code`·`errors` 등, `Retry-After` 초 |
| 응답을 받지 못함·본문을 받다가 끊김·제한 시간 초과 | `kind: 'network'`, `status: 0` |
| 2xx인데 JSON이 아님 | `kind: 'parse'` |
| 호출자의 `AbortSignal` 취소 | Axios `CanceledError`가 아니라 그 signal의 `AbortError` |

화면 문구는 `src/api/errorPresentation.js`가 정합니다.

### 알림 스트림(SSE)

N-5(`src/features/notifications/notificationStream.js`)도 Axios로 읽습니다. `client.stream()`이 `responseType: 'stream'`(fetch 어댑터)으로 받은
`ReadableStream`을 조각 단위로 읽고, 인증 헤더·만료 재발급 1회는 같은 인터셉터가 처리합니다. 취소·재연결 규칙은 바뀌지 않았습니다([알림 SSE](docs/scrum74-notification-sse.md)).

## 공통 틀과 웹 글꼴 (SCRUM-86 2단계)

- 글 작성·수정과 검색 입력 전은 767px 이하에서 헤더와 하단 탭을 숨깁니다. 글 상세(`meta.tabBar`)와 검색 결과는 헤더만 숨기고 하단 탭은 남깁니다(SCRUM-100·132, 위 "게시판 화면" 참고). 인증 화면(SCRUM-101)과 비밀번호 변경·탈퇴(SCRUM-103)는 둘 다 숨기고, 회원 프로필(`/members/:memberId`)과 알림은 `meta.tabBar`라 헤더만 숨기고 하단 탭을 남깁니다(v5.1).
- 주요 메뉴(홈·가격·게시판·챌린지·프로필, 챌린지는 스위치가 켜졌을 때)는 `<nav aria-label="주요 메뉴">` 하나이며, 767px 이하에서는 화면 아래 고정 탭, 768px 이상에서는 상단 한 줄 메뉴로 보인다. 알림은 메뉴 항목이 아니라 로그인한 헤더의 종(읽지 않으면 빨간 점)이다. 1200px 이상은 본문 1200px.
- 헤더(v5.1, SCRUM-128): 흰 바탕 72px에 로고, 메뉴(현재 메뉴는 초록 글자 + 아래 막대), `글 검색` 입력(1199px 이하는 돋보기 링크), `로그인`·`회원가입` 또는 알림 종·프로필 메뉴(`내 프로필`·`출하 지켜보기`·`알림`·구독·`로그아웃`, 앞의 `출하 지켜보기`·구독은 각 스위치가 켜졌을 때만). 768px 이상 홈에서는 헤더가 과수원 사진 위에서만 투명하다(SCRUM-161). 767px 이하는 홈만 초록 머리이고, 가격·게시판·챌린지·프로필 탭 화면은 왼쪽에 화면 제목이 있다. 검색은 돋보기(읽히는 이름 `글 검색`). 푸터(`Agrimate`, 출처 "KAMIS 일별 소매가격 · 단위: 원(KRW)", 이용약관, 개인정보처리방침)는 768px 이상의 모든 화면에, 767px 이하에서는 홈(`/`)·가격(`/prices`)에만 출처 한 줄이 있다(SCRUM-159). 출처 문구는 합성 시연에서도 그대로 보인다.
- `글 검색`은 검색 화면(`/search`)으로 가는 링크입니다(SCRUM-132). 1200px 이상에서는 같은 자리의 검색창에 바로 입력해 Enter로 `/search?keyword=`를 엽니다(AI 패널이 열린 1200~1439px는 링크). 입력 전 화면은 검색 입력에 초점을 둡니다.
- 웹 글꼴 Pretendard(OFL 1.1, npm `pretendard` 1.3.9 고정)의 dynamic subset(unicode-range, `font-display: swap`)을 빌드 결과물과 함께 배포한다(외부 CDN 없음). 라이선스 전문: `public/licenses/Pretendard-OFL.txt`.
