# SCRUM-53 / SCRUM-78 중간 시연 시나리오와 준비도 (2026-12-01 작성)

> **이 문서는 계획·근거 정리다.** 시연을 수행하지 않았고 SCRUM-53·SCRUM-78을 완료 처리하지 않았다.
> 이번 작업에서 서버·DB·계정 생성, 테스트·브라우저 재실행, KAMIS 호출, OAuth 실험, 배포, Jira/Notion 쓰기는 하지 않았다.
> 작성: Claude Code, Orca task_9099ab45f2ed / ctx_dae4b9ca52cb, 브랜치 `docs/SCRUM-53-demo-readiness`.

## 0. 기준과 증거 등급

### 0.1 기준 SHA (2026-12-01, `git ls-remote`·`gh`로 확인, fetch 안 함)

| 저장소 | dev | 최신 dev CI | 열린 PR |
| --- | --- | --- | --- |
| FE | `f4c97d9f561b9d33206d5935573f7a8f6c344f5d` (PR #14) | [46599323582](https://github.com/AgriHungry/agrihungry-front/actions/runs/46599323582) success | 없음 |
| BE | `34025cf05eec5f4e97118329b29a19c50f3c4c19` (PR #13) | [46579311364](https://github.com/AgriHungry/agrihungry-back-spring/actions/runs/46579311364) success | 없음 |
| ML | `8dfaa887a4384d955b267e3972e71068a17e83e0` (PR #12) | [46550595501](https://github.com/AgriHungry/agrihungry-ml/actions/runs/46550595501) success | 없음 |

이 문서의 "현재" 판단은 위 SHA 기준이다. 이후 병합되는 PR이 있으면 4장 표를 다시 대조한다.

### 0.2 증거 등급 — 서로 섞지 않는다

| 등급 | 의미 | 이 문서가 확인한 근거 (12/1) |
| --- | --- | --- |
| **[M] FE mock** | FE 개발 서버 `VITE_USE_MOCK=true`의 mock 응답. 실제 BE·KAMIS·ML이 아님 | 있음 (가격 I-0~I-4·관련 글, 인증, 알림) |
| **[R] 실 BE 격리 로컬 HTTP** | 작업자가 만든 격리 MySQL·Redis + BE dev jar + FE 개발 프록시, `localhost` HTTP, 합성 계정. 끝나면 삭제 | 있음 (SCRUM-23·47·50 보고) |
| **[R+P] 실 BE + 제어 프록시 mock 혼합** | [R]에서 일부 경로(가격)만 FE mock으로 대체한 scratch 프록시. 저장소에 없음 | SCRUM-47 P-1 검증에서만 |
| **[H] 서버 측 HTTPS** | 자체 CA + Node TLS 클라이언트로 BE prod 프로필의 쿠키·CORS 헤더 확인. **브라우저 아님** | 있음 (SCRUM-76 로컬 HTTPS 보고) |
| **[D] 배포된 통합 환경** | 실제 도메인·HTTPS·배포 FE/BE에서 브라우저로 확인 | **실환경 검증 증거 미확인.** 실제 배포(Vercel·EC2·도메인)가 존재하는지는 확인하지 않았다(8장). 기존 보고 기준 도메인·호스트 결정(D26/D28)은 미정 |

W39 완료 기준과 WBS 마일스톤은 **[D] 통합 환경 + 시연 계정**을 요구한다. 아래 모든 "근거"는 [M]/[R]/[H] 중 하나이며 [D]가 아니다. 이 문서에서 "[D] 증거 없음"은 "[D] 환경에서 검증한 기록을 찾지 못했다"는 뜻이며, 배포 환경이나 주소가 존재하지 않는다고 단정하는 것이 아니다.

## 1. W39 완료 기준과 선행 상태

### 1.1 기준 원문 (읽은 출처)

- Jira [SCRUM-53](https://rhrudals312.atlassian.net/browse/SCRUM-53) (해야 할 일, 기한 12/06): "회원가입/로그인·게시글 CRUD·소매가 조회를 **시연 계정**으로 확인하고 **현재 실패·후속 작업을 기록**." 착수·완료 선행 W09·W17·W33·W38·W29.
- Jira [SCRUM-78](https://rhrudals312.atlassian.net/browse/SCRUM-78) (W39-B, 사용자 담당, 해야 할 일, 2h): 가입·게시글·가격 통합 시연 시나리오 점검. [SCRUM-77](https://rhrudals312.atlassian.net/browse/SCRUM-77) (W39-A, 팀원 담당 BE 핵심 시연, 해야 할 일).
- Notion 42 WBS(공식 Notion MCP, 편집 2026-12-01T06:19Z) 1차 마일스톤: "12/6 전후 — 회원가입·로그인, 게시글 CRUD, 실측 가격 조회를 **통합 환경**에서 시연. **ML 기준 모델 결과 기록**."
- Notion 42-1 타임라인: W29 기준 모델 자동 실행 12/2~3, "12/6 중간 시연 전에 결과를 정리".
- Notion 43 블로커 트래커 "SCRUM-43 … 완료 필요"(진행 중): done_when "중간 시연에서 가격 **예측 결과를 보여줄 수 있음**". → 42 WBS 마일스톤 문장은 "ML 기준 모델 결과 기록", 43 블로커 트래커는 개별 블로커의 해소 조건으로 "예측 결과를 보여줄 수 있음"을 적어 출처와 맥락이 다르다. 두 표현이 상충하는지, 같은 목표를 다르게 적은 것인지는 이 문서가 판단하지 않는다. **12/6 시연 범위에 예측 결과 표시를 포함할지는 팀 확인 사항**이다(이 문서는 정하지 않음).
- Notion 35 API v2(편집 2026-11-30T12:18Z): A-1~A-6, P-1~P-9, I-0~I-4 계약. 경로는 `/api/v1`.

### 1.2 선행 이슈 상태 (Jira, 12/1 조회)

| WBS | Jira | 담당 | 상태 | 시연 관련 핵심 미충족 |
| --- | --- | --- | --- | --- |
| W09 가입·로그인 FE | [SCRUM-23](https://rhrudals312.atlassian.net/browse/SCRUM-23) | 사용자 | 진행 중 | 실제 HTTPS 미검증, 완료 선행 W07([SCRUM-21](https://rhrudals312.atlassian.net/browse/SCRUM-21) 진행 중) |
| W17 게시글 화면 FE | [SCRUM-31](https://rhrudals312.atlassian.net/browse/SCRUM-31) | 팀원 | **해야 할 일** | `/board` placeholder. 목록·상세·작성·수정·삭제 화면 없음 |
| W33 홈·실측 가격 FE | [SCRUM-47](https://rhrudals312.atlassian.net/browse/SCRUM-47) | 사용자 | 진행 중 | 실제 가격 API 없음(SCRUM-40·41) |
| W38 통합 배포 | [SCRUM-52](https://rhrudals312.atlassian.net/browse/SCRUM-52) (하위 [75](https://rhrudals312.atlassian.net/browse/SCRUM-75) 해야 할 일, [76](https://rhrudals312.atlassian.net/browse/SCRUM-76) 진행 중) | 사용자 | 해야 할 일 | 통합 환경 검증 증거 없음(실제 배포 존재 여부는 확인하지 않음, 8장). 기존 보고 기준 도메인·호스트·D26/D28 미정 |
| W29 기준 모델 | [SCRUM-43](https://rhrudals312.atlassian.net/browse/SCRUM-43) (하위 [67](https://rhrudals312.atlassian.net/browse/SCRUM-67) 해야 할 일, [68](https://rhrudals312.atlassian.net/browse/SCRUM-68) 해야 할 일) | 팀원 | 해야 할 일, 기한 12/04 | SCRUM-67 후보 점수·통합 미완 |
| 관련 | [SCRUM-30](https://rhrudals312.atlassian.net/browse/SCRUM-30) W16 BE 게시글 CRUD | 팀원 | 완료 | — |
| 관련 | [SCRUM-40](https://rhrudals312.atlassian.net/browse/SCRUM-40) W26 가격 데이터 계약 / [SCRUM-41](https://rhrudals312.atlassian.net/browse/SCRUM-41) W27 BE 가격 조회 | 팀원 / 사용자 | 둘 다 해야 할 일, 기한 12/02 | 가격 스키마·카탈로그·API 미구현 |
| 관련 | [SCRUM-48](https://rhrudals312.atlassian.net/browse/SCRUM-48) W34 예측 차트 FE | 사용자 | 해야 할 일, 기한 12/12 | I-4 실연동 범위 |

**결론**: 12/1 기준 SCRUM-53의 착수 선행 5개 중 완료된 것은 없다. 아래 시나리오는 "선행이 충족되면 이 순서로 확인한다"와 "지금 가능한 대체 확인(등급 표시)"을 구분해 적는다.

## 2. 현재 코드에서 실제로 있는 것 / 없는 것

| 영역 | FE dev `f4c97d9` | BE dev `34025cf` | ML dev `8dfaa88` |
| --- | --- | --- | --- |
| 가입·로그인 | `/signup` `src/views/auth/SignupView.vue`(A-1~A-3), `/login` `src/views/auth/LoginView.vue`(A-4 → `/` 이동), 메뉴 로그아웃 `src/App.vue`(A-6), 세션 `src/auth/session.js`·`appSession.js` | `MemberController` A-1~A-3, `AuthController` `/login`·`/refresh`·`/logout`. OAuth A-7/A-8 없음 | — |
| 게시글 | **`/board` = `FeaturePlaceholder`**(`src/views/board/BoardView.vue`). 상세·작성·수정·삭제 라우트 없음. P-1 카드만 홈·가격의 `src/components/price/PostPreviewCards.vue` | `PostController` P-1 GET `/posts`, P-2 GET `/{postId}`, P-4 POST, P-5 PATCH, P-6 DELETE. **P-3 이미지·P-7/P-8 좋아요 매핑 없음**. 품목은 `ConfigItemCatalog`(설정 `app.community.items`, 운영 기본 비어 있음, `post.item_id` FK 없음) | — |
| 지역·품목·실측 가격 | `/`·`/prices` `PricePage`·`PriceExplorer`. 소스 선택 `src/features/prices/priceSource.js`: mock(개발 서버+`VITE_USE_MOCK=true`) / live(`VITE_PRICE_API=live`) / 그 외 "준비 중"(요청 안 보냄) | **I-0~I-3 컨트롤러 없음**(`/price-regions`, `/items`, `/prices/latest`, `/prices` 매핑 0). 가격 마이그레이션 없음 | 수집기·전처리(`region_daily`)·고정 표본 문서. BE로 적재하는 경로 없음 |
| 예측 | `PriceExplorer`가 I-4 결과를 점선·표로 그림(`PriceChart.vue`, `PriceTable.vue`). 계약 검사 없음(`priceContract.js` 주석: SCRUM-48 범위) | **I-4 없음** | 서비스용 예측 산출물 없음. 오프라인 기준 모델 비교만: `docs/scrum68-baseline-comparison.md`, `docs/experiments/scrum68-baseline-v1-wape1/`, 교차 검토 `docs/scrum68-cross-review.md` |
| 배포 | `vercel.json` SPA fallback(PR #14). 실제 Vercel 배포 증거 없음 | Dockerfile·배포 워크플로 없음, `application-prod.yml` 존재 | — |
| 시드 데이터 | — | `src/main/resources/db/seed/.gitkeep`만 (시연 시드 없음) | — |

## 3. 안전한 합성 테스트 데이터 원칙

실제 계정·비밀값은 이 문서에 두지 않는다. 아래는 형식과 규칙이며 실제 값은 리허설 때 만들어 기록하지 않는다.

| 항목 | 규칙 | 근거 |
| --- | --- | --- |
| 이메일 | 예약 도메인 `@example.test` 또는 `@example.com`, 접두사로 날짜·용도 표시 (예: `demo1206-a@example.test`). 실제 메일 수신 불필요(가입 메일 인증 생략) | API v2 §1 가입, 기존 보고 `s23user1@example.test`·`s76https-user1@example.test` |
| 닉네임 | 한글·영문·숫자 2~12자, "합성" 표시 (예: `시연농부A`, `시연농부B`) | API v2 입력 검증 |
| 비밀번호 | 10자 이상 무작위를 리허설 직전 생성, 문서·스크린샷·로그·Jira에 남기지 않음 | API v2 비밀번호 규칙, AGENTS.md 비밀값 규칙 |
| 계정 수 | 최소 2개: 작성자 A, 비작성자 B(권한 오류 확인용) + 미가입 이메일 1개(로그인 실패 확인) | P-5/P-6 작성자 권한 |
| 게시글 | 제목 접두사 `[합성]`, 개인정보·실제 지명 일화 없음. 카테고리 `FREE`/`PEST`/`CROP` 각 1개 이상, 품목 태그 있는 글·없는 글 | P-1 필터, SCRUM-47 보고의 6개 글 구성 |
| 품목 ID | **팀 카탈로그 미확정(W26).** 격리 검증에서는 BE `APP_COMMUNITY_ITEMS`를 FE mock 카탈로그와 같게 1 배추·2 무·3 양파·4 사과로 둔 적이 있으나 이는 테스트 설정이지 결정이 아니다 | SCRUM-47 보고, 큐 6·19 |
| 가격 값 | 실제 값은 BE 가격 API가 생긴 뒤 그 응답만 사용. 그전에는 FE mock 값이며 화면에 "개발용 mock 표본 데이터입니다… 실제 KAMIS 측정값이 아닙니다" 안내가 뜬다 | `src/mocks/price/mockPriceSource.js` |
| DB | 시연·리허설 전용 새 DB. 기존 서버·팀원 DB·로컬 3306 서비스 사용 금지. 종료 후 삭제 또는 유지 여부를 미리 정함 | AGENTS.md, 기존 보고의 격리 방식 |

## 4. 흐름별 시나리오

각 표의 "근거"는 증거 등급과 함께 적었다. **[D] 등급의 실환경 검증 증거는 어느 흐름에서도 확인하지 못했다**(배포 존재 여부 자체는 미확인, 0.2·8장).

### 4.1 가입·로그인 (A1·A2, A-1~A-6)

**실행 전 선행 조건**: 통합 환경의 FE·BE 주소(이 문서에서 확인된 주소 없음), BE `prod` 프로필 + HTTPS + `CORS_ALLOWED_ORIGINS`=FE origin, Redis(noeviction)·MySQL 준비, JWT 비밀값 주입(값 공유 금지). 같은 사이트 구성이 아니면 refresh 쿠키가 붙지 않는다(README "API 주소", SCRUM-76 readiness P1~P3).

| # | 동작 | 기대 화면 | 기대 API | 오류·종료 조건 | 현재 근거 | 미구현·미검증 |
| --- | --- | --- | --- | --- | --- | --- |
| A1 | `/signup`에서 이메일·닉네임 중복 확인 | 사용 가능 안내 | A-1/A-2 200 `{available:true, reason:null}` | 중복이면 `DUPLICATED` 안내, 30회/분 초과 429 `Retry-After` | [R] SCRUM-23 브라우저 보고 #1 (BE `7c86aba`) | [D] 검증 증거 없음 |
| A2 | 약관 동의 후 가입 | `/login` 이동 + "가입이 완료되었습니다. 로그인해 주세요." | A-3 201 + `Location` | 필수 약관 미동의 400 `TERMS_REQUIRED`, 중복 409 | [R] 위 보고 #1; 큐 9·24·SCRUM-50 보고도 [R]로 가입 사용 | 약관 최종 문구·버전 팀 확인(API v2) |
| A3 | B 계정 로그인 | `/` 홈 이동, 메뉴에 로그아웃 | A-4 200 `{accessToken,tokenType,expiresIn}` + `refresh_token` HttpOnly·SameSite=Lax·Path=`/api/v1/auth`(HTTPS면 Secure) | 잘못된 비밀번호 401 `AUTH_INVALID_CREDENTIALS`, 5회/15분 초과 429 | [R] 쿠키 속성(Secure=false, 로컬 HTTP). [H] Node TLS에서 Secure·HttpOnly·SameSite 헤더 확인 | **브라우저에서 Secure 쿠키 저장·전송 미검증**([H]는 브라우저 아님) |
| A4 | 새로고침 | 로그인 유지 | A-5 200, 쿠키 회전 | 쿠키 없음 401 → 안내 없이 비로그인. 허용 외 Origin 403 `AUTH_FORBIDDEN` | [R] 보고 #3·#4. [H] 허용/비허용 Origin 결과 | 30분 실제 만료(검증은 TTL 30~40s로 단축) |
| A5 | 로그아웃 | 메뉴가 로그인·회원가입으로 복귀, 다른 탭도 종료 | A-6 204, 같은 속성 삭제 쿠키 | 로그아웃 후 이전 쿠키로 A-5 401 | [R] 다중 탭·BroadcastChannel; [H] 삭제 쿠키·세션 폐기 | [D] 검증 증거 없음 |
| A6 (선택) | 동시 만료·재전송 경계 | 재로그인 안내 1회 | 재발급 1회 + 원 요청 1회 재전송 | `AUTH_REFRESH_REUSED`·`AUTH_UNAUTHORIZED` → 세션 종료 | [R] SCRUM-23 browser-gaps·retry-auth-boundary 보고(FE `ab37985`/BE `34025cf`) | 시연 필수 아님. 다른 브라우저 엔진 미검증 |

**제외(미구현)**: 소셜 로그인 A-7/A-8(BE 없음, 사용자 보류 실험), 비밀번호 재설정 A-10~A-12(BE 매핑 없음). 시연에서 이 버튼이 보이면 "미구현"으로 기록한다.

### 4.2 게시글 목록·CRUD (C1~C5, P-1~P-6)

**실행 전 선행 조건**: 4.1 완료(작성자 A·비작성자 B 로그인 가능), BE 품목 설정(`app.community.items`)에 시연 품목이 있어야 품목 태그 작성 가능(운영 기본은 비어 있음 → 태그 없는 글만 가능), **FE 게시판 화면(SCRUM-31)**.

| # | 동작 | 기대 화면 | 기대 API | 오류·종료 조건 | 현재 근거 | 미구현·미검증 |
| --- | --- | --- | --- | --- | --- | --- |
| P1 | 홈(B1)에서 최근 글 2개 확인 | "커뮤니티 최근 글" 카드 2개(작성자·품목 태그·좋아요·댓글 수) | P-1 `?page=1&size=2` 200 `Page<PostSummary>` | 글 없음 → 빈 상태, 500 → 글 영역만 오류+다시 시도, 가격 영역 유지 | [R+P] SCRUM-47 보고 #0~#7 (가격은 mock) | [D] 검증 증거 없음 |
| P2 | `/board` 목록·필터·페이지 | 목록·카테고리·품목·키워드·정렬·페이지 번호 | P-1 `category,itemId,keyword,sort,page,size` | `page=0` 400 `INVALID_INPUT`, 범위 밖 페이지 200 빈 `content` | BE 구현([SCRUM-30](https://rhrudals312.atlassian.net/browse/SCRUM-30), BE PR #9) | **FE `/board`는 placeholder** → 화면 시연 불가 |
| P3 | 글 상세 | 제목·본문·작성자·이전/다음 글 | P-2 200 `PostDetail` | 없는 글·삭제 글 404 `POST_NOT_FOUND` | BE 구현만 | **FE 상세 라우트 없음** |
| P4 | A로 글 작성 | 상세로 이동 | P-4 201 `PostDetail` + `Location` | 제목 공백·101자 400, 미등록 품목 404 `ITEM_NOT_FOUND`, 비로그인 401 | BE 구현만. 큐 23: [R]에서 합성 글을 API로 생성(UI 아님) | **FE 작성 화면 없음**, 이미지 P-3 BE 없음 |
| P5 | A로 수정 | `수정됨` 표시 | P-5 200 `edited=true` | **B가 수정 시 403 `AUTH_FORBIDDEN`** | BE 구현만 | FE 화면 없음, 이 흐름의 [R] 브라우저 근거 없음 |
| P6 | A로 삭제 | 목록에서 사라짐 | P-6 204 (soft delete) | B 삭제 403, 삭제 후 P-2 404 | BE 구현만 | FE 화면 없음 |

**현재 시연 가능 범위**: 화면 기준으로는 P1(홈·가격의 관련 글 카드)뿐이다. P2~P6은 SCRUM-31 미착수라 **화면 시연 불가**이며, SCRUM-77(BE 핵심 시연)이 API 호출로 보여주는 것은 "BE API 시연"으로 따로 기록해야 한다(화면 시연으로 기록하지 않음).

### 4.3 지역·품목 실측 가격 선택 (B1·B2, I-0~I-3)

**실행 전 선행 조건**: [SCRUM-40](https://rhrudals312.atlassian.net/browse/SCRUM-40) 가격 스키마·카탈로그 계약, [SCRUM-41](https://rhrudals312.atlassian.net/browse/SCRUM-41) BE I-0~I-3 구현, 시연 DB에 정제된 소매가 적재(ML→BE 적재 경로 없음), 시연용 FE 빌드에 `VITE_PRICE_API=live` 설정.
- **백엔드·데이터 (앞의 세 가지)**: 기준 SHA에서 구현·완료 증거 없음(SCRUM-40·41 해야 할 일, BE I-0~I-3 매핑 0, 가격 마이그레이션·적재 경로 없음 — 2장).
- **FE 설정 (`VITE_PRICE_API=live`)**: live 모드 전환 기능은 FE 코드에 이미 있다(`src/features/prices/priceSource.js`). 실제 시연·배포 빌드에 이 값이 설정되었는지는 확인하지 않았다. 값을 켜더라도 위 백엔드 구현이 없으면 실측 가격은 나오지 않는다.

| # | 동작 | 기대 화면 | 기대 API | 오류·종료 조건 | 현재 근거 | 미구현·미검증 |
| --- | --- | --- | --- | --- | --- | --- |
| G1 | `/prices` 진입, 지역 목록 | 지역 선택 상자 | I-0 200 `[{regionCode,name}]` | 실패 시 오류+다시 시도 | [M] SCRUM-42 수용 검증(큐 18), 계약 테스트 PR #11 | **BE I-0 없음** |
| G2 | 지역 선택 → 품목·최신 개요 | 품목 목록, 기준일·수집 시각·출처 KAMIS·소매가·증감 | I-1 `?region=` / I-2 `?region=` 200 | 미지원 지역 404 `REGION_NOT_FOUND`, 미수집 지역 `baseDate:null, items:[]` 빈 상태 | [M] | BE 없음, 증감 D33 실데이터 미검증 |
| G3 | 품목 선택 → 기간 가격 | 차트·표, `CLOSED`·`MISSING` 표시, 관련 글 2개 | I-3 `?itemId=&region=&from=&to=` 200 `PriceSeries`, P-1 `itemId&size=2` | 지역에 없는 품목 404 `ITEM_NOT_AVAILABLE_IN_REGION` → FE가 다른 품목으로 바꾸고 안내 | [M]; P-1 부분만 [R+P] SCRUM-47 #2~#6 | **BE 없음** |
| G4 | 빠른 선택 변경·재시도 | 늦은 응답이 화면을 덮지 않음 | — | 500 1회 후 재시도 성공 | [M] `error-once`·`slow` 시나리오, 단위 테스트 | 실 API 미검증 |

**주의 (혼동 방지)**:
- 실제 BE 인증과 mock 가격을 한 FE에서 동시에 쓰는 구성은 저장소에 없다. `VITE_USE_MOCK=true`와 `AGRIHUNGRY_DEV_API_PROXY_TARGET`을 같이 켜면 개발 서버가 시작을 거부한다(README "로컬 BE 연결"). SCRUM-47 검증은 scratch 제어 프록시로 섞었다.
- 그 혼합 구성에서 `VITE_PRICE_API=live`로 켜면 mock 가격인데도 화면에 "KAMIS 일별 소매가 자료를 표시합니다" 안내가 뜬다(SCRUM-47 보고 Scope). **시연에서 이 구성을 실측 가격으로 소개하면 안 된다.**
- `VITE_PRICE_API`를 켜지 않은 실 BE 구성에서는 가격 화면이 "준비 중"을 보여 주고 요청을 보내지 않는다(`priceSource.js`). BE에 가격 경로가 없을 때 `live`로 켜면 실패 응답이 오며 정확한 응답 본문은 확인하지 않았다.

### 4.4 ML 기준 모델 결과 (W29, I-4)

**실행 전 선행 조건**: SCRUM-67 후보 점수와 SCRUM-43 통합 결과, 12/6 시연 범위에 예측 결과 표시를 포함할지 팀 확인(1.1의 출처별 표현 차이 참고). 앱 화면 표시를 택하면 추가로 W26 예측 스키마, BE I-4, ML→BE 예측 적재, SCRUM-48이 필요하며 **12/6 전 완료 계획이 Jira에 없다**(W30 기한 12/10, W34 12/12).

| # | 동작 | 기대 결과 | 오류·종료 조건 | 현재 근거 | 미구현·미검증 |
| --- | --- | --- | --- | --- | --- |
| L1 | 기준 모델 비교 보고서 제시 | 고정 표본(5지역·4품목, 16,213 관측) 3년 학습/1년 검증, h 1·7·14·28, MAE·WAPE, persistence 대비 승패 | 표본 해시가 보고서 값과 다르면 중단 | ML PR #7·#10·#12, `docs/scrum68-baseline-comparison.md`, `docs/experiments/scrum68-baseline-v1-wape1/README.md`(재실행 해시 동일 기록) | SCRUM-67 후보 점수 없음 |
| L2 | 한계 함께 제시 | 양파 5개 연중 유효, 사과 9월 공백, 배추·무는 시즌 단기만, h=28 공통 표본 0 | — | `docs/scrum68-cross-review.md` 3.1 (큐 5) | 과거 게시·수정 시각 미확인(재현 가정) |
| L3 (앱 표시 선택 시) | 가격 화면 예측 점선 | `available:true` 점선, `modelVersion` 표시. 결과 없으면 `available:false` 안내 | I-4 오류 시 예측 영역만 오류 | [M] `prediction` 시나리오만. **mock 예측 값은 ML 산출물이 아니다** | BE I-4, 예측 스키마, ML 산출물 모두 없음 |

## 5. 준비도 요약 (12/1, 기준 SHA)

| 흐름 | [M] | [R] 로컬 HTTP | [H] 서버 측 HTTPS | [D] 통합 환경 (검증 증거) | 12/6 화면 시연 가능성 (현재 코드 기준) |
| --- | --- | --- | --- | --- | --- |
| 가입·로그인 | 있음 | **있음** | 있음(A-3~A-6, 브라우저 아님) | 증거 없음 | 로컬 [R]로는 가능. [D]는 W38 의존 |
| 게시글 목록 카드 | 있음 | 있음(P-1, [R+P]) | 없음 | 증거 없음 | 홈·가격 카드만 가능 |
| 게시글 CRUD | 없음 | API만(합성 데이터 생성) | 없음 | 증거 없음 | **화면 불가** (SCRUM-31) |
| 지역·품목 실측 가격 | 있음 | 없음 | 없음 | 증거 없음 | **실측 불가** (SCRUM-40·41). mock은 mock으로만 |

[M]/[R]/[H] 열의 "없음"은 해당 등급의 검증 기록이 없다는 뜻이다. [D] 열의 "증거 없음"은 배포 환경 존재 여부와 별개로 실환경 검증 기록을 찾지 못했다는 뜻이다(0.2).
| ML 기준 모델 | 문서 | — | — | — | 보고서 제시 가능, 앱 예측 표시 불가 |

**판정 제안**: 현재 확인된 증거로는 SCRUM-53 완료 기준(통합 환경 + 시연 계정 + 소매가 조회)을 충족했다고 볼 수 없다(게시판 화면·BE 가격 API 미구현은 코드 기준, 통합 환경은 검증 증거 미확인). 12/6에는 "충족한 것 / 대체 등급으로만 보인 것 / 실패·미구현과 후속 작업"을 그대로 기록하는 것이 완료 기준의 "현재 실패·후속 작업을 기록"에 맞다. 완료 처리 여부는 사용자·팀이 정한다.

## 6. 12/6 리허설 순서 제안

### 6.1 지금부터 독립적으로 준비 가능한 것 (다른 이슈를 기다리지 않음)

| 준비 | 담당 후보 | 비고 |
| --- | --- | --- |
| 이 시나리오 검토·시연 범위 확인(ML 결과 기록과 예측 표시 포함 여부, BE API 시연의 기록 방식) | 사용자·팀 | 1.1 출처별 표현 차이, 팀 확인 사항 |
| 격리 로컬 [R] 리허설 환경 절차 문서화(기존 보고의 MySQL·Redis·BE jar·FE 프록시 방식 재사용) | 사용자 | 스크립트·비밀값은 저장소 밖. 새 실험 아님 |
| 합성 계정·게시글 생성 순서(3장 규칙) | 사용자 | API 호출 순서만 문서화, 값은 당일 생성 |
| ML 보고서 요약 1쪽 (L1·L2) | 사용자(SCRUM-68 범위)·팀원 | 기존 산출물 인용 |
| 시연 기록 양식(7장) | 사용자 | — |

### 6.2 다른 이슈 완료에 의존하는 것

| 의존 | 선행 | 막히는 시나리오 |
| --- | --- | --- |
| 통합 주소·HTTPS·CORS·Secrets | D26/D28 결정 → SCRUM-75·76 → SCRUM-52 | 모든 흐름의 [D] |
| 게시판 화면 | SCRUM-31 | P2~P6 화면 |
| 가격 계약·BE·적재 | SCRUM-40 → SCRUM-41 → (적재) → SCRUM-47 live | G1~G4 실측 |
| 기준 모델 결과 통합 | SCRUM-67 → SCRUM-43 | L1 완결 |
| 앱 예측 표시 | SCRUM-40 → SCRUM-44 → BE I-4 → SCRUM-48 | L3 |

### 6.3 리허설 당일 순서 (12/6, 각 단계 실패 시 기록하고 다음으로)

1. **기준 고정**: FE/BE/ML dev SHA·CI 기록, 환경 등급([R] 또는 [D]) 선언. 환경이 [D]가 아니면 결과 전부에 등급을 붙인다.
2. **환경 점검**: BE 기동·DB 마이그레이션, CORS 허용 origin, (HTTPS면) 인증서 신뢰 상태. 경고 우회로 진행하지 않는다.
3. **가입·로그인** A1→A5 (계정 B 먼저, 그다음 A).
4. **게시글**: A로 P-4 작성(화면이 없으면 BE API 시연으로 별도 기록) → P1 홈 카드 반영 → P5·P6 권한 오류(B) → 삭제 후 404.
5. **가격**: G1~G3. 실 API가 없으면 "실측 가격 불가"를 기록하고, mock 화면을 보여줄 경우 반드시 mock 안내 문구가 보이는 구성으로만 보여 준다.
6. **ML**: L1·L2 보고서 제시. L3는 선행 충족 시에만.
7. **정리**: 합성 계정 로그아웃, 격리 자원 종료·삭제, 로그에 비밀값 없는지 확인.
8. **기록 (후속 단계)**: 시연을 수행한 뒤 7장 양식으로 SCRUM-53/78에 남길 결과를 정리한다. 현재는 시연 미수행이라 기록할 결과가 없다. 팀원 태그 등 실제 메시지 발송은 root AGENTS 규칙대로 별도 사용자 지시가 있을 때만 한다.

## 7. 시연 결과 기록 양식

| 흐름·# | 환경 등급 | FE/BE SHA | 결과(통과/실패/미구현/생략) | 관찰(화면·HTTP 상태·code) | 후속 Jira |
| --- | --- | --- | --- | --- | --- |
| A1 | | | | | |
| … | | | | | |

쿠키·토큰 값, 비밀번호, 실제 주소의 비밀 부분은 적지 않는다(이름·속성·상태 코드만).

## 8. 확인 범위와 불확실성

- **직접 확인**: Jira SCRUM-21~23·28~31·35·38·40·41·43·44·47·48·52~54·67·68·75~79 필드(12/1 조회), Notion 35 API v2·42 WBS 검색 결과·43 SCRUM-43 블로커 페이지(공식 Notion MCP, agrihungry MCP 사용 안 함), FE 현재 코드, BE dev 컨트롤러·마이그레이션 목록·`ConfigItemCatalog`(GitHub API, 체크아웃·fetch 안 함), ML dev 파일 목록·실험 README·교차 검토 문서, 3개 저장소 dev CI 결과와 열린 PR 0건.
- **기존 보고에 의존(재실행 안 함)**: `orchestration/2026-12-01/` 의 `SCRUM-23-browser-report.md`(BE `7c86aba`), `SCRUM-23-browser-gaps-report.md`, `SCRUM-23-retry-auth-boundary-report.md`, `scrum47-posts-real-integration-evidence.md`, `SCRUM-50-real-integration-report.md`, `SCRUM-76-deploy-readiness-20261201.md`, `SCRUM-76-local-https-report.md`, `queue.md` 1~26. 이 보고들은 당시 SHA 기준의 과거 증거다. SCRUM-23 첫 보고는 BE `7c86aba`였고 이후 BE가 `34025cf`로 바뀌었으나 인증 경로 재검증 보고(큐 9·24)는 `34025cf` 기준이다.
- **확인하지 않음**: Notion 42 WBS W39 행 전체 본문(검색 하이라이트로 기준 문장만 확인), BE 게시글 P-4~P-6 컨트롤러 세부 동작과 테스트 내용, 실제 배포 존재 여부(Vercel·EC2·도메인), BE에 가격 경로가 없을 때 FE live 모드의 실제 응답 본문.
- **결정하지 않음**: 통합 주소·도메인·계정·DB, 시연 품목 카탈로그, ML 결과 시연 형식, 완료 처리 여부.
- **README 불일치 메모**: FE README 라우트 표는 `/notifications`를 "임시 진입 화면"으로 적고 있으나 PR #13 이후 `NotificationsView.vue`는 실제 알림 목록 화면이다. 이 문서 범위 밖이라 수정하지 않았다.
