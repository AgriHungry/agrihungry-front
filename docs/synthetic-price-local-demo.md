# 합성 가격의 로컬 시연 (SCRUM-77)

BE 초안 [PR #44](https://github.com/AgriHungry/agrihungry-back-spring/pull/44)의 일회용 가격 서버는 지어낸 시험 값에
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
| 합성 시연 | `SYNTHETIC`만 | 상단에 "합성 시험 데이터…" 안내, 제목 "합성 가격(실제 아님)", 값 옆 `합성` 표시, 출처 줄 "합성 시험 데이터(SYNTHETIC) · 실제 가격 아님", 차트 범례·툴팁 "합성 값". 수집 시각은 표시하지 않음 |
| 실제 연결(live) | `KAMIS`만 (이전과 같음) | 이전과 같음 |

한 모드는 한 가지 `source`만 받습니다. 합성 모드에서 `KAMIS` 서버(실제 고정 표본 시연 서버 포함)에 붙으면
"응답을 처리할 수 없습니다"가 나옵니다. 그 서버를 볼 때는 `AGRIHUNGRY_DEV_SYNTHETIC_PRICE`를 지웁니다.

I-0·I-1(지역·품목)과 P-1(관련 글) 응답에는 `source`가 없어 검사하지 못합니다. 관련 글은 연결한 BE의 게시글이며 상세로 연결됩니다.
화면 맨 위의 페이지 제목·설명("품목별 소매가" 등)은 바꾸지 않았고, 바로 아래 합성 안내와 각 가격 영역의 표시로 구분합니다.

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
# 창 1: BE PR #44 브랜치를 받은 BE 저장소 루트. 표본 경로 변수가 없어야 합성 자료가 됩니다.
Remove-Item Env:PRICE_ACCEPTANCE_SNAPSHOT_DIR, Env:PRICE_ACCEPTANCE_RUN_DIR -ErrorAction SilentlyContinue
.\mvnw.cmd -B spring-boot:test-run "-Dspring-boot.run.main-class=com.agrihungry.price.acceptance.PriceDemoServer"
# 배너의 "DATA : SYNTHETIC"을 확인합니다. 기본 http://127.0.0.1:18080 (PRICE_DEMO_PORT로 변경). 종료는 Ctrl+C.

# 창 2: FE 저장소 루트
npm.cmd ci
$env:VITE_USE_MOCK='false'; $env:VITE_PRICE_API='live'
$env:AGRIHUNGRY_DEV_API_PROXY_TARGET='http://127.0.0.1:18080'
$env:AGRIHUNGRY_DEV_SYNTHETIC_PRICE='true'
npm.cmd run dev          # http://localhost:5173/prices
# 끝낸 뒤
Remove-Item Env:VITE_USE_MOCK, Env:VITE_PRICE_API, Env:AGRIHUNGRY_DEV_API_PROXY_TARGET, Env:AGRIHUNGRY_DEV_SYNTHETIC_PRICE
```

시작 로그에 `[dev api proxy]`와 `[dev synthetic price]`가 보이면 켜진 것입니다.

- 합성 자료의 날짜는 2026-11-02 ~ 11-05로 고정입니다. 화면의 조회 기간은 오늘 기준이라, 날짜가 지나면 짧은 기간부터 기간 가격이 비어 보입니다(필요하면 3개월·6개월·1년 선택).
- 이 BE에는 I-4(예측)가 없어 "예측 정보를 확인하지 못했습니다"가 나옵니다.
- BE의 기본 허용 Origin은 `http://localhost:5173`입니다. 다른 포트로 FE를 띄우면 첫 로딩의 재발급이 403이 되어
  "로그인 상태를 확인하지 못했습니다" 안내가 나옵니다(가격 조회에는 영향 없음). 바꾸려면 BE 창의 `CORS_ALLOWED_ORIGINS`를 FE origin으로 둡니다.

## 계약과의 충돌

- API 명세 v2 §5(Notion "35 API 명세 (설계 초안 v2)")는 I-2·I-3이 `source: "KAMIS"`, `priceType: "RETAIL"`, `currency: "KRW"`를 반환한다고 정합니다.
  BE PR #44의 `SYNTHETIC`은 v2에 없는 값이고, BE 문서(`docs/price/price-read-api.md` 0.3)도 개발·테스트 응답 전용으로 적습니다.
- 이 변경의 처리: v2 계약(live)은 그대로 두고, `SYNTHETIC`은 개발 서버 전용의 별도 계약으로만 받습니다. Notion·API 명세는 수정하지 않았습니다.
- 대안(팀 결정 필요): `SYNTHETIC`을 계속 쓸 것이라면 v2 §5에 "개발·테스트 전용 값, 운영 응답에는 없음"을 명시합니다.
  명세를 바꾸지 않으려면 BE가 `source` 대신 별도 필드로 합성 여부를 알리는 방법이 있으나, 그러면 기존 live FE가 합성 값을
  `KAMIS`로 받아들이게 되어 권장하지 않습니다.
- BE `docs/verification/SCRUM-77-frozen-retail-price-acceptance.md` 6장의 FE 실행 명령에는
  `AGRIHUNGRY_DEV_SYNTHETIC_PRICE=true`가 없습니다. 합성 서버를 화면에서 보려면 추가해야 합니다(BE 저장소는 수정하지 않음).

## 확인 기록 (2026-12-04, Windows)

| 확인 | 결과 |
| --- | --- |
| `node --test --test-concurrency=2 "tests/**/*.test.mjs"` | 624건 통과, 실패·skip 0 (변경 전 같은 worktree 603건 통과) |
| `npm.cmd run build` → `npm.cmd run check:build`, `NODE_ENV=development VITE_USE_MOCK=true`로 한 번 더 | 모두 통과 |
| BE PR #44 `c8d9fa0`를 별도 임시 폴더에 받아 위 `spring-boot:test-run` 실행 (`PRICE_DEMO_PORT=18144`, `MAVEN_OPTS=-Xmx512m`, `-Dspring-boot.run.jvmArguments=-Xmx384m`) | 합성 자료로 기동 |
| 그 BE + FE 개발 서버(포트 5277, 합성 모드), Orca 내장 브라우저 `/prices`·`/` | 합성 지역·품목·가격·차트·표가 합성 표시와 함께 보임. 관련 글은 빈 목록 |
| 같은 BE + 합성 설정만 뺀 FE 개발 서버 | KAMIS 전용 계약이 거부해 "응답을 처리할 수 없습니다", 가격 값 없음. 지역 이름은 `source`가 없는 I-0이라 보임 |

실행 뒤 FE·BE 프로세스와 이 실행의 컨테이너가 없어진 것을 확인했습니다.

**확인하지 않은 것**: 실제 KAMIS 표본 서버(KAMIS 호출 0), 포트 5173 조합, 모바일 화면 폭, 로그인·게시글 작성 흐름,
실제 BE에 붙인 `vite preview`·배포(번들 검사로만 확인), GitHub CI(푸시하지 않음), BE 테스트.
