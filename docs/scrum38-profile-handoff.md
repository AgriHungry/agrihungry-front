# SCRUM-38 프로필 화면 인계 근거 (2026-12-05)

FE `origin/dev` `9d8cf6f` 기준. SCRUM-55 팀 인계는 선행 SCRUM-23·36 인계가 끝난 뒤 진행한다. 이 문서는 인수 판정이 아니다.

- Notion tracker: [inbound](https://app.notion.com/p/SCRUM-38-428790e5641881898cb3e2e98777dfd7) · [outbound](https://app.notion.com/p/SCRUM-38-42a790e5641881b7901fee6aac7db236)
- BE 대조: `origin/dev` `7e650cc`의 `ProfileController`·`FollowController`·`ProfileRequestParser`(엔드포인트, 자기소개 코드포인트 검사). BE 테스트는 다시 돌리지 않았다.
- 결정: 15 D13(자기소개), 15 D14(작성글·좋아요한 글 페이지 번호, 팔로잉·팔로워 커서) 확정.

## 근거 등급

| 표기 | 범위 |
| --- | --- |
| [기존] | 이전 기록. 이번에 다시 실행하지 않음 |
| [자동] | 2026-12-05 `9d8cf6f`에서 `npm ci` 뒤 `npm test` |
| [브라우저] | 2026-12-05 로컬 Orca 브라우저 + 개발 mock |
| [운영] | 2026-12-05 운영 BE 익명 GET만. 로그인·쓰기 없음 |

## 기존 기록 [기존]

- FE PR #20 병합. 본인·공개 프로필과 수정·이미지·팔로우는 로컬 근거가 있다.
- 이전 운영 프로필 이미지 503은 해결됐고 운영 이미지 동작을 확인했다.

## 이번 근거

| 항목 | 결과 |
| --- | --- |
| [자동] `npm test` | 824/824 통과. 내부의 `NODE_ENV=development VITE_USE_MOCK=true` 빌드·검사도 통과 |
| [자동] `npm run build`, `npm run check:build` | 통과(운영 번들에 개발 mock 없음) |
| [자동] D13 | 비운 자기소개 → `bio: null`, 바뀌지 않은 필드는 생략, 256 코드포인트 거절 |
| [자동] 커서·팔로우 | 늦은 응답 무시, 팔로우 409 `ALREADY_FOLLOWING`·해제 404 `NOT_FOLLOWING`은 목표 상태로 맞춤 |
| [브라우저] 게스트 `/profile` | 로그인 안내 |
| [브라우저] `/profile?tab=liked&page=2` (mock 로그인) | 2페이지 글 5건, `다음` 비활성 |
| [브라우저] 자기소개 | 입력 후 저장, 지운 뒤 저장 |
| [브라우저] 본인 팔로워 탭 | 진입 |
| [브라우저] 공개 `/members/100` | 작성글·팔로워·팔로잉 탭만 표시(좋아요한 글 없음) |
| [운영] `GET /members/9` | 200, `email` 없음 |
| [운영] `GET /members/9/posts?page=1&size=1` / `page=2` | 200 1건 `totalPages=1` / 200 0건 |
| [운영] `GET /members/9/followings?size=1` / `followers?size=1` | 200 0건 / 200 1건, 둘 다 `nextCursor=null` |
| [운영] `GET /members/me/liked-posts` (익명) | 401 `AUTH_UNAUTHORIZED` |

## 계약 요약

| ID | 요청 | FE |
| --- | --- | --- |
| M-1 / M-2 | `GET` / `PATCH /members/me` | 비로그인은 호출 없음. PATCH는 바뀐 필드만, 409 `NICKNAME_DUPLICATED`는 닉네임 칸 |
| M-3 / M-4 | `PUT` / `DELETE /members/me/profile-image` | multipart `file`. 400·413·503은 고정 문구 |
| M-7 | `GET /members/{id}` | 게스트 허용, 로그인 상태가 바뀌면 다시 조회 |
| M-8 / M-9 | `GET /members/{id}/posts`, `GET /members/me/liked-posts` | 페이지 번호. 좋아요한 글은 `/profile`에만 |
| M-10 / M-11 | `GET /members/{id}/followings` / `followers` | 커서, `nextCursor=null`이면 끝 |
| M-12 / M-13 | `POST` / `DELETE /members/{id}/followers` | 201 / 204, 성공 뒤 프로필 다시 조회 |

## 게이트

| 항목 | 상태 |
| --- | --- |
| Jira SCRUM-23 | 진행 중 |
| Jira SCRUM-36 | 진행 중 |
| Jira SCRUM-37 | 완료 |
| SCRUM-55 팀 인계 | 선행 인계 대기 |

## 다음 검증

- [ ] 브라우저: 게스트 `/profile`의 네트워크 호출 수(0)
- [ ] 브라우저: 팔로워·팔로잉 `더 보기`로 다음 커서 페이지와 끝 표시
- [ ] 브라우저: 팔로우·해제 변경(격리 BE 또는 mock)
- [ ] 브라우저: 프로필 이미지 M-3·M-4(격리 BE)
- [ ] 운영: 다음 커서 페이지(익명 GET, 2건 이상인 목록)
- [ ] 운영 로그인·쓰기 확인은 별도 승인 뒤에만
- [ ] SCRUM-23·36 완료 확인 뒤 SCRUM-55 인계
