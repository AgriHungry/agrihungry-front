# SCRUM-119 출하 전 시세 지켜보기 (FE 1단계)

- 계약: BE 저장소(AgriHungry/agrihungry-back-spring) `docs/watch/shipment-watch-contract.md` v1.1 (WG-1~WG-8). BE는 SCRUM-118.
- 스위치: `VITE_SHIPMENT_WATCH=true`일 때만 켜짐. 기본은 꺼짐.
- **Figma: 제안 프레임 있음.** 1단계 구현은 Figma 미확인 상태에서 기존 디자인 시스템(토큰·시트·확인 창·카드·칩)만으로 만들었다. 그 뒤 Figma "서비스 와이어프레임" 파일의 "디자인 초안 (Mobile · PC)" 페이지에 제안 프레임을 그렸다.
  - `v3_shipment_watch_pc (제안 · SCRUM-119)` (P1~P9): 이 구현을 기준으로 그렸다.
  - `v3_shipment_watch_mobile (제안 · SCRUM-119)` (W1~W6): 구현 전 초안이다. 탭 4개·2단계 시트·그룹 안 작물 추가 화면 등이 구현과 다르다. 구현을 기준으로 삼는다.
  - 남은 차이 후보: 그룹 삭제 확인 문구에 "되돌릴 수 없어요" 안내 추가(팀 결정 대기).
  - 화면은 작은 컴포넌트로 나눠 두었다(아래 "화면별 컴포넌트").
- **화면 모양: 디자인 v5.1 시안 적용(SCRUM-133).** 위 1단계의 제안 프레임 대신 v5.1의 watch 프레임을 기준으로 한다. 계약·API·스위치·동작은 그대로다.

## 화면과 동작

### 진입
- 헤더 프로필 메뉴: "내 프로필" 다음에 "출하 지켜보기"(`/watch`). 스위치가 꺼지면 없음.
- 가격 화면(`/prices`): 지역·품목을 고른 뒤 "출하 전 시세 지켜보기" 버튼.
  - 비로그인: 같은 자리의 "로그인하고 시세 지켜보기" 링크가 `/login?redirect=<지금 가격 주소>`로 보낸다. 로그인 뒤에는 가격 화면으로 돌아오며, 시트는 다시 눌러야 열린다(자동으로 열지 않음).
  - 로그인: 시트가 열린다. 품목·지역은 지금 화면 값으로 고정된다(바꾸려면 가격 화면에서 먼저 바꾼다). 내 그룹 목록(WG-1)에서 하나를 고르거나 "새 그룹 만들기"(이름 입력)를 고르고, 출하 예정일(오늘~+365일, KST)과 메모(선택, 20자)를 넣는다.
    - 기존 그룹: WG-6.
    - 새 그룹: WG-2에 항목 1개.
    - 가득 찬 그룹(30개)은 고를 수 없다. 그룹 20개면 "새 그룹 만들기"를 막는다.
    - 완료 뒤 "그룹에서 보기" / "가격 화면으로 돌아가기".
- `/watch`, `/watch/:groupId`는 `meta.requiresAuth`. 비로그인은 기존 가드가 `/login?redirect=`로 보낸다.

### 그룹 목록 `/watch` (WG-1, WG-2)
- 카드: 이름, 작물 수, 가까운 출하일(D-n, 없으면 "남은 출하 예정 없음"), 상태 요약 칩(0이 아닌 것만). 서버가 `summary: null`이면 요약을 숨긴다.
- 정렬은 서버 순서를 그대로 쓴다.
- "새 그룹 만들기": 이름만 받는 빈 그룹(WG-2, items 생략). 만든 뒤 상세로 이동.
- 빈 목록 안내, 20개 제한 안내(n/20), 불러오기 실패 시 다시 시도.

### 그룹 상세 `/watch/:groupId` (WG-3~WG-8)
- 머리: 이름, 작물 수, "소매 시세(KAMIS) 기준, 원 단위" 안내, "그룹 관리".
- 항목 카드:
  - 머리말: 품목·품종·등급, 지역·단위, 출하 예정일과 D-n / 오늘 출하 / 출하일 지남, 메모.
  - `offered: false`이면 "현재 제공되지 않는 품목". `null`이면 아무것도 표시하지 않는다.
  - 실측 영역("소매 시세 · 실측"): 상태 7종 문구와 기호, 기준가(등록할 때)·최신가·각 관측일, 변화량·변화율(UP/DOWN/UNCHANGED에서만).
    - 상태 문구: 올랐어요 / 내렸어요 / 변동 없음 / 등록 후 새 관측 없음 / 비교 기준 없음 / 가격 정보 없음 / 시세를 지금 볼 수 없음.
  - 예측 영역: "참고용" 표식과 옅은 회색 상자로 실측과 구별한다. 상태 5종 문구. AVAILABLE이면 예측가·기준일·대상일. 예측 범위는 계약에 없어 보이지 않는다.
- 그룹 관리 시트:
  - 이름 바꾸기(WG-4).
  - 그룹 삭제(WG-5): 확인 창 "이 그룹의 항목 N개도 함께 삭제되며 다른 그룹에는 영향이 없습니다." 삭제 뒤 목록으로 이동하고 안내를 띄운다.
- 항목 "관리" 시트:
  - 출하일·메모 고치기(WG-7). 바뀐 필드만 보내고, 메모를 지우면 `null`을 보낸다. 출하일이 그대로면 날짜 검사를 하지 않는다(지난 출하일 항목의 메모만 고치기 가능).
  - 목록에서 빼기(WG-8): 확인 창을 거친다.
- 작물 추가(WG-6): 지역 선택 칸(select)과 품목 선택 시트(ItemSheet)를 쓰고, 지역별 판매 품목과 최신 소매가는 가격 카탈로그 저장소에서 읽는다. 30개 제한.
- 서버 가격 조회가 꺼지면(실측 UNAVAILABLE) 상단에 안내를 띄운다. 이때 작물 추가 503은 시트 안에서 안내하고, 이름·삭제·수정은 그대로 된다.

### 공통 규칙
- 저장 중에는 버튼이 `aria-disabled`가 되고 함수 첫 줄에서 다시 누름을 막는다. 저장 중에는 시트·확인 창을 닫을 수 없다.
- 입력한 내용이 있으면 이탈 확인(`useLeaveConfirm` + `registerUnsavedInput`)을 띄운다. 목록, 상세, 가격 화면 시트 모두 해당.
- 오류 문구(`describeWatchError`):
  - 계약 8장의 코드마다 한국어 문구가 있다.
  - 400 필드 오류는 해당 필드 옆에 표시하고, `errors`의 `items[0].shipDate` 같은 경로는 마지막 이름으로 맞춘다.
  - 404 `WATCH_GROUP_NOT_FOUND`: 목록으로 이동한다.
  - 404 `WATCH_ITEM_NOT_FOUND`: 상세를 다시 읽는다.
  - 409 중복 항목·이름 중복: 필드 옆에 표시한다.
  - 409 제한: 시트 안에 안내한다.
  - 503 `PRICE_API_UNAVAILABLE`: "지금은 작물을 추가할 수 없어요".
  - 401: 기존 세션 처리에 맡긴다.
- 응답 형식이 계약과 다르면 parse 오류로 처리한다(`assertGroupList` / `assertGroupDetail` / `assertWatchItem`).
- 모바일 우선: 기본은 한 열이고 시트는 아래에서 올라온다. 768px 이상에서는 같은 시트가 가운데 대화상자가 되고(`FormSheet`), 작물 카드는 2열, 그룹 카드는 1200px 이상에서 3열이 된다.
- 첫 진입은 카드 모양 스켈레톤을 보인다. 작물을 담거나 뺀 뒤에는 보이던 목록을 두고 그 자리에서 바뀐다.

## 계약 대응

| 계약 | FE |
| --- | --- |
| WG-1 `GET /watch-groups` | `watchApi.listGroups` → 목록, 가격 화면 시트 |
| WG-2 `POST /watch-groups` | `createGroup({name, items})`: 빈 그룹이면 items 생략, 가격 화면 새 그룹이면 1개 |
| WG-3 `GET /watch-groups/{id}` | `getGroup` → 상세 |
| WG-4 `PATCH /watch-groups/{id}` | `renameGroup` |
| WG-5 `DELETE /watch-groups/{id}` | `removeGroup` (204) |
| WG-6 `POST /watch-groups/{id}/items` | `addItem`: 빈 메모는 생략 |
| WG-7 `PATCH /watch-groups/{id}/items/{itemId}` | `updateItem`: 바뀐 필드만, 메모 지우기 `null`, 빈 patch는 요청하지 않음 |
| WG-8 `DELETE .../items/{itemId}` | `removeItem` (204) |

## 실제 BE(local)와 붙이기

FE `.env.local` (개발 서버):

```
VITE_USE_MOCK=false
AGRIHUNGRY_DEV_API_PROXY_TARGET=http://localhost:8080
VITE_SHIPMENT_WATCH=true
VITE_PRICE_API=live
```

- `VITE_PRICE_API=live`: 작물 추가의 지역·품목 목록과 최신 소매가는 가격 API(I-1 등)에서 읽는다. 이 값이 없으면 작물 추가 시트에 "작물을 고를 수 없어요"가 뜬다. 목록·상세·가격 화면 버튼은 이 값과 무관하다.
- BE(SCRUM-118 문서 기준, FE가 직접 확인한 값 아님): 가격 조회를 켜야 실측이 나온다(`APP_PRICE_READAPI_ENABLED=true`, `DATAORIGIN=synthetic`, `AVAILABILITY_SOURCE=service-list`). 끄면 실측 UNAVAILABLE, `offered`·`summary`가 null이 되고 작물 추가가 503이 된다.
- 실제 카탈로그는 mock과 번호가 다르다(예: 품목 101·102, 지역 3211 포함 14곳). 화면은 카탈로그에서 받은 번호만 쓰므로 번호를 코드에 고정하지 않았다.
- **실제 BE와는 연결해 확인하지 않았다.** 1단계는 mock과 테스트로만 확인했다.

## 개발 mock

- `VITE_USE_MOCK=true` + `VITE_SHIPMENT_WATCH=true`로 개발 서버를 켠다.
- `mock-farmer@example.test`에 시드 그룹 3개가 있다:
  - "12월 출하 예정": 실측 6종, 예측 여러 상태.
  - "지난 출하 정리": 지난 출하일, 제공되지 않는 품목.
  - "1월 출하 (빈 그룹)".
- 다른 계정은 빈 목록에서 시작한다. 변경 내용은 탭 메모리에만 남는다.
- `/dev/mock-states` → "출하 지켜보기 mock 상태"에서 바꿀 수 있는 것:
  - 서버 가격 조회 켜짐/꺼짐;
  - 실측·예측 상태 강제(auto이면 시드 그대로);
  - 다음 요청에 계약 오류 걸기(쓰기 / 상세 / 목록);
  - 시드로 되돌리기.
- mock 코드는 `src/mocks/watch/`에 있고 운영 빌드에서 빠진다(`check:build`).

## 화면별 컴포넌트 (2단계 Figma 매핑용)

| 화면 | 컴포넌트 (경로는 `src/` 기준) | 공용 요소 |
| --- | --- | --- |
| 가격 화면 진입 | `components/watch/WatchPriceButton.vue` (`components/price/PriceExplorer.vue`가 스위치로 지연 로드) | `RouterLink`, `useLeaveConfirm` |
| 가격 화면 시트 | `WatchAddFromPriceSheet.vue` → `components/common/FormSheet.vue`, `WatchShipFields.vue` | `styles/sheet.css`, 라디오 카드 |
| 그룹 목록 | `views/watch/WatchGroupsView.vue` → `WatchGroupCard.vue`, `WatchGroupNameSheet.vue` | `.page-title`, `.notice`, 빈 상태 |
| 그룹 상세 | `views/watch/WatchGroupDetailView.vue` → `WatchItemCard.vue` (→ `WatchActualPanel.vue`, `WatchPredictionPanel.vue`) | `ConfirmDialog` (그룹 삭제·항목 빼기) |
| 그룹 관리 | `WatchGroupManageSheet.vue`, `WatchGroupNameSheet.vue` (이름 바꾸기) | `.post-sheet__option` |
| 항목 관리 | `WatchItemMenuSheet.vue`, `WatchItemEditSheet.vue` (→ `WatchShipFields.vue`) | `.post-sheet__option` |
| 작물 추가 | `WatchItemAddSheet.vue` → `WatchShipFields.vue` | `components/price/ItemSheet.vue` (`closeOnWide=false`, `showPrice`), `usePriceCatalogStore` |
| 프로필 메뉴 | `components/account/AccountMenu.vue` (`features/account/accountMenu.js`의 `watch` 항목) | 기존 메뉴 |

- 스타일: `src/styles/watch.css`, 시트·입력 칸·위 줄은 챌린지와 함께 쓰는 `src/styles/sheet.css`. 기존 토큰만 쓴다.
- 화면 규칙(문구·상태·검증)은 `features/watch/watchContract.js`의 순수 함수에 모았다. 2단계에서 배치를 바꿔도 이 파일은 그대로 쓸 수 있다.

## 계약과 다른 점·판단한 점

1. 진입점은 헤더 프로필 메뉴와 가격 화면 버튼이다. 하단 주요 메뉴에는 넣지 않았다(기존 메뉴 유지).
2. 비로그인이 가격 화면에서 누르면 로그인 뒤 가격 화면으로만 돌아온다. 시트 자동 열기와 입력 복원은 하지 않는다.
3. 가격 화면 시트에서는 품목·지역을 바꿀 수 없다(지금 화면 값으로 고정).
4. 이름 길이는 앞뒤 공백을 뺀 코드 포인트 수로 센다(BE와 같게 맞춤).
5. WG-6에서 빈 메모는 `null` 대신 필드를 생략한다. WG-7에서 메모 지우기는 `null`이다.
6. 예측 `NOT_SUPPORTED`는 BE 문서대로 "예측 조회 실패"도 포함하는 것으로 보고 "예측 없음" 문구 하나로 보여 준다(DISABLED는 "예측 준비 중").
7. 작물 추가는 가격 카탈로그(`VITE_PRICE_API=live`)가 있어야 한다. 없으면 안내만 띄운다.

## 2단계 할 일

- Figma 제안 프레임과 남은 차이를 정한다: 그룹 삭제 확인 문구에 "되돌릴 수 없어요" 안내 추가(팀 결정 대기).
- 실제 BE(local 8080)와 연결해 전 흐름을 확인한다. 특히 가격 조회 꺼짐, 카탈로그 번호, 오류 `errors` 경로.
- 로그인 뒤 가격 화면 시트 자동 열기 여부를 정한다.
- 하단 메뉴·홈 카드 진입 여부를 정한다.
