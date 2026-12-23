# 합성 가격의 로컬 시연 (SCRUM-77)

> 후속 결과 (2026-12-23 기준): 아래 본문은 2026-12-04에 BE PR #44가 병합되기 전 초안 브랜치를 기준으로 썼다. 이후 BE PR #44(`0debaff`)와 I-4 예측 조회 PR #59(`dbeb8f5`)가 모두 BE `dev`에 병합돼(2026-12-04) 일회용 가격 서버(`PriceDemoServer`)는 BE `dev`(`ae4fe33`)의 테스트 소스에 있다. 운영은 이 합성 모드와 무관하게 실제 KAMIS 가격(`VITE_PRICE_API=live`)과 I-4 예측(`lgbm-price-v1`)을 쓴다. 2026-12-18 SCRUM-159에서 카드 안 출처 줄이 없어졌고 출처는 사이트 하단 한 곳에만 있어, 합성 시연 화면의 출처 줄도 없다(아래 표 반영). [BE 병합 기록](https://github.com/AgriHungry/agrihungry-back-spring/pull/59) · [FE SCRUM-159](https://github.com/AgriHungry/agrihungry-front/pull/158)

BE [PR #44](https://github.com/AgriHungry/agrihungry-back-spring/pull/44)(병합됨)의 일회용 가격 서버는 지어낸 시험 값에
`source=SYNTHETIC`을 붙여 돌려줍니다. FE는 **로컬 개발 서버의 합성 시연 모드에서만** 이 값을 받고, 화면에 합성이라고 표시합니다.
실제 가격 연결(`VITE_PRICE_API=live`)과 `build`·`preview`·배포의 동작은 바뀌지 않습니다.

## 켜는 조건

| 조건 | 빠지면 |
| --- | --- |
| `npm run dev` (개발 서버) | `build`·`preview`는 아래 값을 읽지 않고 항상 꺼짐 |
| `AGRIHUNGRY_DEV_SYNTHETIC_PRICE=true` | 꺼짐(기본). `true`/`false` 밖의 값은 개발 서버 시작 거부 |
| `VITE_PRICE_API=live` | 개발 서버 시작 거부 |
| `VITE_USE_MOCK` 꺼짐 | 개발 서버 시작 거부 |
| `AGRIHUNGRY_DEV_API_PROXY_TARGET`(loopback BE) + 상대 `VITE_API_BASE_URL` | 개발 서버 시작 거부 |
| 개발 서버를 로컬에만 열기 (`--host` 없음) | 개발 서버 시작 거부 |

| 모드 | 받아들이는 I-2·I-3 `source` | 화면 |
| --- | --- | --- |
| 합성 시연 | `SYNTHETIC`만 | 상단에 "합성 시험 데이터…" 안내, 제목 "합성 가격(실제 아님)", 값 옆 `합성` 표시, 차트 범례·툴팁 "합성 값". 카드 안 출처 줄과 수집 시각은 없음 |
| 실제 연결(live) | `KAMIS`만 (이전과 같음) | 이전과 같음 |

한 모드는 한 가지 `source`만 받습니다. 합성 모드에서 `KAMIS` 서버(실제 고정 표본 시연 서버 포함)에 붙으면
"응답을 처리할 수 없습니다"가 나옵니다. 그 서버를 볼 때는 `AGRIHUNGRY_DEV_SYNTHETIC_PRICE`를 지웁니다.

I-0·I-1(지역·품목)과 P-1(관련 글) 응답에는 `source`가 없어 검사하지 못합니다. 관련 글은 연결한 BE의 게시글이며 상세로 연결됩니다.
화면 맨 위의 페이지 제목·설명("가격" 등)은 바꾸지 않았고, 바로 아래 합성 안내와 각 가격 영역의 표시로 구분합니다.
사이트 하단의 공통 출처 문구("출처: KAMIS 일별 소매가격")는 합성 시연에서도 그대로 보이므로(`SiteFooter.vue`에 합성 분기 없음) 합성 여부는 이 문구가 아니라 위 안내와 표시로 판단합니다.

## 운영에 노출되지 않는 근거

- `vite.config.js`의 컴파일 상수 `__AGRIHUNGRY_DEV_SYNTHETIC_PRICE__`는 `vite build`·`vite preview`에서 항상 `false`입니다
  (`NODE_ENV=development`, `--mode development`도 같음). 합성 소스(`src/features/prices/syntheticPriceSource.js`)는 번들에서 제거됩니다.
- 설정 이름은 `VITE_` 접두사가 아니어서 번들에 들어가지 않습니다.
- `npm run check:build`는 산출물에 설정 이름, `SYNTHETIC`, "합성 시험"이 있으면 실패합니다.
- 테스트: `tests/syntheticPrice.test.mjs`, `tests/buildIsolation.test.mjs`(합성 설정 하나만 / 전부 / 전부 + `NODE_ENV=development` 빌드).

개발 서버 자체를 별도의 역방향 프록시나 터널로 외부에 공개하는 것은 막지 못합니다. 개발 서버는 공개하지 않습니다.

## 재현 (PowerShell)

Docker, JDK, Node 24 이상이 필요합니다. KAMIS 키와 표본 파일은 필요 없습니다.

```powershell
# 창 1: BE `dev`를 받은 BE 저장소 루트(PR #44가 병합돼 있음). 표본 경로 변수가 없어야 합성 자료가 됩니다.
Remove-Item Env:PRICE_ACCEPTANCE_SNAPSHOT_DIR, Env:PRICE_ACCEPTANCE_RUN_DIR -ErrorAction SilentlyContinue
.\mvnw.cmd -B spring-boot:test-run "-Dspring-boot.run.main-class=com.agrihungry.price.acceptance.PriceDemoServer"
# 배너의 "DATA : SYNTHETIC"을 확인합니다. 기본 http://127.0.0.1:18080 (PRICE_DEMO_PORT로 변경). 종료는 Ctrl+C.

# 창 2: FE 저장소 루트
npm.cmd ci
$env:VITE_USE_MOCK='false'; $env:VITE_PRICE_API='live'
$env:AGRIHUNGRY_DEV_API_PROXY_TARGET='http://127.0.0.1:18080'
$env:AGRIHUNGRY_DEV_SYNTHETIC_PRICE='true'
npm.cmd run dev -- --strictPort   # http://localhost:5173/prices (창 1의 배너가 나온 뒤에 접속)
# 끝낸 뒤
Remove-Item Env:VITE_USE_MOCK, Env:VITE_PRICE_API, Env:AGRIHUNGRY_DEV_API_PROXY_TARGET, Env:AGRIHUNGRY_DEV_SYNTHETIC_PRICE
```

시작 로그에 `[dev api proxy]`와 `[dev synthetic price]`가 보이면 켜진 것입니다.

- 합성 자료의 날짜는 2026-11-02 ~ 11-05로 고정입니다. 화면의 조회 기간은 오늘 기준이라, 날짜가 지나면 짧은 기간부터 기간 가격이 비어 보입니다(필요하면 3개월·6개월·1년 선택).
- (2026-12-04 작성 당시) PR #44 브랜치에는 I-4(예측)가 없어 "예측 정보를 확인하지 못했습니다"(재시도 버튼 없음)가 나왔습니다. I-4가 병합된 BE dev(PR #59)는
  `prediction-interval`을 설정하지 않으면 I-4만 503이라(BE `docs/price/price-read-api.md` 8.1) 예측 구역에 "참고용 예측은 현재 제공되지 않습니다"
  (`src/features/prices/predictionView.js`)가 나올 것으로 보입니다. 2026-12-23 기준 BE `dev`의 `PriceDemoServer`는 `prediction-interval`을 설정하지 않는
  것을 코드로 확인했지만(실행 확인은 아님), 현재 `dev`와 이 FE 조합을 실행해 확인하지는 않았습니다. 합성 모드의 I-4도 `source=SYNTHETIC`만 받습니다(SCRUM-48).

### 5173 포트를 쓸 수 없을 때

이 시연 서버는 Spring `test` 프로필로 뜨며, BE `application-test.yml`이 허용 Origin을 `http://localhost:5173`(과 시험용 주소)으로
정해 둡니다. 그래서 **`CORS_ALLOWED_ORIGINS`는 이 서버에 적용되지 않습니다.** 설정 파일보다 우선하는 `APP_CORS_ALLOWED_ORIGINS`를
BE를 띄우기 **전에** 창 1에 둡니다. 목록을 통째로 바꾸므로 그 실행에서 5173은 허용되지 않습니다. 5173을 쓰는 프로세스는 종료하지 않아도 됩니다.

```powershell
# 창 1 (BE 실행 전)
$env:APP_CORS_ALLOWED_ORIGINS='http://localhost:5277'
# 창 2 (위 환경 변수를 넣은 뒤)
npm.cmd run dev -- --port 5277 --strictPort
# 끝낸 뒤 창 1
Remove-Item Env:APP_CORS_ALLOWED_ORIGINS
```

같은 FE 폴더에서 개발 서버를 이미 하나 띄운 상태라면 Vite가 두 번째 실행을 거부합니다(`--bypass-lock`을 덧붙이면 실행됩니다).

### "로그인 상태를 확인하지 못했습니다" 안내가 계속될 때

정상이면 첫 로딩의 재발급(`POST /api/v1/auth/refresh`)은 로그인 쿠키가 없어 401이고 안내가 없습니다.
허용되지 않은 Origin(403), BE가 아직 뜨지 않음(프록시 502), 응답 전에 새로고침한 경우처럼 결과가 불명확하면 FE는 그 origin의
localStorage에 `agrihungry-auth-refresh-barrier`를 남기고, 로그인에 성공하기 전까지 재발급을 다시 보내지 않습니다
(SCRUM-23의 의도한 보호 동작). **BE 설정을 고치거나 BE를 띄운 뒤 새로고침해도 안내는 남습니다.** 가격 조회에는 영향이 없습니다.

원인을 고친 뒤, 이 로컬 시연 origin의 개발자 도구 콘솔에서 아래를 실행하고 새로고침합니다(또는 새 시크릿 창으로 접속).
보호 표식을 지우는 것이므로 로컬 개발 origin에서만 합니다.

```js
localStorage.removeItem('agrihungry-auth-refresh-barrier')
```

## 계약과의 충돌

- API 명세 v2 §5(Notion "35 API 명세 (설계 초안 v2)")는 I-2·I-3이 `source: "KAMIS"`, `priceType: "RETAIL"`, `currency: "KRW"`를 반환한다고 정합니다.
  BE PR #44의 `SYNTHETIC`은 v2에 없는 값이고, BE 문서(`docs/price/price-read-api.md` 0.3)도 개발·테스트 응답 전용으로 적습니다.
- 이 변경의 처리: v2 계약(live)은 그대로 두고, `SYNTHETIC`은 개발 서버 전용의 별도 계약으로만 받습니다. Notion·API 명세는 수정하지 않았습니다.
- 대안(팀 결정 필요): `SYNTHETIC`을 계속 쓸 것이라면 v2 §5에 "개발·테스트 전용 값, 운영 응답에는 없음"을 명시합니다.
  명세를 바꾸지 않으려면 BE가 `source` 대신 별도 필드로 합성 여부를 알리는 방법이 있으나, 그러면 기존 live FE가 합성 값을
  `KAMIS`로 받아들이게 되어 권장하지 않습니다.
- BE `docs/verification/SCRUM-77-frozen-retail-price-acceptance.md` 6장의 FE 실행 명령에는 작성 당시
  `AGRIHUNGRY_DEV_SYNTHETIC_PRICE=true`가 없었습니다. 이후 BE 문서가 6장을 합성·실제 고정 표본 두 모드로 나눠 합성 모드에 이 값을 넣었습니다(같은 문서 9장).

## 확인 기록 (2026-12-04, Windows)

| 확인 | 결과 |
| --- | --- |
| `node --test --test-concurrency=2 "tests/**/*.test.mjs"` | 624건 통과, 실패·skip 0 (변경 전 같은 worktree 603건 통과) |
| `npm.cmd run build` → `npm.cmd run check:build`, `NODE_ENV=development VITE_USE_MOCK=true`로 한 번 더 | 모두 통과 |
| BE PR #44 `c8d9fa0`를 별도 임시 폴더에 받아 위 `spring-boot:test-run` 실행 (`PRICE_DEMO_PORT=18144`, `MAVEN_OPTS=-Xmx512m`, `-Dspring-boot.run.jvmArguments=-Xmx384m`) | 합성 자료로 기동 |
| 그 BE + FE 개발 서버(포트 5277, 합성 모드), Orca 내장 브라우저 `/prices`·`/` | 합성 지역·품목·가격·차트·표가 합성 표시와 함께 보임. 관련 글은 빈 목록 |
| 같은 BE + 합성 설정만 뺀 FE 개발 서버 | KAMIS 전용 계약이 거부해 "응답을 처리할 수 없습니다", 가격 값 없음. 지역 이름은 `source`가 없는 I-0이라 보임 |

실행 뒤 FE·BE 프로세스와 이 실행의 컨테이너가 없어진 것을 확인했습니다.

### 후속 확인 (같은 날, `85054de`를 별도 세션에서 검토)

BE `c8d9fa0`를 새 임시 폴더에 받아 합성 서버(18080)를 띄웠고, 화면은 임시 빈 프로필의 헤드리스 Chrome으로 확인했습니다.

| 확인 | 결과 |
| --- | --- |
| BE 기본 설정 + FE 5173 합성 모드, `/prices` 첫 방문·새로고침, `/`, 다른 지역·품목·1년 | 재발급 401, 인증 안내·차단 표식 없음. 합성 안내·표시가 보이고 계약 오류 없음. 지역에 없는 품목은 바꿨다는 안내. 요청 호스트는 `localhost:5173`뿐 |
| 같은 서버, Orca 내장 브라우저 첫 방문 | 문서가 두 번 로드되며 첫 재발급이 끊겨 "로그인 상태를 확인하지 못했습니다"가 남음. 표식을 지운 뒤 3회는 401·안내 없음. 같은 이중 로드는 헤드리스 Chrome에서는 없었음 |
| BE 기본 설정 + FE 5277 | 재발급 403과 안내. 다음 로드는 재발급을 보내지 않고 안내 유지 |
| BE를 내린 상태에서 FE 5173 접속 | 재발급 502와 표식. BE를 다시 띄운 뒤에도 안내 유지 |
| BE에 `CORS_ALLOWED_ORIGINS=http://localhost:5277` | 적용되지 않음 (5277 빈 프로필도 403) |
| BE에 `APP_CORS_ALLOWED_ORIGINS=http://localhost:5277` | 5277 빈 프로필 401·안내 없음, 5173은 403. 403을 겪은 프로필은 표식 삭제 뒤 401·안내 없음 |
| 합성 설정만 뺀 FE(5277) | "응답을 처리할 수 없습니다", 가격 값 없음 |

**확인하지 않은 것**: 실제 KAMIS 표본 서버(KAMIS 호출 0), 모바일 화면 폭, 로그인·게시글 작성 흐름,
실제 BE에 붙인 `vite preview`·배포(번들 검사로만 확인), GitHub CI(푸시하지 않음), BE 테스트.
