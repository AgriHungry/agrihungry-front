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
| 인증 재발급 흐름 자체는 W09에서 검증 | SCRUM-23 범위. 이 브랜치는 재발급 로직을 바꾸지 않았다 | W09 대상 |
| 하위 작업 완료와 통합 확인 | SCRUM-59·60 완료. SCRUM-59 코멘트의 전달 사항은 아래 참고 | 충족 |
| 실제 완료 선행·PR 병합·CI | PR #2(SCRUM-60) 병합, dev push CI 성공(run 46225989320). 최신 dev `fca3f7f` CI 성공(run 46363911928) | PR·CI 충족, **W01 미완료** |

명세 v2 대조: page=1부터, size 기본 20·최대 100, 범위 밖 페이지는 200·빈 content, 첫 커서 생략, `nextCursor` null이면 마지막. FE 구현과 일치한다.
FE는 서버가 준 빈 문자열 `nextCursor`를 형식 오류로 처리한다. 명세는 요청 쪽 빈 커서를 첫 페이지로 본다고만 적어서 충돌하지 않는다.
`INVALID_CURSOR`(400)는 공통 `badRequest`로 표시된다. 커서 목록을 자동으로 다시 불러올지는 명세에 없어 바꾸지 않았다.

## SCRUM-59 코멘트(11/30 17:09) 후속

1. **503 `AUTH_STATE_UNAVAILABLE` = 회전 미시작 보장 여부**: FE(`src/auth/session.js` `REFRESH_SAFE_503_CODE`)는 서버가 직접 만든 이 응답을 재시도 가능으로 본다고 가정하고 주석에도 적어 두었다. 명세 v2 §1은 "회전을 시작하지 않았음을 보장하는 503만 재시도 가능"이라고만 하고 이 코드가 그 보장인지는 명시하지 않는다. **BE(A-5 구현, W07·W08)의 확인이 필요하다.** FE만으로는 닫을 수 없다.
2. **code 없는 401**: 이번 브랜치에 `tests/codelessUnauthorized.test.mjs`(5개)를 추가했다. `src`는 바꾸지 않았다.
   - 보호 요청이 code 없는 401을 받으면(problem+json에 code 없음, HTML, 빈 본문) 재발급·재전송 없이 401을 돌려주고 화면은 '로그인 필요'로 분류한다 (명세: 재발급은 `AUTH_TOKEN_EXPIRED`에서만).
   - A-5가 code 없는 401을 받으면 세션을 끝내고 재로그인을 안내한다. 회전 불명확 표식은 남기지 않는다.
   - **열린 정책**: 보호 요청이 code 없는 401을 받은 뒤에도 현재 FE 세션은 `authenticated`로 남는다(토큰 유지, notice 없음. 로컬에서 직접 확인). 명세에 규칙이 없어 테스트로 고정하지 않았다. W09(SCRUM-23) 통합 검증에서 유지와 종료 중 하나를 정해야 한다.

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
| `npm test` | 기준 dev `fca3f7f`: 203/203 통과 → 이 브랜치: 208/208 통과, 실패 0 |
| `npm run build` | 성공 |
| `npm run check:build` | PASS (12 files, API base "/api/v1", dev mock excluded) |

린트 스크립트는 저장소에 없다.

## 다음 행동 (담당·순서)

1. 고경민: SCRUM-58에 화면·FE 계약 정합성 근거(Figma 최신 프레임, ERD, D2·D32)를 등록 → 이영후와 SCRUM-15 통합 확인 후 W01 완료.
2. W01이 끝나면 SCRUM-19를 이 기록과 CI 링크로 완료 처리하고, 이어서 SCRUM-42도 완료 처리한다.
3. BE(W07·W08): A-5의 503 `AUTH_STATE_UNAVAILABLE`가 회전 시작 전에만 나가는지 확인해 명세 §1에 적는다. 확인 결과가 다르면 FE `REFRESH_SAFE_503_CODE` 처리를 고친다.
4. W09(SCRUM-23): 보호 요청이 code 없는 401을 받은 뒤 세션을 유지할지 종료할지 정하고 통합 테스트에 넣는다.
5. 이 브랜치의 테스트 추가는 Codex 리뷰 후 dev PR로 올릴지 정한다 (아직 push하지 않음).
