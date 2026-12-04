# 가격 예측 차트와 결과 없음 상태 (SCRUM-48 / W34)

Jira 완료 기준: "날짜·단위가 맞는 실측/예측 구분, 기준일과 조회 범위, 미제공 구간·결과 없음 화면을 검증."
이 문서의 검증은 **mock·합성 값과 테스트**로 한 것이다. 실제 BE 연동, 실제 예측 데이터, 운영 확인은 하지 않았다.

## 따른 BE 계약

- BE 저장소 `docs/price/price-read-api.md` 8장(8.1~8.4)과 0장·3~6장. 읽은 시점의 `origin/dev`는
  `dbeb8f555ced8b37c970a13c44460ff1352acb28`, 이 문서를 마지막으로 바꾼 커밋은 `68c322445d9fb88496e66531be3cfb370ae2b78a`
  (I-4는 BE PR #59로 dev에 병합). BE 문서는 I-4를 "검토용 부분 구현, 잠정"으로 적는다.
- 운영 BE는 가격 API가 꺼져 있다(다섯 경로 503 `PRICE_API_UNAVAILABLE`). 서비스용 예측 산출물은 아직 없다.

## 응답 계약 검사 (`priceContract.js`)

실제(`KAMIS`)·합성(`SYNTHETIC`) 소스에 같은 검사를 쓴다. 어기면 I-3과 같은 `CONTRACT_MISMATCH` → 예측 구역만 재시도 가능 오류.

| 대상 | 조건 |
| --- | --- |
| `source`·`priceType`·`currency` | I-3과 같음 (`KRW`만) |
| `item`·`region`·`unit` | `item.itemId` 정수, `item.name`·`region`·`unit` 비어 있지 않은 문자열 |
| `available`·`predictions` | boolean·배열. 점이 하나 이상일 때만 `true` |
| 점 | `date`는 실제 있는 `YYYY-MM-DD`이고 중복 없음, `price`는 0 이상 정수 |
| `baseDate`·`generatedAt`·`modelVersion`·`interval` | 키는 있어야 하고 `null` 허용. 단 `available:true`면 `baseDate` 필수(FE 선택, 아래 F6) |
| `lowerBound`·`upperBound` | 검사하지 않고 그리지 않음 |

## 상태별 화면 (`predictionView.js`, `PredictionStatus.vue`)

예측 안내는 차트 아래 `aria-live="polite"` 영역에 나온다. 실측(I-3)·최신 가격·관련 글은 아래 어떤 예측 상태에서도 바뀌지 않는다.

| 상태 (`data-prediction-state`) | 조건 | 화면 | 다시 확인 버튼 | mock |
| --- | --- | --- | --- | --- |
| `available` | 점 있음 | 차트의 빈 원(이어지는 날짜만 점선)·표. "가격 예측 — 기준일 · 예측 대상 기간(건수) · 모델", 오늘까지 날짜의 예측이 있으면 건수 | 없음 | `prediction`, `prediction-sparse` |
| `none` | `available:false`, `baseDate:null` | "예측 정보 없음 — 아직 제공되지 않습니다" | 없음 | `normal` 등 |
| `outOfRange` | `available:false`, `baseDate` 있음 | "선택한 기간에는 예측이 없습니다 — 예측 기준일 · 조회한 대상 기간" | 없음 | `prediction-old` |
| `unavailable` | 503 + `PRICE_API_UNAVAILABLE` | "가격 예측은 현재 제공되지 않습니다" | **없음** | `prediction-unavailable` |
| `error` (재시도 가능) | 네트워크, 5xx, 다른 503, 계약 위반 | "예측 정보를 확인하지 못했습니다" | 있음 | `prediction-error` |
| `error` (재시도 불가) | 400·404(`ITEM_NOT_AVAILABLE_IN_REGION` 등) | 같은 제목 + 공통 오류 분류의 안내(I-3과 같은 `describeApiError`) | 없음 | — (테스트) |
| `mismatch` | 예측의 `unit`·`currency`가 I-3과 다름 | "예측을 표시하지 않습니다 — 단위나 통화가 달라…". 차트·표에 넣지 않음 | 없음 | `prediction-unit` |
| `waiting` | 예측은 있으나 기간 가격이 로딩·오류·빈 결과 | "예측 있음 — 기준일·대상 기간·모델", 차트·표는 기간 가격이 표시될 때 | 없음 | — (테스트) |

합성 시연 모드에서는 예측 안내에도 `합성` 표시가 붙는다.

## FE 선택 (BE 계약이 정하지 않은 것)

| # | 선택 | 이유 |
| --- | --- | --- |
| F1 | I-4 `from` = 선택한 실측 기간의 시작일, `to` = 오늘 + 그 기간의 일수(1개월 +30 … 1년 +365). 두 값을 항상 함께 보냄. 기간을 바꾸면 예측도 다시 조회 | 이전의 "내일~+30일"은 지난 대상일(Q6)을 빼고 오래된 기준일의 예측을 통째로 놓쳤다. 생략하면 배치의 점이 전부 와서 아주 오래된 점이 x축을 늘리고 "선택 기간"의 뜻이 없어진다. 앞쪽 길이를 기간에 맞추면 예측이 차트의 절반 남짓을 넘지 않고, 가장 짧은 1개월도 ML 오프라인 산출물의 최대 28일(Q3)을 덮는다. 앞뒤 합이 4년 한도 안 |
| F2 | 503 `PRICE_API_UNAVAILABLE`을 확인한 뒤에는 **기간 변경**으로 I-4를 다시 묻지 않음. 품목·지역 변경과 새로고침은 다시 확인 | 이 응답은 파라미터와 무관하다(8.1) |
| F3 | 드문 점: 모든 예측점을 빈 원으로 표시. 날짜가 하루 차이인 점만 점선으로 잇고, 사이 날짜를 만들지 않음. 표에는 응답의 점만 | 점은 연속 일자가 아닐 수 있다(Q3) |
| F4 | 실측과 같은 날짜의 예측(Q6): 차트는 두 값을 겹쳐 그리고, hover는 "실측"과 "예측" 두 줄, 표는 같은 날짜의 예측 행과 실측 행을 나란히(합치지 않음). 대체 설명에 겹치는 건수. 드문 점은 8px 안에서 hover가 잡음 | 어느 쪽도 다른 값을 가리지 않게 |
| F5 | 단위·통화 불일치는 예측만 숨기고 안내. 단위를 확인할 I-3 응답이 없을 때도 그리지 않음 | 다른 응답과 섞지 않는 기존 `currentSeries` 처리와 같은 방향 |
| F6 | `available:true`인데 `baseDate`가 `null`이면 계약 위반 | 8.2에서 `null`은 선택한 배치가 없을 때뿐이고, 화면은 기준일을 반드시 보여야 한다(Q5) |
| F7 | 오래된 기준일에 대한 별도 경고·신선도 한도 없음. 기준일만 표시 | 계약에 신선도 한도가 없다(Q5) |

그 밖에: 날짜 눈금의 가운데 라벨은 양 끝과 48px 안으로 붙으면 뺀다.

## 개발 화면에서 보기

`npm run dev` + `VITE_USE_MOCK=true`에서 `/prices?mock=<값>`. 값은 위 표의 mock 열이며 `/dev/mock-states` 아래에도 링크가 있다.
mock의 I-4는 8.2의 키·조회 규칙(함께 생략/지정, 4년, 배치를 고른 뒤 기간으로 자름)을 따르고 값은 모두 표본이다.

합성 시연 모드(`dev-server/devSyntheticPrice.js`)는 켜는 조건만 다루고 경로를 가리지 않으므로 고치지 않았다. I-4 응답 검사는
`createPriceContractChecks('SYNTHETIC')`에 함께 들어간다. [합성 가격의 로컬 시연](synthetic-price-local-demo.md) 참고.

## 검증 (2026-12-05, Windows, Node 26.13.1)

| 확인 | 결과 |
| --- | --- |
| `npm test` | 731건 통과, 실패·skip 0 (마지막 실행). 같은 코드에서 앞서 7회 중 1회는 실패가 있었다(아래) |
| `npm run build`, `npm run check:build` (PowerShell) | 성공, `check:build` PASS (25 files) |
| 새 테스트 `tests/pricePrediction.test.mjs` | 계약 검사, 상태 구분, 조회 범위, mock 모양, I-4만 503일 때 실측 유지, 드문 점·겹침·단위 불일치, 차트·표·상태 영역 SSR 렌더링 |
| 헤드리스 Chrome 스크린샷(mock 개발 서버, 폭 820px, 1개월) | `prediction`·`prediction-unit`·`prediction-error` 화면 확인. F1 변경 전에는 `prediction-sparse`·`prediction-unavailable`·`prediction-old`도 확인. 개발 서버와 Chrome은 종료 |

실패 1회: F1 변경 직후의 `npm test` 한 번이 종료 코드 1이었고 단언 하나가 `actual 1, expected 0`이었다. 출력을 끝부분만 남겨
**어느 테스트인지 확인하지 못했다.** 이어서 반복한 전체 실행과 `tests/signupDocuments.test.mjs` 단독 실행은 통과했다. 알려진
`signupDocuments`의 병렬 Vite build 잠금 충돌과 모양은 맞지만 그것이라고 확정하지 않는다.

Git Bash에서의 `npm run build`는 출력 없이 종료 코드 1이었고, 같은 worktree에서 `node node_modules/vite/bin/vite.js build`와
PowerShell의 `npm.cmd run build`는 성공했다. 원인은 확인하지 않았다.

**미검증**: 실제 BE 연동(I-4 포함, 합성 서버 포함), 실제 예측 데이터(ML 산출물), 운영·배포, 사람의 브라우저 수동 조작
(hover·기간 변경 클릭·키보드), 스크린 리더의 실제 낭독, 모바일 폭, GitHub CI.

## 남은 위험

- BE I-4 자체가 잠정(8.3 Q1~Q6, `interval` 라벨 ML 확정 대기)이라 바뀌면 검사·문구를 다시 맞춰야 한다.
- 설정한 `interval` 라벨 하나의 점만 나온다(Q2). horizon마다 라벨이 다르면 화면에는 일부 점만 보인다.
- 선택 기간의 앞쪽 길이(F1)보다 먼 대상일의 점은 보이지 않는다. 1년 선택이 최대다.
- 오래된 배치의 예측이 안내 없이 "가격 예측"으로 보인다. 사용자는 기준일로만 구분한다(F7).
- 일별 점이 많으면(긴 기간) 빈 원이 이어져 선처럼 보인다. 값은 모두 실제 응답 점이다.
