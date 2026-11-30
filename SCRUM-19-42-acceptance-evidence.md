# SCRUM-19 · SCRUM-42 인수 점검 기록 (2026-11-30)

로컬 검토 기록이다. Jira·Notion에는 쓰지 않았고 push·PR도 하지 않았다. 티켓을 닫지 않는다.
실제 BE 인증과 가격 검증은 하지 않았다 (mock·stub만 사용).

- 기준 코드: `origin/dev` `fca3f7f` (PR #6 병합). 작업 브랜치 `feat/SCRUM-19-42-acceptance` (Orca 새 worktree)
- 정책 기준: [35 API 명세 v2](https://app.notion.com/p/423790e5641881b79810c68cde0ee87c) (2026-11-30 편집본)
- Figma `DwwXKIztOTHXKDy8BaNtIk` 37:438은 최종 시안이 아니고 예전 도매가 문구·비밀번호 조합 규칙이 남아 있어 외형 구현 근거로 쓰지 않았다.

## 결론

| 티켓 | 코드·테스트 기준 | 완료로 옮길 수 있나 |
| --- | --- | --- |
| SCRUM-19 (W05) | mock 인수 조건 충족. 하위 SCRUM-59·60 완료 | **아니오**: 완료 선행 W01(SCRUM-15)이 진행 중이다 |
| SCRUM-42 (W28) | mock 인수 조건 충족. PR #3 병합·CI 성공 | **아니오**: 완료 선행 W05(SCRUM-19)가 진행 중이다 |

## 선행 관계 (Jira, 2026-11-30 확인)

- SCRUM-15 (W01, 담당 이영후): **진행 중**. 하위 SCRUM-57(이영후) 완료, **SCRUM-58(고경민, 화면·FE 계약 정합성) 진행 중**.
  SCRUM-15 본문은 "SCRUM-58에 실제 Figma 프레임·최신 ERD, D2 타인 좋아요 목록 제외, D32 통계 UI 근거를 등록한 뒤 인수 여부를 확인한다"고 적어 두었다.
- SCRUM-17 (W03): 완료.
- SCRUM-19 (W05): 진행 중. 하위 SCRUM-59(이영후, 11/30 17:09 완료)·SCRUM-60(고경민, 11/29 완료). 하위 작업이 끝났어도 상위는 W01 때문에 막혀 있다.
- SCRUM-42 (W28): 진행 중. 선행은 W05 하나.

## SCRUM-19 인수 조건별 근거

| 조건 | 근거 | 상태 |
| --- | --- | --- |
| 페이지 번호와 커서를 각 화면에서 처리 | `src/api/pagination.js`, `src/composables/usePageList.js`·`useCursorList.js`. 개발 화면 `/dev/api/pages`·`/dev/api/cursor`. `tests/pagination.test.mjs`, `tests/cursorList.test.mjs` | mock 충족. 실제 목록 화면(게시글 W17 SCRUM-31, 알림 W36 SCRUM-50)은 아직 없음 → 그 티켓에서 같은 composable을 써야 함 |
| mock으로 401·403·404·503 전환과 빈 목록 | `src/api/errorPresentation.js`, `/dev/api/errors`, `tests/errorPresentation.test.mjs`, 페이지·커서 빈 목록 테스트 | 충족 |
| 인증 재발급 흐름 자체는 W09에서 검증 | SCRUM-23 범위. 이 브랜치는 리뷰 후 A-5 401 분류만 고쳤다(아래 SCRUM-59 후속 2) | W09 대상 |
| 하위 작업 완료와 통합 확인 | SCRUM-59·60 완료. SCRUM-59 코멘트의 전달 사항은 아래 참고 | 충족 |
| 실제 완료 선행·PR 병합·CI | PR #2(SCRUM-60) 병합, dev push CI 성공(run 46225989320). 최신 dev `fca3f7f` CI 성공(run 46363911928) | PR·CI 충족, **W01 미완료** |

명세 v2 대조: page=1부터, size 기본 20·최대 100, 범위 밖 페이지는 200·빈 content, 첫 커서 생략, `nextCursor` null이면 마지막. FE 구현과 일치한다.
FE는 서버가 준 빈 문자열 `nextCursor`를 형식 오류로 처리한다. 명세는 요청 쪽 빈 커서를 첫 페이지로 본다고만 적어서 충돌하지 않는다.
`INVALID_CURSOR`(400)는 공통 `badRequest`로 표시된다. 커서 목록을 자동으로 다시 불러올지는 명세에 없어 바꾸지 않았다.

## SCRUM-59 코멘트(11/30 17:09) 후속

1. **503 `AUTH_STATE_UNAVAILABLE` = 회전 미시작 보장 여부**: FE(`src/auth/session.js` `REFRESH_SAFE_503_CODE`)는 서버가 직접 만든 이 응답을 재시도 가능으로 본다고 가정하고 주석에도 적어 두었다. 명세 v2 §1은 "회전을 시작하지 않았음을 보장하는 503만 재시도 가능"이라고만 하고 이 코드가 그 보장인지는 명시하지 않는다. **BE(A-5 구현, W07·W08)의 확인이 필요하다.** FE만으로는 닫을 수 없다.
2. **code 없는 401**: `tests/codelessUnauthorized.test.mjs`를 추가했다.
   - 보호 요청이 code 없는 401을 받으면(problem+json에 code 없음, HTML, 빈 본문) 재발급·재전송 없이 401을 돌려주고 화면은 '로그인 필요'로 분류한다 (명세: 재발급은 `AUTH_TOKEN_EXPIRED`에서만). 이 동작은 바꾸지 않았다.
   - **A-5의 code 없는 401 (리뷰 후 정정)**: 처음 커밋(`6cdc241`)은 기존 `classifyRefreshFailure`가 모든 401을 세션 종료(`terminated`)로 보고 회전 불명확 표식을 지우는 동작을 "확정 결과"로 고정했다. 이는 근거가 없었다. 명세 v2 §1은 A-5의 `AUTH_UNAUTHORIZED`·`AUTH_REFRESH_REUSED`만 세션 종료로 정하고, 회전 성공 여부가 불명확하면 같은 쿠키로 자동 재시도하지 않고 재로그인을 안내하라고 한다. "모든 HTTP 401이면 회전이 일어나지 않았다"는 보장은 명세·SCRUM-59 코멘트 어디에도 없다. code 없는 401은 게이트웨이·프록시가 만들었을 수 있고 그 뒤 A-5가 회전을 끝냈는지 알 수 없다.
   - 그래서 `src/auth/session.js` `classifyRefreshFailure`를 고쳤다: problem+json이고 code가 `AUTH_UNAUTHORIZED`·`AUTH_REFRESH_REUSED`인 401만 `terminated`(표식 지움, 다른 탭에 종료 알림). code 없는·잘못된 본문·계약 밖 code의 401은 `uncertain`(cause `unauthorized-unknown`): 표식을 남기고 다른 탭에 불명확 알림, 잠금 안의 명시적 로그인 전까지 어느 탭·새 탭도 A-5를 보내지 않는다. 기존 코드 없는 503 처리와 같은 규칙이다.
   - 테스트: 분류 7건, 잘못된 본문 7종(code 없음·HTML·빈 본문·잘린 JSON·text/plain·배열·숫자 code), 두 탭 동시 만료(A-5 1회, 늦은 탭 `blocked`)와 새 탭 첫 로딩(`blocked`, A-5 없음), 로그아웃은 표식 유지·로그인만 해제, 알아볼 수 있는 401 2종(표식 지움, 다른 탭 `ended-elsewhere`, 새 탭은 다시 확인), 쿠키 없는 진짜 첫 방문(안내 없음·표식 없음, 다음 방문도 같음). 이전 `session.js`로 돌리면 22개 중 15개가 실패한다.
   - **UX 비용**: 게이트웨이가 쿠키 없는 첫 방문에도 code 없는 401을 준다면, 그 방문자는 "로그인 상태를 확인하지 못했습니다" 안내를 보고 로그인 전까지 다음 방문도 같은 안내를 본다(A-5는 보내지 않음, 로그인은 가능). 명세대로 BE가 A-5에 problem+json code를 주면 생기지 않는다. **BE·배포(W07·W08, 운영 게이트웨이)에서 A-5 401이 항상 problem+json code를 갖는지 확인이 필요하다.**
   - **열린 정책**: 보호 요청이 code 없는 401을 받은 뒤에도 현재 FE 세션은 `authenticated`로 남는다(토큰 유지, notice 없음). 명세에 규칙이 없어 바꾸지 않았고 테스트로 고정하지 않았다. W09(SCRUM-23) 통합 검증에서 유지와 종료 중 하나를 정해야 한다.

## SCRUM-42 인수 조건별 근거

| 조건 | 근거 | 상태 |
| --- | --- | --- |
| 지역·품목 선택, 최근/기간 가격, 예측 없음·결측·관련 글 | `src/features/prices/usePriceExplorer.js`, `src/components/price/*`, `tests/priceExplorer.test.mjs`(예측 `available:false` → empty, `MISSING` → price null, 미수집 지역), `tests/priceSeries.test.mjs`, `tests/priceChart.test.mjs` | mock 충족 |
| B1·B2 게시글 카드 2개 | `usePriceExplorer.js:180` (P-1 `size: 2`, B2는 `itemId` 포함), `tests/livePriceSource.test.mjs` "page=1·size=2" | 충족 |
| 선행·PR 병합·CI | PR #3 병합(`f387d55`, 커밋 351b4e0·2427c50·742b3df 포함), PR CI SUCCESS, dev push CI run 46359994696 성공 | PR·CI 충족, **W05 미완료** |

가격 정책은 명세 v2 §5(KAMIS RETAIL, regionCode, D33 직전 유효 거래 비교)를 따른다. 실제 I-0~I-4 BE 응답 검증은 W33(SCRUM-47)·W34(SCRUM-48) 범위이고 하지 않았다.

## 이 브랜치의 검사 결과 (로컬, Node v26.13.1)

| 명령 | 결과 |
| --- | --- |
| `npm test` | 기준 dev `fca3f7f`: 203/203 → 첫 커밋 `6cdc241`: 208/208 → 리뷰 정정 후: 225/225 통과, 실패 0 |
| `npm run build` | 성공 |
| `npm run check:build` | PASS (12 files, API base "/api/v1", dev mock excluded) |

린트 스크립트는 저장소에 없다.

## 다음 행동 (담당·순서)

1. 고경민: SCRUM-58에 화면·FE 계약 정합성 근거(Figma 최신 프레임, ERD, D2·D32)를 등록 → 이영후와 SCRUM-15 통합 확인 후 W01 완료.
2. W01이 끝나면 SCRUM-19를 이 기록과 CI 링크로 완료 처리하고, 이어서 SCRUM-42도 완료 처리한다.
3. BE(W07·W08): A-5의 503 `AUTH_STATE_UNAVAILABLE`가 회전 시작 전에만 나가는지 확인해 명세 §1에 적는다. 확인 결과가 다르면 FE `REFRESH_SAFE_503_CODE` 처리를 고친다.
   같은 확인에서 A-5의 401이 (게이트웨이를 거쳐도) 항상 problem+json `AUTH_UNAUTHORIZED`·`AUTH_REFRESH_REUSED`로 오는지 확인한다. 아니면 첫 방문 UX 비용이 생긴다 (위 SCRUM-59 후속 2).
4. W09(SCRUM-23): 보호 요청이 code 없는 401을 받은 뒤 세션을 유지할지 종료할지 정하고 통합 테스트에 넣는다.
5. 이 브랜치의 테스트 추가는 Codex 리뷰 후 dev PR로 올릴지 정한다 (아직 push하지 않음).
