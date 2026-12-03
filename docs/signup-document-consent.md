# 가입 문서 동의 연결 (SCRUM-21, Notion D02)

**문서 v1(이용약관·개인정보 처리방침)은 2026-12-04(KST)에 승인됐다. 아직 배포하지 않았고, 시행일은 정해지지 않았으며, 가입 화면에 연결되어
있지 않다.** 원문은 `src/legal/`에 있다. 설정이 없으면(기본) 가입 화면은 문서 링크와 버전 없이 가입을 받고, BE에는 `document_version=NULL`로
남는다. 그 동의 체크는 어떤 문서 버전에 대한 동의도 아니다.

SCRUM-21 블로커의 완료 조건(승인 문서·적용일 연결, FE 표시와 BE 동의 저장 대조)은 아래 릴리스 2단계와 4단계를 **실제 환경**에서 마치기 전에는
충족되지 않는다. 이 문서의 격리 확인은 그 대체가 아니다.

결정 기준(Notion D02): 운영 주체·문의 담당·승인자 고경민, 공개 문의처는 D02의 이메일, 마케팅 미발송, 개인정보 처리 권장 방향(D25),
로그·백업 30일은 작업 기준. 방향 승인은 운영에서 이행했다는 뜻이 아니다.

BE 계약(`agrihungry-back-spring` dev `632a69d`): 선택 필드 `agreements.documentVersion`, 400 `TERMS_VERSION_MISMATCH`, 설정
`SIGNUP_DOCUMENT_VERSION`·`SIGNUP_DOCUMENT_VERSION_REQUIRED`(기본 꺼짐). 상세는 BE `docs/db/member-auth.md` "가입 문서 버전".
필드 이름·오류 코드는 BE 문서상 API v2 A-3에 반영 전인 잠정안이다.

## 저장소의 문서 v1

| 파일 | 내용 |
| --- | --- |
| `src/legal/signupDocumentBundle.js` | 버전 `v1`, 원문 승인일 `approvedOn: '2026-12-04'`, 경로, 시행일 설정 해석 |
| `src/legal/signupDocumentContent.js` | 두 문서 원문 |
| `src/views/legal/LegalDocumentView.vue` | 표시: 버전·승인일·시행일. 시행일이 없거나 오지 않았으면 제목·탭 제목에 "(시행 전)" |

- 시행일은 저장소에 적지 않는다. 문서를 공개 배포할 때 FE 빌드 설정 `VITE_SIGNUP_EFFECTIVE_DATE`에 **그날의 KST 날짜**를 넣는다.
- 실제 날짜(`YYYY-MM-DD`)가 아니거나 승인일보다 앞서면 빌드가 실패한다. **실제 공개일보다 앞선 날짜(승인일 이후의 소급)는 빌드가 알 수 없다.**
- 시행일이 없거나 빌드 날짜(KST)보다 뒤면 `v1`을 가입 동의 버전으로 켤 수 없다(빌드 실패). 미래 시행일로 만든 산출물은 그날이 지나도
  그대로이므로 다시 빌드한다.
- 공개한 뒤에는 `v1` 원문과 시행일 값을 바꾸지 않는다. 변경은 새 버전·새 경로로 만들고 `v1` 화면은 남긴다(현재 코드는 버전 하나만 담는다).
- 두 주소(`/legal/v1/terms`, `/legal/v1/privacy`)는 설정과 관계없이 라우터에 등록되어 로그인 없이 열리며 운영자 이름과 문의 이메일이 보인다.

## 문서의 사실 근거 (FE dev `bdbe91a`, BE dev `632a69d`)

`5207747`에서 `632a69d`까지 BE `src/main`·`deploy`의 변경은 가격 조회 API(기본 꺼짐, 운영 프로필에서 켤 수 없음)뿐이라 아래 근거는 그대로다.

| 문서 서술 | 확인한 근거 | 한계 |
| --- | --- | --- |
| 가입 항목, bcrypt 해시, 필수 동의·시각, 마케팅 false | BE `MemberService`·`MemberSignupConsent`, FE `signup.js`, 아래 격리 확인 | |
| 문서 버전 저장 | BE `V202612031000`, `SignupConsentProperties` | 기본 설정은 비어 있음 |
| 세션 14일, 요청 제한 1분~1시간, 해시 키 | BE `application.yml`, `AuthSessionStore`, `AuthRateLimiter` | |
| 쿠키 `refresh_token`·`guest_view_id`, localStorage | BE `application.yml`·`GuestViewCookie`, FE `session.js` | |
| 임시 이미지 24시간, 그 밖의 자동 파기 없음 | BE의 예약 작업은 `PostImageMaintenanceScheduler`뿐 | 호스트의 cron 등은 확인하지 않음 |
| 게시글·댓글 삭제 뒤 원문 잔존 | BE `V202612010910` soft delete | |
| 탈퇴·재설정 기능 없음 | BE에 M-6 매핑 없음, 재설정은 메일 어댑터가 없어 닫힘, FE 화면 없음 | |
| 사진 부가 정보 미삭제 | BE 소스에서 제거 코드를 찾지 못함 | |
| 접속 로그의 쿼리·헤더 가림, 크기 기준 회전(10MB×3), 자동 백업 없음 | BE `deploy/Caddyfile`·`compose*.yaml`·배포 문서 | **저장소 구성 기준.** 실제 서버 설정·로그·백업은 조회하지 않음 |
| Vercel·AWS EC2 사용, BE `632a69d` 배포 | Notion D26의 2026-12-03 배포 기록, SCRUM-21 블로커의 2026-12-04 기록 | 리전, 사업자별 보관 기간은 확인하지 않음. 지금 실행 중인 버전은 1단계에서 확인 |
| Cloudflare R2 | BE 설정, SCRUM-32 격리 확인 | 운영 서버에서 이미지 업로드가 켜졌는지는 확인하지 않음 |

## 남은 운영 작업: 문서의 방향과 실제 이행

아래 작업은 **하나도 실행·검증하지 않았다.** 이 문서의 이전 판은 이를 승인일 기록 전의 선행조건으로 두었다. 2026-12-04 사용자 지시(기존
권장안대로 v1 완성·배포)에 따라, 확인하지 못한 것은 원문에 "확인하지 못함"·"목표"로 밝히고 승인일을 기록했다. **작업이 끝났다는 뜻이 아니다.**
특히 처리 위탁·국외 이전에 해당한다면 법령상 필요한 고지(필요한 동의 포함)가 v1에는 없는 상태로 가입을 받게 된다.
공개 배포한 뒤에 작업 결과로 서술이 달라지면 v1을 고치지 않고 새 버전을 만든다.

| 항목 | 현재 확인된 사실 | 문서상 제안 (미이행) | 검증 작업과 완료 근거 |
| --- | --- | --- | --- |
| 처리 위탁(수탁) | 사용 서비스 목록만 앎. 수탁 해당 여부·수탁자·위탁 업무·재위탁 **미확인** | 해당 서비스의 수탁자와 업무를 고지 | Vercel·AWS·Cloudflare·Google의 적용 약관·처리 부속서를 확인해 서비스별 판단과 출처를 기록하고 원문에 반영 |
| 국외 이전 | 받는 자·국가·항목·시점·방법·목적·보유 기간·거부 방법 **미확인** | 이전에 해당하면 필요한 고지(필요한 동의 포함)를 갖춤 | 실제 리전·저장 위치 설정을 조회하고 법령상 고지·동의 요건을 대조해 원문·가입 화면에 반영 |
| 열람·정정·삭제 접수 | 접수 채널(이메일)과 담당(고경민)만 정해짐 | 가입 이메일에서 온 요청인지 확인, 접수·처리일 기록, 법령상 처리 기한 준수 | 합성 요청 1건을 접수부터 답변까지 수행하고 기록 양식·기한 근거를 남김 |
| 탈퇴·파기 | API·화면 없음. BE 읽기 경로는 `WITHDRAWN` 회원을 "탈퇴한 회원"으로 표시하고 로그인을 막음 | 백업 → 상태를 `WITHDRAWN`으로 변경 → 이메일·닉네임·비밀번호 해시·자기소개·프로필 이미지 제거 또는 대체, 좋아요·팔로우 삭제, 동의 기록의 보관 필요성 판단 | 스키마 제약에 맞는 SQL·저장소 객체 삭제 절차를 작성해 격리 DB에서 합성 계정으로 실행하고 전후를 대조 |
| 보유 기간 | 계정·게시물 등은 자동 파기 없음. 임시 이미지 24시간 정리는 코드 기준 | "삭제 요청 처리 또는 서비스 운영 종료까지" | 운영 환경에서 만료·정리 작업이 실제로 삭제하는지 확인. 종료 때의 DB·이미지·로그·백업·메일 삭제 목록 작성 |
| 로그·백업 30일 | 작업 기준일 뿐. 구성의 로그 회전은 크기 기준, Vercel·AWS·Gmail 보관 기간 미확인 | 시간 기준 로그 삭제, 백업은 30일 만료와 복원 후 재삭제 | 설정을 적용해 30일 지난 항목의 삭제와 복원 후 재삭제를 실행 확인. 그 뒤에만 "목표" 표현을 바꿈 |
| 문의 메일 | 보관 기간 정한 바 없음 | 처리 완료 후 필요 없는 메일을 주기적으로 삭제 | 주기를 원문·절차에 적고 첫 삭제를 실행해 기록 |
| 만 14세 이상, 이용 제한·이의 접수 | 원문의 규칙. 나이 확인·제한 관리 화면 없음 | 자기 선언 기준, 계정 상태 변경으로 수동 제한 | 격리 DB에서 제한·해제와 이의 답변 절차를 실행 확인 |

## FE 설정 (빌드 시점)

| 변수 | 값 |
| --- | --- |
| `VITE_SIGNUP_EFFECTIVE_DATE` | `v1`을 공개 배포한 KST 날짜. 한 번 공개하면 이후 모든 Production 빌드에 같은 값 유지 |
| `VITE_SIGNUP_DOCUMENT_VERSION` | `v1`. BE `SIGNUP_DOCUMENT_VERSION`과 대소문자까지 같음 (영문·숫자로 시작, 32자 이하의 `[A-Za-z0-9._-]`) |
| `VITE_SIGNUP_TERMS_URL` | `https://app.agrimate.site/legal/v1/terms` (D26의 FE 주소) |
| `VITE_SIGNUP_PRIVACY_URL` | `https://app.agrimate.site/legal/v1/privacy` |

URL은 공개 도메인의 절대 `https://`만 허용한다. `http`·`javascript:`·`data:`·상대/`//` 경로, 계정 정보(`user@`), 공백·제어 문자·백슬래시,
`localhost`·단일 라벨 호스트·IP 주소는 거부한다. 저장소 문서의 버전과 다른 경로, 뒤바뀐 두 링크도 거부한다.
런타임 설정 파일 대신 빌드 변수를 쓰므로 링크와 버전이 한 번들에 묶인다. 값을 바꾸면 **다시 빌드·배포**해야 한다.

| 설정 상태 | 빌드 | 가입 화면 | A-3 `agreements` |
| --- | --- | --- | --- |
| 버전·URL 셋 다 비어 있음 (기본, 시행일은 비어 있거나 올바른 값) | 성공 | 문서 링크 없음("가입 문서는 아직 이 화면에 연결되지 않았습니다."), 가입 가능 | `documentVersion` 없음 |
| 셋 다 유효 (+ 저장소 `v1`은 시행일 도래) | 성공 | 두 문서 링크(새 창)와 버전 표시 | 같은 빌드의 `documentVersion` |
| 일부만 있음·허용되지 않는 값·잘못된 시행일·시행일 없는 `v1` 활성 | **실패** (변수 이름·이유만 출력) | 개발 서버: 경고 후 시작, 화면은 오류 + 동의·제출 차단 | 보내지 않음 |

400 `TERMS_VERSION_MISMATCH`: 새로고침 안내를 보이고 필수 동의 체크를 해제하며 새로고침 전에는 제출을 막는다.
버전을 바꾸거나 빼서 자동 재전송하지 않는다. 새로고침하면 입력 내용은 지워진다.

> **구버전 BE 위험:** PR #36 이전 BE(예: `b03d965`)는 `documentVersion`을 오류 없이 버리고 **201로 가입시킨다.** 화면에는 버전이 보이지만
> 어디에도 저장되지 않는다(2026-12-04 격리 재확인). BE 확인 없이 FE를 켜지 않는다.

## 릴리스 순서 (이 변경에서는 실행하지 않음)

배포 전: 이 변경을 `dev`에 병합하고 배포할 커밋에서 `npm ci`, `npm test`, `npm run build`, `npm run check:build`. Production은 `main` 배포다.
Vercel Production에 `VITE_SIGNUP_DOCUMENT_VERSION`·`VITE_SIGNUP_TERMS_URL`·`VITE_SIGNUP_PRIVACY_URL`이 **없는지** 확인한다.

### 1. BE 버전 확인

운영 호스트에서 실행 중인 앱 이미지가 `632a69d`(최소 PR #36 `58e7d12` 포함)인지 배포 기록과 대조하고, 아래 요청으로 실행 중인 앱의 동작을 확인한다.
필수 동의가 `false`라 어느 버전에서도 회원을 만들지 않는다.

```bash
curl -sS -X POST https://api.agrimate.site/api/v1/members -H 'Content-Type: application/json' \
  -d '{"email":"probe@example.test","password":"synthetic-pass-1234","nickname":"probe","agreements":{"terms":false,"privacy":false,"documentVersion":1}}'
```

| 응답 `code` | 판단 |
| --- | --- |
| `INVALID_INPUT` | 문서 버전 필드를 아는 BE. 진행 |
| `TERMS_REQUIRED` | 필드를 무시하는 구버전 BE. **중단** |
| 그 밖 | 원인을 확인할 때까지 중단 |

운영 DB에 `member_signup_consent.document_version` 컬럼도 있어야 한다(`SHOW COLUMNS FROM member_signup_consent LIKE 'document_version';`).
컬럼만으로는 부족하다. BE를 이전 이미지로 되돌려도 컬럼은 남는다.

### 2. 문서 공개

1. Vercel Production에 `VITE_SIGNUP_EFFECTIVE_DATE=<배포하는 날의 KST 날짜>`를 넣는다. 버전·URL 세 변수는 넣지 않는다.
2. 이 변경이 담긴 `main`을 배포한다. 배포가 다음 날로 밀리면 값을 그날로 바꾼 뒤 배포한다(승인일 2026-12-04는 바꾸지 않는다).
3. 로그아웃 상태에서 두 URL을 새로고침해 "문서 버전 v1 · 승인일 2026-12-04 · 시행일 <그 날짜>"가 보이고 "(시행 전)"이 없는지, 가입 화면에는 아직
   문서 링크가 없는지 확인한다.
4. 배포 커밋 SHA, 버전 `v1`, 시행일, 확인 시각을 D02에 남긴다.

### 3. 설정 적용 (BE)

BE 호스트의 `prod.env`에 `SIGNUP_DOCUMENT_VERSION=v1`, `SIGNUP_DOCUMENT_VERSION_REQUIRED=false`를 넣고 `deploy/`에서
`bash dc.sh up -d --force-recreate app`, 헬스 확인 후 1단계 요청을 다시 보내 `INVALID_INPUT`인지 본다.
이 단계 전에 FE를 켜면 새 화면의 가입이 모두 400이 된다.

### 4. FE 표시와 합성 가입 기록 대조

1. Vercel Production에 `VITE_SIGNUP_EFFECTIVE_DATE`를 유지한 채 세 변수를 위 표의 값으로 넣고 다시 빌드·배포한다. Preview에는 같은 버전의 BE와 짝일 때만 넣는다.
2. 새로 연 가입 화면에서 "문서 버전: v1"과 두 링크, 각 새 창의 원문·승인일·시행일을 확인한다.
3. 새 합성 이메일로 가입하고, 요청 본문의 `agreements.documentVersion`이 `v1`인지 본 뒤 운영 DB에서 그 한 건을 대조한다.

   ```sql
   SELECT m.id, c.terms_accepted, c.privacy_accepted, c.marketing_accepted, c.document_version, c.accepted_at
     FROM member m JOIN member_signup_consent c ON c.member_id = m.id
    WHERE m.email = '<합성 이메일>';
   ```

   기대값: `1, 1, 0, 'v1'`, `accepted_at`은 4-1 배포 뒤의 KST 시각. 다르면 되돌리기를 따른다. 합성 계정은 탈퇴 기능이 없어 남는다.
4. 결과(시각, 커밋 SHA, 조회 결과)를 D02·SCRUM-21에 남긴다. 여기까지 마쳐야 블로커 완료 조건을 판정할 수 있다.

### 5. 필수화

BE `SIGNUP_DOCUMENT_VERSION_REQUIRED=true`로 바꾸고 app을 다시 만든다. `632a69d`의 `deploy/smoke.sh` 등 버전 없이 가입하는 점검은 400이 되므로
버전을 넣어야 한다(BE 문서 참고).

## 남은 확인·기록

- [ ] 릴리스 1~5단계 (실제 환경)
- [ ] 버전 → 원문·시행일 대응 보관(2단계의 커밋 SHA). 한 번 쓴 버전 문자열은 다른 원문에 다시 쓰지 않음
- [ ] 필드·오류 코드의 API v2 A-3 반영
- [ ] 위 "남은 운영 작업" 표

## 열린 탭·기존 사용자

- 열려 있던 탭은 새로고침 전까지 이전 번들을 쓴다. 3~5단계 사이에 이전 탭의 가입은 버전 `NULL`로 저장되며 나중에 채우지 않는다.
- 5단계 뒤 이전 탭의 가입은 400이다. SCRUM-21 FE PR #27 이후의 빌드는 새로고침 안내를, 그 이전 빌드는 일반 실패 문구("가입하지 못했습니다")만 보인다.
- 다음 버전으로 바꿀 때 BE는 한 버전만 받는다. BE와 FE를 잇달아 바꾸며, 그 사이의 가입과 이전 버전 탭의 가입은 400이다.
- 기존 사용자의 동의에는 버전을 소급하지 않는다(`NULL` = 확인 불가). 재동의 요청 화면은 없고 로그인에도 영향이 없다.
- 소셜 가입은 아직 없다. 연결할 때 같은 설정·검증을 적용해야 한다.

## 되돌리기

- FE를 버전 없는 상태로 되돌리려면 **먼저** BE `SIGNUP_DOCUMENT_VERSION_REQUIRED=false`로 바꾼 뒤, 세 변수를 비우고 다시 배포한다.
  `VITE_SIGNUP_EFFECTIVE_DATE`는 남긴다(지우면 공개한 문서가 "시행 전"으로 보인다).
- FE(열린 탭 포함)가 버전을 보내는 동안에는 BE `SIGNUP_DOCUMENT_VERSION`을 비우거나 PR #36 이전 이미지로 되돌리지 않는다.
- 배포 호스트에서 이전 배포로 즉시 되돌리면 그 빌드에 들어간 이전 설정값(과 이전 문서 화면)이 함께 돌아온다.

## 검증 범위

`tests/signupDocuments.test.mjs`: 설정 판정·URL 거부, 승인일·시행일·경로 검사, 요청 본문, 개발 mock의 `TERMS_VERSION_MISMATCH`,
가입·문서 화면의 SSR 초기 렌더링, 빌드 성공·실패.

2026-12-04 격리 확인: FE 전체 테스트 602건·`build`·`check:build` 통과, BE `632a69d`의 가입 버전 관련 테스트 53건 통과(Testcontainers 포함).
일회용 MySQL 8.4·Redis 7.4, loopback의 BE jar, FE 운영 빌드를 `https://app.example.test`(자체 서명 인증서, 브라우저에서만 loopback으로 해석, 그 밖의
이름은 해석 차단, `/api`는 BE로 전달)로 띄우고 새 프로필의 headless Chrome 360px, 합성 계정으로 확인했다. 시행일 `2026-12-04`는 이 확인용 설정이다.

| FE 빌드 | BE | 결과 |
| --- | --- | --- |
| 시행일만 (2단계) | `632a69d`, 버전 없음 | 두 문서의 원문 문자열 전부 표시, v1·승인일·시행일, 가로 넘침 없음. 가입 링크 없음, 저장 `NULL`·마케팅 0 |
| 시행일만 | `v1`, 필수 아님 | 저장 `NULL` |
| 활성 | `v1`, 필수 아님 | 두 링크 클릭 → 새 창의 원문·버전·시행일, 원래 탭 입력 유지. 전송 `v1`, 저장 `1,1,0,'v1'`·동의 시각 |
| 활성 | `v1`, 필수 | 저장 `'v1'` |
| 시행일만(이전 탭) | `v1`, 필수 | 새로고침 안내·동의 해제·제출 차단, 회원 미생성 |
| 활성 | 버전 없음 | 같음 |
| 1단계 확인 요청 | `632a69d`(세 설정) / `b03d965` | `INVALID_INPUT` / `TERMS_REQUIRED`, 둘 다 회원 미생성 |
| 활성 | `b03d965` | 201, 버전 컬럼 없음 |

Vercel 빌드·공개 URL·운영 서버·운영 DB는 접속하거나 확인하지 않았다. 교차 origin(운영의 FE·API 하위 도메인) 구성은 이 확인에 포함되지 않았다.
