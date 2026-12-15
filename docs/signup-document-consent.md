# 가입 문서 동의 연결 (SCRUM-21·141·144, Notion D02)

**지금 저장소에는 문서 세 버전(v1, v2, v3)이 있다.** 운영에서는 v2가 2026-12-15부터 시행 중이다(마스터가 확인한 사실: FE `VITE_SIGNUP_DOCUMENT_VERSION=v2`,
BE `SIGNUP_DOCUMENT_VERSION=v2`; 이 문서를 고친 작업에서 직접 다시 조회하지는 않았다). v1은 이전 버전으로 화면이 남아 있다(시행일 2026-12-04).
**v3(2026-12-15 작성, SCRUM-144)는 아직 시행·전환하지 않았다.** 원문은 `src/legal/`에 있다. 아래 "v1 ..." 절들은 v1을 준비하던 때의 기록이다.
(v1 시행 때 2026-12-15 읽기 전용 확인 결과: BE `SIGNUP_DOCUMENT_VERSION=v1`, `SIGNUP_DOCUMENT_VERSION_REQUIRED=true`, 동의 기록 v1 9건·버전 없음 7건.)

SCRUM-21 블로커의 완료 조건(승인 문서·적용일 연결, FE 표시와 BE 동의 저장 대조)은 아래 릴리스 2단계와 4단계를 **실제 환경**에서 마치기 전에는
충족되지 않는다. 이 문서의 격리 확인은 그 대체가 아니다. 완료 조건의 "승인 문서"를 판정할 때는 아래 구분을 그대로 적는다.

결정 기준(Notion D02): 운영 주체·문의 담당 고경민, 공개 문의처는 D02의 이메일, 마케팅 미발송, 개인정보 처리 권장 방향(D25),
로그·백업 30일은 작업 기준. 방향 승인은 운영에서 이행했다는 뜻이 아니다.

## 방향 승인, 원문 작성, 원문 확정의 구분

| 구분 | 상태 |
| --- | --- |
| 방향과 진행 | 사용자가 권장안을 채택하고 그에 따른 작업·배포를 승인했다 |
| 원문 작성·적용 준비 | 그 방향에 따라 Codex가 조율한 작업(구현 Claude)에서 2026-12-04에 작성했다 |
| 구체 원문의 직접 검토·승인 | **기록 없음.** D02의 승인 담당 지정과 위 방향 승인은 v1 문구를 직접 승인했다는 증거가 아니다 |
| 원문 확정·시행 | 공개 배포한 커밋의 문구로 고정한다. 게시·시행일은 실제 배포 때 설정한다(아직 없음) |

앞선 커밋 `b85c1ca`와 그 커밋 메시지의 "2026-12-04 원문 승인" 기록은 사실보다 넓은 단정이라 이 구분으로 바꿨다. 코드의 `approvedOn`은
`preparedOn`(원문 작성일, 시행일의 하한)이 되었고 문서 화면은 승인일을 표시하지 않는다.

BE 계약(`agrihungry-back-spring` dev `632a69d`): 선택 필드 `agreements.documentVersion`, 400 `TERMS_VERSION_MISMATCH`, 설정
`SIGNUP_DOCUMENT_VERSION`·`SIGNUP_DOCUMENT_VERSION_REQUIRED`(기본 꺼짐). 상세는 BE `docs/db/member-auth.md` "가입 문서 버전".
필드 이름·오류 코드는 BE 문서상 API v2 A-3에 반영 전인 잠정안이다.

## 저장소의 문서 v1

| 파일 | 내용 |
| --- | --- |
| `src/legal/signupDocumentBundle.js` | 버전 `v1`, 원문 작성일 `preparedOn: '2026-12-04'`, 경로, 시행일 설정 해석 |
| `src/legal/signupDocumentContent.js` | 두 문서 원문 |
| `src/views/legal/LegalDocumentView.vue` | 표시: 버전·시행일. 시행일이 없거나 오지 않았으면 제목·탭 제목에 "(시행 전)" |

- 시행일은 저장소에 적지 않는다. 문서를 공개 배포할 때 FE 빌드 설정 `VITE_SIGNUP_EFFECTIVE_DATE`에 **그날의 KST 날짜**를 넣는다.
- 실제 날짜(`YYYY-MM-DD`)가 아니거나 원문 작성일보다 앞서면 빌드가 실패한다. **실제 공개일보다 앞선 날짜(작성일 이후의 소급)는 빌드가 알 수 없다.**
- 시행일이 없거나 빌드 날짜(KST)보다 뒤면 `v1`을 가입 동의 버전으로 켤 수 없다(빌드 실패). 미래 시행일로 만든 산출물은 그날이 지나도
  그대로이므로 다시 빌드한다.
- 공개한 뒤에는 `v1` 원문과 시행일 값을 바꾸지 않는다. 변경은 새 버전·새 경로로 만들고 `v1` 화면은 남긴다(v2는 아래 "문서 v2").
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
| 사진 부가 정보 미삭제 | BE·FE 소스에서 제거 코드를 찾지 못함 | |
| 접속·오류 기록의 크기 기준 회전(10MB×3), 30일 기준 자동 삭제 없음 | BE `deploy/compose.prod.yaml`·`compose.https.yaml`, SCRUM-52 가이드(백업은 수동 예시만, 주기·보존 기간 미결정) | **저장소 구성 기준.** 실제 서버 설정·로그·백업은 조회하지 않음 |
| Vercel·AWS EC2 사용, BE `632a69d` 배포 | Notion D26의 2026-12-03 배포 기록, SCRUM-21 블로커의 2026-12-04 기록 | 리전, 사업자별 보관 기간은 확인하지 않음. 지금 실행 중인 버전은 1단계에서 확인 |
| Cloudflare R2 | BE 설정, SCRUM-32 격리 확인 | 운영 서버에서 이미지 업로드가 켜졌는지는 확인하지 않음 |

## 남은 운영 작업: 문서의 방향과 실제 이행

아래 작업은 **하나도 실행·검증하지 않았다.** 이 문서의 이전 판은 이를 원문 확정 전의 선행조건으로 두었다. 사용자의 권장안 채택에 따라,
확인하지 못한 것은 원문에 "확인하지 못함"·"목표"로 밝히고 배포 준비를 진행한다. **작업이 끝났다는 뜻이 아니다.**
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

## 문서 v2 (SCRUM-141)

| 파일 | 내용 |
| --- | --- |
| `src/legal/signupDocumentBundle.js` | `v1`·`v2`의 버전, 작성일, 경로, 시행일 변수 이름. `currentBundle`: 시행 중인 가장 새 버전(없으면 v1) |
| `src/legal/signupDocumentContentV2.js` | v2 두 문서 원문. `signupDocumentContent.js`(v1)는 바꾸지 않았다(테스트가 해시로 고정) |
| `src/views/legal/LegalDocumentView.vue` | 라우트의 `version`으로 원문을 고른다. v2가 시행 중이면 v1 화면의 본문 밖에 새 버전 안내와 링크 |

- 경로는 `/legal/v2/terms`, `/legal/v2/privacy`. 작성일 `preparedOn: '2026-12-15'`.
- 시행일 변수는 `VITE_SIGNUP_EFFECTIVE_DATE_V2`. v1은 `VITE_SIGNUP_EFFECTIVE_DATE`를 그대로 쓴다. 검사 규칙(실제 날짜, 작성일 이후, 시행일 없는·시행 전 버전은
  가입 동의 버전으로 켤 수 없음, 버전과 다른 경로 거부)은 버전마다 같다. 어느 한 버전의 시행일 값이 틀려도 빌드가 실패한다.
- 운영 설정을 바꾸지 않고 이 코드를 배포하면 가입 화면·푸터는 v1에 연결된 그대로이고, v2 두 주소는 "(시행 전)"으로 열린다.
- 푸터(넓은 화면)의 문서 링크는 시행 중인 가장 새 버전을 가리킨다. v2 시행일을 설정하면 가입 설정이 v1이어도 푸터는 v2를 가리킨다.
- 기존 회원에게 다시 동의를 받는 기능은 만들지 않았다. 원문에 그렇게 적었다.
- v2도 법률 자문을 받은 문서가 아니며, 문구를 직접 검토·승인한 기록이 없다. 방향은 2026-12-15 사용자 결정(지금 기능에 맞게 정정)이다.

### v1 대비 바뀐 문장

v1 문장이 v2에서 달라진 것만 적는다. 표의 한 행이 v1의 한 곳(문장 또는 표의 한 칸)이다. 새로 더한 절·행·문장은 표 아래에 따로 적는다.

| # | 위치 | v1 문장 | v2 문장 | 이유 |
| --- | --- | --- | --- | --- |
| 1 | 약관·방침 요약 | agrimate(화면 표시명 AgriHungry) … 고경민 | agrimate … 이영후, 고경민 | 사용자 지시(2026-12-15): 옛 이름 표기를 빼고 운영 주체를 고침 |
| 2 | 약관 1 | 서비스는 무료로 제공합니다. | 유료 구독(agrimate 플러스)을 뺀 기능은 요금 없이 제공합니다. 유료 구독은 6절을 따릅니다. | 유료 구독(테스트 결제)이 켜져 있다 |
| 3 | 약관 2 | 이메일 가입과 로그인, 프로필, 게시글·댓글·좋아요·팔로우·알림, 농산물 가격 정보 화면을 다룹니다. | 이메일 또는 Google·네이버 계정 가입·로그인, 검색까지. 가격·예측·출하 지켜보기, 챌린지, AI 도우미를 항목으로 나눠 적음 | 소셜 로그인과 새 기능 |
| 4 | 약관 2 | 일부 화면과 기능(가격 정보, 이미지 업로드 등)은 준비 중이며 사용할 수 없을 수 있습니다. | 일부 기능은 운영 설정에 따라 꺼져 있거나 일시적으로 사용할 수 없을 수 있습니다. | 예로 든 기능이 더는 "준비 중"이 아니다 |
| 5 | 약관 3 | 본인이 사용하는 이메일로 가입합니다. 서비스에는 나이나 이메일 소유를 확인하는 절차가 없습니다. | 이메일이나 소셜 계정으로 가입. 나이 확인 절차는 없고, 이메일 가입은 이메일 소유를 확인하지 않음 | 소셜 가입은 이메일을 확인한다 |
| 6 | 약관 3 | 비밀번호는 이용자가 관리하며 … | 비밀번호와 소셜 계정은 이용자가 관리하며 … | 소셜 계정 |
| 7 | 약관 3 | 비밀번호를 잊었을 때 쓰는 재설정(이메일 발송) 기능은 현재 제공하지 않습니다. | 로그인 화면에서 이메일 인증 코드를 받아 새 비밀번호를 정할 수 있습니다. … | 재설정 기능이 있다 |
| 8 | 약관 4 | (금지 행위 문장) | 같은 문장 + 챌린지 인증과 AI에 보내는 글·사진에도 적용 | 새 입력 경로 |
| 9 | 약관 5 | 서비스 화면에는 아직 회원 탈퇴 기능이 없습니다. 탈퇴나 삭제를 원하면 (이메일)로 요청해 주세요. 처리 방식은 개인정보 처리방침을 따릅니다. | 프로필에서 탈퇴할 수 있고 본인 확인 방법, 화면에서 못 하면 이메일 요청, 탈퇴 결과 4항목 | 탈퇴 기능이 있다 |
| 10 | 약관 7(v2 8) | 기존 회원에게 다시 동의를 받는 기능은 아직 없습니다. | 기존 회원에게 다시 동의를 받는 기능은 없고, 변경을 따로 알리는 기능도 없습니다. + v2·v1 주소 | 사실과 볼 수 있는 곳을 적음 |
| 11 | 약관 7(v2 8) | 운영 주체·문의 담당: 고경민 · (이메일) | 두 줄: ‘운영 주체: 이영후, 고경민’ / ‘문의 담당: 고경민 · (이메일)’ | 사용자 지시(2026-12-15) |
| 12 | 방침 1 표 | 항목 ‘이메일, 닉네임, 비밀번호’ | ‘이메일 가입: …’ 행과 ‘소셜 가입: 이메일, 닉네임, 제공자 이름, 제공자의 계정 식별값’ 행 | 소셜 가입 |
| 13 | 방침 1 표 | … (자동 삭제 기능 없음) | … (자동 삭제 기능 없음, 탈퇴해도 남음) | 탈퇴가 이메일·닉네임·해시를 지우지 않는다 |
| 14 | 방침 1 | 이 경우 이메일 가입은 할 수 없습니다. | 이 경우 가입할 수 없습니다. | 소셜 가입도 같은 동의를 받는다 |
| 15 | 방침 2 표 ‘계정’ | 비밀번호 해시, … 가입·수정 시각 | 비밀번호 해시(비밀번호 계정), … 가입·수정·탈퇴 시각 | 소셜 전용 계정, `withdrawn_at` |
| 16 | 방침 3 | 이 절과 다음 절의 보유·삭제·파기 내용은 … 검증하지 않았습니다. | 이 절과 다음 두 절의 … | 절이 하나 늘었다 |
| 17 | 방침 3 | 정해진 시간이 지나면 만료되는 정보는 다음과 같습니다. | 정해진 시간이 지나면 만료되거나 지워지도록 되어 있는 정보는 다음과 같습니다. | AI 원문 삭제 같은 정리 작업을 함께 적는다. 운영 실행은 확인하지 않았다 |
| 18 | 방침 3 | 회원 정보, 동의 기록, 프로필, 게시글·댓글, 좋아요·팔로우, 알림, 조회 기록, 문의 메일은 … 자동 삭제되지 않습니다. | 회원 정보, 동의 기록, 게시글·댓글과 그 첨부 이미지, 알림, 조회 기록, AI 이용 기록(원문 제외), 출하 지켜보기, 구독·결제 기록, 문의 메일은 … | 새 기록. 프로필 이미지·좋아요·팔로우는 탈퇴·변경 때 지워져 목록에서 뺐다 |
| 19 | 방침 4(v2 5) | (이메일)로 요청해 주세요. … 자동 처리 기능은 없습니다. | 닉네임·자기소개·프로필 이미지·게시글·댓글은 화면에서 고치거나 지울 수 있고 그 밖은 이메일. … 이메일 요청을 자동으로 처리하는 기능은 없습니다. | 탈퇴·편집 화면이 있다 |
| 20 | 방침 4(v2 5) | 위 처리 원칙은 목표이며, 탈퇴·삭제·파기 절차는 아직 만들거나 실행해 확인하지 않았습니다. | 위 처리 원칙은 목표입니다. 탈퇴는 화면에서 할 수 있지만, 탈퇴 뒤에 남는 정보의 삭제·파기 절차는 아직 만들거나 실행해 확인하지 않았습니다. | 탈퇴 절차는 만들어졌다 |
| 21 | 방침 4(v2 5) | 탈퇴 요청은 계정의 서비스 접근을 차단하고, 남기는 공개 게시글·댓글은 작성자를 알 수 없게 표시하며, 그 밖의 개인정보는 삭제하는 것을 원칙으로 합니다. | 탈퇴 뒤에 남는 개인정보의 삭제를 요청하면, 남기는 공개 게시글·댓글은 작성자를 알 수 없게 하고 그 밖의 개인정보는 삭제하는 것을 원칙으로 합니다. | 화면 탈퇴는 남기는 항목이 있다. 삭제 원칙은 요청 처리에 적용 |
| 22 | 방침 5(v2 6) 표 | ‘서비스, 용도’ 2열 | ‘보내거나 받는 정보’ 열 추가(기존 4개 서비스 포함) | 무엇이 나가는지 보이게 |
| 23 | 방침 6(v2 7) | 이 경우 로그인 유지가 되지 않을 수 있습니다. | 이 경우 로그인 유지와 일부 기능이 되지 않을 수 있습니다. | 저장소를 쓰는 기능이 늘었다 |
| 24 | 방침 7(v2 8) | 닉네임, 자기소개, 프로필 이미지, 게시글, 댓글은 … 보일 수 있습니다. | … 게시글과 첨부 이미지, 댓글, 팔로잉·팔로워 목록은 … | 팔로우 목록이 공개다 |
| 25 | 방침 7(v2 8) | 서비스는 업로드한 사진의 촬영 위치 같은 부가 정보를 지우지 않습니다. 올리기 전에 확인해 주세요. | 게시글 첨부·프로필·챌린지 대표 이미지는 지우지 않고 저장. 챌린지 인증 사진과 AI 사진은 새 사본 | 사진 종류별로 다르다 |
| 26 | 방침 7(v2 8) | 비밀번호는 bcrypt 해시로, 로그인 갱신 토큰은 해시로 저장합니다. | 같은 문장 + 자동 결제 키는 암호화해 저장합니다. | 구독 |
| 27 | 방침 8(v2 9) | 내용을 바꾸면 새 버전의 문서를 가입 화면에 연결합니다. | 같은 문장 + 재동의·변경 알림 기능 없음, v2·v1 주소 | 사실과 볼 수 있는 곳을 적음 |

바뀐 v1 문장·칸: **27곳**.

새로 더한 것
- 약관: 2절 AI 주의 문장, 3절 같은 이메일 자동 연결 없음, 6절 ‘유료 구독(agrimate 플러스)’ 전체(이후 절 번호 7·8).
- 방침: 1절 소셜 가입에서 읽는 정보 설명, 2절 표의 행(소셜 로그인, 이메일 인증 코드, 검색, AI 2행, 챌린지, 출하 지켜보기, 유료 구독)과 표 아래 2문장, 3절 만료 항목 4개와 이미지·기록 삭제 문단, 4절 ‘회원 탈퇴 때 지우는 정보와 남는 정보’ 전체(이후 절 번호 5~9), 6절 외부 서비스 4행(소셜 로그인, AI, 토스페이먼츠, SMTP)과 AI 전달 주의, 7절 쿠키·저장소 4행과 토스 스크립트 문장, 8절 비공개 정보 문장, 9절 ‘운영 주체: 이영후, 고경민’ 줄.

## v2의 사실 근거 (FE `b00dd89`, BE `464c67e`)

줄 번호는 위 두 커밋 기준이다(FE의 `env.js`·`SiteFooter.vue`처럼 SCRUM-141이 고친 파일은 이 변경을 적용한 상태). 코드와 저장소의 배포 구성을 읽어 확인한 것이며,
**운영 서버·DB·로그·환경 값은 조회하지 않았다.** "부재의 근거"는 해당 기능·코드를 찾지 못했다는 뜻이다.

### 근거: 공통

| 서술 | 확인한 근거 | 한계 |
| --- | --- | --- |
| 표시 이름 agrimate (메일 제목의 AgriHungry는 원문에 적지 않음) | BE `auth/mail/SmtpPasswordResetMailer.java:45`, BE `subscription/service/SubscriptionNotices.java:35` | 메일 제목은 아직 AgriHungry다. 원문에서 뺀 것은 사용자 지시(2026-12-15) |
| 운영 주체 이영후, 고경민 | 사용자 지시(2026-12-15) | 코드로 확인하는 사실이 아님 |
| 문의 담당·이메일 | FE `src/legal/signupDocumentContent.js:9` | v1 값 그대로(Notion D02) |
| 기존 회원 재동의·변경 알림 기능 없음 | BE `notification/domain/NotificationType.java:10`, BE `member/mapper/MemberSignupConsentMapper.java:17` | 재동의 API·화면을 FE·BE에서 찾지 못함(부재의 근거) |
| 푸터 문서 링크는 넓은 화면에서만 | FE `src/components/common/SiteFooter.vue:6`, FE `src/components/common/SiteFooter.vue:5` |  |

### 근거: 이용약관

| 서술 | 확인한 근거 | 한계 |
| --- | --- | --- |
| 유료 구독 외 기능은 무료 | BE `src/main/resources/application.yml:225`, BE `subscription/service/SubscriptionBenefits.java:27` | 다른 결제 경로를 코드에서 찾지 못함 |
| 이메일·Google·네이버 가입·로그인 | BE `auth/oauth/GoogleProviderClient.java:24`, BE `auth/oauth/NaverProviderClient.java:52`, BE `member/service/SocialSignupService.java:48` | 운영에서 제공자별 로그인 성공은 확인하지 않음 |
| 가격(KAMIS 일별 소매가격)·예측 | FE `src/components/home/HomeHead.vue:17`, BE `price/controller/PricePredictionController.java:26` | 운영 데이터의 최신성은 확인하지 않음 |
| 출하 지켜보기: 품목·지역·예정일 저장, 알림 없음 | BE `docs/watch/shipment-watch-contract.md:16`, BE `notification/domain/NotificationType.java:10` | 알림 종류에 가격 알림이 없음 |
| 챌린지 참여·날짜별 인증, 보상 없음 | BE `challenge/service/ChallengeCheckinService.java:56`, BE `src/main/resources/db/migration/V202612091000__create_challenge.sql:13` | 스키마에 보상 항목이 없음(부재의 근거) |
| AI 시세 질문·사진 점검, 하루 횟수 제한 | BE `src/main/resources/application.yml:191`, BE `src/main/resources/application.yml:199` |  |
| 일부 기능은 설정에 따라 꺼짐 | FE `src/config/env.js:64`, BE `subscription/controller/SubscriptionDisabledController.java:26` |  |
| 만 14세 이상, 나이·이메일 확인 없음 | FE `src/legal/signupDocumentContent.js:30`, BE `member/dto/SignupRequest.java:14`, BE `member/service/MemberService.java:44` | 절차가 없다는 것은 부재의 근거 |
| 같은 이메일 자동 연결 없음 | BE `auth/service/SocialLoginService.java:21` |  |
| 비밀번호 재설정(메일 인증 코드), 메일 불가 시 사용 불가, 소셜 전용 계정은 비밀번호 없음 | BE `auth/controller/PasswordResetController.java:28`, BE `auth/mail/UnconfiguredPasswordResetMailer.java:7`, BE `member/MemberPasswordMapper.xml:67` | 운영 메일 발송 성공은 이번에 확인하지 않음 |
| 운영자의 게시물 삭제 | BE `member/config/AdminProperties.java:17` | 계정 이용 제한 화면은 없어 수동 처리 |
| 탈퇴 위치·본인 확인 방법 | FE `src/components/profile/MyProfilePanel.vue:137`, FE `src/features/profile/withdrawal.js:17`, BE `auth/service/WithdrawalReauthService.java:72` | 소셜 탈퇴는 운영 스위치가 켜져 있다는 전달 사실 기준 |
| 탈퇴 뒤 로그아웃·복구 불가·글 잔존·재가입 | FE `src/features/profile/withdrawal.js:19`, FE `src/features/profile/withdrawal.js:22`, BE `member/service/MemberWithdrawalService.java:187` |  |
| 토스 테스트 결제, 실제 청구 없음 | FE `src/features/subscription/subscriptionContract.js:13`, BE `deploy/prod.env.example:118` | 운영 키가 테스트 키라는 것은 전달 사실이며 비밀값은 읽지 않음 |
| 월 단위 자동 결제, 별도 동의 | FE `src/features/subscription/subscriptionContract.js:154`, BE `subscription/SubscriptionMapper.xml:436` |  |
| 해지 후 기간 끝까지, 결제 실패 상태의 해지는 즉시 | FE `src/features/subscription/subscriptionContract.js:155`, BE `subscription/service/SubscriptionService.java:248` |  |
| 환불 조건(기간 안·플러스 횟수 미사용), 환불 시 종료 | FE `src/features/subscription/subscriptionContract.js:156`, BE `subscription/domain/RefundPolicy.java:7` | 실제 환불 처리는 테스트 결제만 |
| 자동 결제 재시도 후 종료 | BE `src/main/resources/application.yml:259`, BE `src/main/resources/application.yml:260` |  |
| 탈퇴 시 구독 즉시 종료·자동 환불 없음 | BE `subscription/service/SubscriptionWithdrawal.java:15`, BE `docs/subscription/subscription-contract.md:199` |  |

### 근거: 개인정보: 가입·처리 항목

| 서술 | 확인한 근거 | 한계 |
| --- | --- | --- |
| 이메일 가입 항목, 필수 동의, 마케팅 false | FE `src/auth/signup.js:11`, BE `member/domain/MemberSignupConsent.java:16` |  |
| 소셜 가입 항목: Google 확인 이메일, 네이버는 코드 확인, 이름·사진 미저장 | BE `auth/oauth/GoogleProviderClient.java:49`, BE `auth/oauth/NaverProviderClient.java:52`, BE `auth/service/SocialLoginService.java:73`, BE `member/SocialAccountMapper.xml:6` |  |
| 계정·탈퇴 시각, 동의 기록 | BE `member/ProfileMapper.xml:97`, BE `src/main/resources/db/migration/V202612031000__add_signup_consent_document_version.sql:7` |  |
| 로그인 유지(세션·갱신 토큰 해시) | BE `auth/session/AuthSessionStore.java:34`, BE `auth/token/RefreshTokenCodec.java:19` |  |
| 이메일 인증 코드는 확인용 값만 | BE `auth/session/PasswordResetStore.java:22`, BE `auth/session/SocialSignupProofStore.java:29` |  |
| 요청 제한(해시·횟수) | BE `auth/ratelimit/AuthRateLimiter.java:40` |  |
| 검색어는 DB에 저장하지 않음, 접속 로그의 쿼리는 가림 | BE `member/mapper/MemberSearchMapper.java:14`, BE `deploy/Caddyfile:18` | 검색 기록 테이블이 없음(부재의 근거). 프런트 서버(Vercel)의 로그는 확인하지 않음 |
| 조회 기록(회원 번호·비회원 해시) | BE `post/PostViewMapper.xml:5` |  |
| AI에 보내는 것: 질문·이전 대화·사진·작물·지역 | BE `ai/openai/OpenAiCompatibleAiClient.java:54`, FE `src/features/ai/aiContract.js:8` | 요청 본문의 회원 식별 필드는 클라이언트 코드에 없음 |
| AI 이용 기록 항목, 하루 횟수 | BE `ai/AiUsageLogMapper.xml:5`, BE `ai/quota/AiQuota.java:49` |  |
| 챌린지 참여 시각·인증 날짜·메모·사진 | BE `challenge/ChallengeParticipationMapper.xml:12`, BE `challenge/ChallengeCheckinMapper.xml:41` |  |
| 출하 지켜보기 저장 항목 | BE `docs/watch/shipment-watch-contract.md:194` |  |
| 구독 저장 항목 | BE `docs/subscription/subscription-contract.md:29`, BE `subscription/crypto/BillingKeyCipher.java:19`, BE `src/main/resources/db/migration/V202612111500__create_subscription.sql:4`, BE `src/main/resources/db/migration/V202612141000__create_subscription_notice.sql:4` |  |
| 접속·오류 기록 | BE `deploy/Caddyfile:13`, BE `deploy/compose.prod.yaml:22` | 저장소 구성 기준. 운영 서버의 로그는 조회하지 않음 |
| AI 사진 미저장, 대화는 브라우저 메모리 | BE `docs/ai/crop-coaching-api.md:35`, FE `src/features/ai/aiChatController.js:16` |  |
| 카드 번호 전체 미저장 | FE `src/features/subscription/subscriptionContract.js:157` |  |

### 근거: 개인정보: 보유·삭제·탈퇴

| 서술 | 확인한 근거 | 한계 |
| --- | --- | --- |
| 세션 14일, 로그아웃 시 삭제 | BE `src/main/resources/application.yml:326`, BE `auth/service/AuthService.java:172` |  |
| 요청 제한 1분~1시간 | BE `auth/ratelimit/AuthRateLimiter.java:44` |  |
| 코드·진행 상태·AI 확인 값 5~10분 | BE `auth/session/PasswordResetStore.java:32`, BE `auth/session/OAuthStateStore.java:39`, BE `src/main/resources/application.yml:212` |  |
| AI 횟수 48시간 | BE `ai/quota/AiQuota.java:49` |  |
| 비회원 쿠키 24시간 | BE `post/view/GuestViewCookie.java:31`, BE `post/view/GuestViewCookie.java:33` |  |
| 임시 이미지 24시간 | BE `src/main/resources/application.yml:123` | 정리 작업의 운영 실행은 확인하지 않음 |
| AI 질문·답 30일 뒤 원문 삭제, 행은 남음 | BE `src/main/resources/application.yml:181`, BE `ai/usage/AiUsageContentCleanup.java:26` | 운영 실행 여부는 확인하지 않음 |
| 연결 해제용 토큰 50분 | BE `auth/oauth/ProviderRevocationWorker.java:45`, BE `auth/oauth/ProviderRevocationWorker.java:43` | 작업자의 운영 실행은 확인하지 않음 |
| 이미지 교체·제거 시 파일 삭제와 재시도 | BE `member/service/ProfileImageCleanup.java:34`, BE `challenge/service/ChallengeImageCleanup.java:42`, BE `post/PostImageMapper.xml:46` | 객체 저장소에서 실제 삭제는 확인하지 않음 |
| 인증 기록·출하 지켜보기 삭제는 실제 삭제 | BE `challenge/ChallengeCheckinMapper.xml:95`, BE `watch/WatchGroupMapper.xml:129` |  |
| 게시글·댓글 삭제 뒤 원문 잔존 | BE `post/PostMapper.xml:101`, BE `comment/CommentMapper.xml:47` |  |
| 30일은 목표, 10MB×3 회전 | BE `deploy/compose.prod.yaml:26`, BE `deploy/compose.prod.yaml:27` | 실제 서버·백업은 조회하지 않음 |
| 탈퇴: 상태 변경·로그아웃·공개 프로필 비공개 | BE `member/ProfileMapper.xml:96`, BE `auth/session/WithdrawnSessionCleanup.java:33`, BE `member/service/ProfileService.java:138` |  |
| 탈퇴: 프로필 이미지·좋아요·팔로우·챌린지 삭제 | BE `member/service/MemberWithdrawalService.java:150`, BE `member/service/MemberWithdrawalService.java:190`, BE `member/service/MemberWithdrawalService.java:191`, BE `member/service/MemberWithdrawalService.java:196` |  |
| 탈퇴: 소셜 연결 해제 기록 잔존, 제공자 해제는 보장 없음 | BE `member/ProfileMapper.xml:101`, BE `docs/deployment/SCRUM-27-revocation-withdrawal.md:3` |  |
| 탈퇴: 결제 키 삭제 대상, 결제·동의 기록 잔존 | BE `subscription/service/SubscriptionWithdrawal.java:22`, BE `docs/db/subscription.md:25` | 결제사 삭제는 구독 기능이 켜진 동안만, 일시적이 아닌 실패는 5회까지 |
| 탈퇴: 글·댓글·이메일·닉네임·해시·소개·동의 잔존 | BE `member/ProfileMapper.xml:97`, BE `notification/service/NotificationService.java:52` | UPDATE가 상태·시각만 바꿈 |
| 탈퇴: 알림·조회·AI 기록·출하 지켜보기 잔존 | BE `member/service/MemberWithdrawalService.java:197` | 탈퇴 트랜잭션에 해당 삭제 호출이 없음(부재의 근거) |
| 화면에서 고치거나 지울 수 있는 항목 | BE `member/controller/ProfileController.java:48`, BE `comment/CommentMapper.xml:81` |  |

### 근거: 개인정보: 외부 서비스·쿠키·공개 범위

| 서술 | 확인한 근거 | 한계 |
| --- | --- | --- |
| Vercel·AWS 사용 | FE `vercel.json:2`, BE `deploy/compose.prod.yaml:29` | Notion D26 배포 기록 기준(v1과 같음). 리전 미확인 |
| Cloudflare R2 | BE `image/storage/R2ImageStorage.java:31` | 운영 업로드 설정 값은 읽지 않음 |
| Gmail 문의 수신 | FE `src/legal/signupDocumentContent.js:9` | 문의 주소의 도메인 |
| AI: SSAFY GMS를 거친 OpenAI 모델 | BE `src/main/resources/application.yml:172`, BE `src/main/resources/application.yml:189`, BE `deploy/prod.env.example:107` | 코드 기본값·배포 예시 기준. 운영 AI_BASE_URL과 보관·학습 정책은 확인하지 못함 |
| 토스페이먼츠에 보내는 정보 | BE `subscription/gateway/TossPaymentGateway.java:70`, BE `subscription/gateway/TossPaymentGateway.java:103`, FE `src/features/subscription/tossSdk.js:2` |  |
| SMTP 메일 발송, 사업자 미확인 | BE `auth/mail/SmtpPasswordResetMailer.java:43`, BE `subscription/service/SubscriptionNotices.java:35` | 사업자는 운영 환경 값이라 확인하지 못함 |
| AI에 계정 식별 정보를 붙이지 않고, 사진은 다시 만든 사본 | BE `image/JpegReencoder.java:32`, BE `ai/openai/OpenAiCompatibleAiClient.java:207` | 질문·사진에 이용자가 넣은 내용은 그대로 전달 |
| 쿠키 refresh_token·guest_view_id·소셜 확인 쿠키 | BE `auth/controller/RefreshCookieFactory.java:39`, BE `auth/controller/OAuthCookieFactory.java:14`, BE `src/main/resources/application-prod.yml:13` |  |
| 로컬·세션 저장소 | FE `src/auth/session.js:108`, FE `src/features/search/recentSearches.js:8`, FE `src/auth/socialLogin.js:17`, FE `src/auth/loginRedirect.js:7`, FE `src/features/subscription/cardRegistration.js:5` |  |
| 토스 스크립트 로드, 토스 쿠키 미확인 | FE `src/features/subscription/tossSdk.js:2` | 제3자 쿠키·저장소는 확인하지 못함 |
| 공개 정보: 닉네임·소개·이미지·글·댓글·팔로우 목록 | BE `member/controller/FollowController.java:47`, BE `auth/config/SecurityConfig.java:34` |  |
| 비공개: 좋아요 목록·챌린지 인증·출하 지켜보기·AI·구독 | BE `member/service/LikedPostsAccessPolicy.java:14`, BE `docs/db/challenge.md:45`, BE `docs/watch/watch-group-api.md:25` | 운영자는 저장소를 조회할 수 있음 |
| 원본 저장 이미지(게시글·프로필·챌린지 대표) | BE `challenge/service/ChallengeCommandService.java:62`, BE `member/service/ProfileImageService.java:77`, BE `post/service/PostImageService.java:96` | 부가 정보 제거 코드가 없음(부재의 근거) |
| 인증 사진·AI 사진은 새 사본 | BE `challenge/service/ChallengePhotoProcessor.java:26`, BE `image/JpegReencoder.java:32` |  |
| 비밀번호 bcrypt, 토큰 해시, 결제 키 암호화 | BE `global/config/PasswordEncoderConfig.java:16`, BE `subscription/crypto/BillingKeyCipher.java:23` |  |

원문에 "확인하지 못함"·"목표"로 남긴 것: 처리 위탁·국외 이전의 세부, 사업자별 처리 지역·보관 기간, AI 서비스의 보관 기간·학습 이용 여부와 운영의 실제 AI 설정,
메일 발송(SMTP) 사업자 이름, 토스페이먼츠 창이 쓰는 쿠키·저장소, 보유·삭제·파기의 운영 이행, 로그·백업 30일(목표).

## v2 릴리스 순서 (v2는 2026-12-15에 시행·전환했다. 단계별 실행 기록은 이 문서에 없다)

BE는 승인 버전을 하나만 받는다(`SIGNUP_DOCUMENT_VERSION`). FE가 보내는 버전과 다르면 `REQUIRED` 값과 관계없이 400 `TERMS_VERSION_MISMATCH`다.
따라서 BE와 FE를 따로 바꾸는 사이의 가입(이메일·소셜)은 실패한다. 이 구간을 없앨 수는 없고 줄인다.

1. **코드 배포(설정 변경 없음).** 이 변경이 담긴 `main`을 배포한다. 확인: 가입 화면은 "문서 버전: v1"과 v1 링크, `/legal/v2/*`는 "(시행 전)", v1 화면에 새 버전 안내 없음.
2. **v2 공개.** Vercel Production에 `VITE_SIGNUP_EFFECTIVE_DATE_V2=<그날의 KST 날짜>`를 더하고 다시 빌드·배포한다. 버전·URL 세 변수는 v1 그대로다.
   확인: `/legal/v2/*`에 시행일이 보이고 "(시행 전)"이 없음, v1 화면에 새 버전 안내, 가입 화면은 여전히 v1. 배포 커밋 SHA·시행일을 D02에 남긴다.
3. **전환 준비.** 버전·URL을 v2로 바꾼 값(`VITE_SIGNUP_DOCUMENT_VERSION=v2`, URL 두 개 `/legal/v2/...`)으로 만들 배포를 미리 확인한다. 로컬에서 같은 값으로
   `npm run build`가 통과하는지 보고, BE `prod.env` 수정 내용과 실행 명령을 준비한다. Vercel의 Production 환경 변수를 먼저 저장해 두되 재배포는 아직 하지 않는다
   (저장만으로는 운영 번들이 바뀌지 않는다. 다만 저장한 뒤에는 `main` 병합 등 다른 Production 배포도 v2 설정으로 빌드되므로, 전환을 마칠 때까지 배포를 멈춘다). 가능하면 새 값으로 만든 빌드를 승격(promote) 대기 상태로 준비한다.
4. **전환(이용이 적은 시간).** BE `SIGNUP_DOCUMENT_VERSION=v2`로 `bash dc.sh up -d --force-recreate app` → 헬스 확인 → 곧바로 FE를 v2 설정으로 배포(또는 승격).
   BE 재생성 동안에는 API 전체가 잠시 끊긴다. BE를 바꾼 때부터 FE 배포가 끝날 때까지의 가입이 400이다.
5. **확인.** 새로 연 가입 화면의 v2 링크·버전, 합성 가입 1건의 요청 `documentVersion: "v2"`와 DB의 `document_version='v2'`(위 4단계의 SQL). 합성 계정은 화면에서 탈퇴해도
   회원 행과 동의 기록이 남는다.
6. 전환 전에 열려 있던 탭의 가입은 400이며 새로고침 안내가 보인다.

### v2 되돌리기

- FE의 버전·URL 세 변수를 v1 값으로, BE `SIGNUP_DOCUMENT_VERSION=v1`로 함께 되돌린다(순서와 끊기는 구간은 전환과 같다). `REQUIRED`는 그대로 둔다.
- `VITE_SIGNUP_EFFECTIVE_DATE_V2`는 공개한 뒤에는 지우지 않는다(지우면 동의를 받은 v2 문서가 "시행 전"으로 보인다). v1·v2 원문과 두 시행일 값은 고치지 않는다.
- 배포 호스트에서 이전 배포로 되돌리면 그 빌드의 설정값과 문서 화면이 함께 돌아온다. SCRUM-141 이전 배포로 되돌리면 `/legal/v2/*` 주소가 사라진다
  (v2에 동의한 회원이 있으면 쓰지 않는다).

## 문서 v3 (SCRUM-144)

탈퇴한 지 30일이 지난 회원의 개인정보를 지우는 BE 정리 작업(SCRUM-143, BE dev `d51e88c`)이 생겨, "탈퇴해도 남는다"는 전제로 쓴 v2 원문이 사실과 어긋난다.
v2는 공개한 원문이라 고치지 않고 v3를 만든다. **v3는 아직 시행·전환하지 않았다.**

| 파일 | 내용 |
| --- | --- |
| `src/legal/signupDocumentBundle.js` | `SIGNUP_DOCUMENT_BUNDLE_V3`(버전 `v3`, 작성일 `preparedOn: '2026-12-15'`, 경로 `/legal/v3/terms`·`/legal/v3/privacy`), 시행일 변수 이름 `EFFECTIVE_DATE_V3_ENV` |
| `src/legal/signupDocumentContentV3.js` | v3 두 문서 원문. v2 원문을 옮긴 뒤 아래 "v2 대비 바뀐 문장"만 고쳤다. `signupDocumentContentV2.js`·`signupDocumentContent.js`는 바꾸지 않았다(테스트가 해시로 고정) |
| `src/views/legal/LegalDocumentView.vue`, `src/router/index.js` | v3 원문 연결, `/legal/v3/*` 라우트 2개 |
| `src/config/env.js`, `.env.example`, `README.md` | `VITE_SIGNUP_EFFECTIVE_DATE_V3` |

- 시행일 변수는 `VITE_SIGNUP_EFFECTIVE_DATE_V3`. 검사 규칙(실제 날짜, 작성일 이후, 시행일 없는·시행 전 버전은 가입 동의 버전으로 켤 수 없음, 버전과 다른 경로 거부)은 v1·v2와 같다.
  `vite.config.js`의 검사는 `SIGNUP_DOCUMENT_BUNDLES`를 읽으므로 고치지 않았다.
- 운영 설정을 바꾸지 않고 이 코드를 배포하면 가입 화면·푸터는 v2에 연결된 그대로이고, `/legal/v3/*`는 "(시행 전)"으로 열린다. v1 화면의 새 버전 안내는 v2를 가리키고 v2 화면에는 안내가 없다.
- 버전을 하나 더할 때 고칠 곳(구조 개선은 이번 범위가 아님): `signupDocumentBundle.js`(묶음·시행일 변수·`SIGNUP_DOCUMENT_BUNDLES`), 원문 파일, `LegalDocumentView.vue`(import·`CONTENTS`),
  `router/index.js`(라우트 2개; `legalTitleSuffix`는 버전으로 찾으므로 그대로), `config/env.js`(시행일 변수), `.env.example`·`README.md`(설명), `tests/signupDocuments.test.mjs`,
  `tests/boardMobile.test.mjs`(`focused: true` 개수). `vite.config.js`·`signupDocuments.js`의 검사는 목록을 읽어 고치지 않는다(주석만).
- 기존 회원에게 다시 동의를 받는 기능은 만들지 않았다. 원문에 그렇게 적었다.
- v3도 법률 자문을 받은 문서가 아니며, 문구를 직접 검토·승인한 기록이 없다. 방향은 2026-12-15 사용자 결정(탈퇴 30일 뒤 삭제, 하루 한 번; Notion D02)이다.

### v2 대비 바뀐 문장

v2 문장이 v3에서 달라진 것만 적는다(번호는 v3 절 번호). 약관 2곳, 방침 18곳(v2의 문장 또는 표의 한 칸·한 행)이 달라졌고 v3 쪽 새 단위는 29개다.
그 밖의 단위(약관 41, 방침 78)는 글자가 같다(`.claude/scrum144-report/v2-v3-compare.txt`의 비교 출력으로 확인).

| # | 위치 | v2 문장 | v3 문장 | 이유 |
| --- | --- | --- | --- | --- |
| 1 | 약관 5 | 탈퇴해도 남는 개인정보가 있습니다. 자세한 내용은 개인정보 처리방침을 따릅니다. | 탈퇴한 지 30일이 지나면 이메일·닉네임 등 개인정보를 지우지만, 게시글·댓글과 결제 기록 등은 남습니다. 30일이 되기 전에는 지우기 전의 정보가 남아 있습니다. 자세한 내용은 … | 정리 작업이 있다 |
| 2 | 약관 8 | 이 문서(v2)는 /legal/v2/terms, 이전 버전(v1)은 /legal/v1/terms 주소에서 … | 이 문서(v3)는 /legal/v3/terms, 이전 버전은 /legal/v2/terms(v2)와 /legal/v1/terms(v1) 주소에서 … | 새 버전 주소 |
| 3 | 방침 1 표(이메일 가입) 보유 기간 | … (자동 삭제 기능 없음, 탈퇴해도 남음) | … (탈퇴하지 않으면 자동 삭제 기능 없음, 탈퇴한 지 30일이 지나면 삭제) | 탈퇴 30일 뒤 삭제 |
| 4 | 방침 1 표(소셜 가입) 보유 기간 | 위와 같음 | 위와 같음 | 같음 |
| 5 | 방침 3 AI 원문 항목 | …나머지 기록은 남습니다. | 같은 문장 + 탈퇴한 회원의 원문은 탈퇴한 지 30일이 지나면 지웁니다(4절). | 정리 작업이 원문을 지운다 |
| 6 | 방침 3 (새 항목) | — | 탈퇴한 회원의 개인정보: 탈퇴한 지 30일이 지나면 하루 한 번 도는 정리 작업이 지웁니다(4절). | 정리 작업을 만료 목록에 올림 |
| 7 | 방침 3 문단 | 회원 정보, 동의 기록, … 문의 메일은 기간이 지났다는 이유로 자동 삭제되지 않습니다. | 탈퇴한 회원에 대한 4절의 정리를 빼고, 회원 정보, 동의 기록, … 문의 메일은 … | 탈퇴 회원은 정리 대상 |
| 8 | 방침 4 표 머리 | 정보 \| 탈퇴할 때의 처리 | 정보 \| 탈퇴할 때의 처리 \| 탈퇴한 지 30일이 지나면 | 30일 뒤의 처리 열 |
| 9 | 방침 4 표 행: 로그인과 공개 프로필, 프로필 이미지, 좋아요·팔로우, 챌린지 | 2열 | 같은 두 칸 + 세 번째 칸(이미 처리함; 프로필 이미지는 연결이 남았으면 이때 지움) | 열 추가 |
| 10 | 방침 4 표 행: 소셜 계정 연결 | …해제 기록(제공자, 식별값, 저장한 제공자 이메일)은 남습니다. … | …은 탈퇴한 지 30일이 지날 때까지 남습니다. … + 30일 뒤: 해제 기록과 연결 해제 요청 기록 삭제 | 연결·해제 요청 기록 삭제 |
| 11 | 방침 4 표 행: 유료 구독 | …결제·동의 기록은 남으며 자동 환불은 없습니다. | 같은 칸 + 30일 뒤: 카드 표시 값(카드사, 끝 4자리) 삭제, 구독·결제·동의 기록은 남고 보관 기한 미정, 자동 결제 키 암호문은 결제사 삭제가 확인될 때까지 | 카드 표시 값만 삭제 |
| 12 | 방침 4 표 행: 게시글, 댓글, 첨부 이미지 | 남습니다. 글쓴이는 ‘탈퇴한 회원’으로 표시합니다. | 같은 칸 + 30일 뒤: 계속 남음, 본문·사진에 적은 개인정보는 그대로, 댓글 언급 관계와 등록한 챌린지도 남음 | 남는 것을 구체화 |
| 13 | 방침 4 표 행: 이메일, 닉네임, 비밀번호 해시, 자기소개, 가입 동의 기록 → ‘…자기소개’ 행과 ‘가입 동의 기록’ 행으로 나눔 | 저장소에 남습니다. | 탈퇴할 때는 같음 + 30일 뒤: 이메일·닉네임은 알아볼 수 없는 값으로 바꾸고 비밀번호 해시·자기소개·이메일 확인 시각 삭제 / 가입 동의 기록은 계속 남음 | 이메일·닉네임·해시·소개 삭제, 동의 기록 유지 |
| 14 | 방침 4 표 행: 알림, 조회 기록, AI 이용 기록, 출하 지켜보기, 문의 메일 → 행 6개(회원 번호·시각·상태, 받은 알림·출하 지켜보기, 다른 회원이 받은 알림, 조회 기록, AI 이용 기록, 문의 메일)로 나눔 | 저장소에 남습니다. | 탈퇴할 때는 같음 + 30일 뒤: 받은 알림·출하 지켜보기 삭제, 다른 회원이 받은 알림은 남음(행위자 ‘탈퇴한 회원’), 조회 기록은 회원 연결만 끊음, AI 원문 삭제·나머지 남음, 회원 번호·시각·상태와 문의 메일은 남음 | 항목마다 처리가 다르다 |
| 15 | 방침 4 문단 | 남은 정보의 삭제를 원하면 다음 절의 방법으로 요청해 주세요. | 문단 3개: 하루 한 번(한국 시간 오전 4시 30분), 30일 뒤 최대 하루 더, 30일 전에는 ‘탈퇴할 때’ 열대로 남음 / 2026-12-15에 켰고 실제 삭제는 아직 확인하지 않음, 되돌릴 수 없음, 로그·백업 사본은 따로 / 30일 전 삭제는 다음 절로 요청 | 시점·한계를 밝힘 |
| 16 | 방침 5 항목 | 탈퇴 뒤에 남는 개인정보의 삭제를 요청하면, … | 탈퇴한 지 30일이 되기 전에 삭제를 요청하거나 4절 표에서 계속 남는다고 한 개인정보의 삭제를 요청하면, … | 요청 대상을 정리 |
| 17 | 방침 5 문단 | 위 처리 원칙은 목표입니다. 탈퇴는 화면에서 할 수 있지만, 탈퇴 뒤에 남는 정보의 삭제·파기 절차는 아직 만들거나 실행해 확인하지 않았습니다. 백업 복원 뒤의 재삭제와 … | 탈퇴는 화면에서 할 수 있고 탈퇴한 지 30일이 지난 회원의 정보를 지우는 정리 작업은 만들었지만(4절), 이메일 요청에 따라 정보를 삭제하는 절차는 아직 만들거나 실행해 확인하지 않았습니다. 백업 복원 뒤의 재삭제와 … | 자동 정리는 만들었다, 수동 절차는 아님 |
| 18 | 방침 9 | 이 문서(v2)는 /legal/v2/privacy, 이전 버전(v1)은 /legal/v1/privacy 주소에서 … | 이 문서(v3)는 /legal/v3/privacy, 이전 버전은 /legal/v2/privacy(v2)와 /legal/v1/privacy(v1) 주소에서 … | 새 버전 주소 |

달라진 v2 단위 20곳은 약관 2(#1·#2)와 방침 18(#3·#4, #5·#7, 4절 표 머리·아홉 행·문단 11곳(#8~#15), #16·#17, #18)이다. 새로 더한 것은 #6과 4절 표에서 나눈 행이다.

### v3의 사실 근거 (BE `d51e88c`, FE는 이 브랜치)

줄 번호는 BE `d51e88c`(origin/dev) 기준이다. 코드와 저장소의 문서·배포 구성을 읽어 확인한 것이며 **운영 서버·DB·로그·환경 값은 조회하지 않았다.** BE 문서
`docs/db/member-withdrawal-purge.md` 2·3절과 코드(`MemberPurgeMapper.xml`, `WithdrawnMemberPurge.java`)는 같은 내용이었다(다른 곳을 찾지 못함).
"부재의 근거"는 해당 처리를 찾지 못했다는 뜻이다.

| 서술 | 확인한 근거 | 한계 |
| --- | --- | --- |
| 탈퇴한 지 30일이 지난 회원이 대상, 하루 한 번(KST 04:30), 하루 늦을 수 있음 | BE `member/service/WithdrawnMemberPurge.java:62`(지금 − 보관 기간), `member/config/WithdrawalPurgeProperties.java:16`(`P30D`), `member/service/WithdrawnMemberPurgeScheduler.java:21`(`0 30 4 * * *`, Asia/Seoul), `src/main/resources/mapper/member/MemberPurgeMapper.xml:13`(`withdrawn_at < cutoff`), BE `docs/db/member-withdrawal-purge.md:12` | 운영의 실제 `WITHDRAWAL_PURGE_RETENTION`·`CRON` 값은 읽지 않음(기본값 기준; `deploy/prod.env.example:125-126`). 하루 한 번 실행되므로 최대 하루 늦음 |
| 정리 작업은 2026-12-15에 켰다 | 사용자·마스터 전달 사실(2026-12-15) | 코드로 확인하는 사실이 아님. 켠 시점의 대상은 0명이고 실제 삭제가 이행되는지는 확인하지 못함(가장 이른 대상일 2027-01-05). 기본은 꺼짐(`application.yml:132`, `WithdrawnMemberPurge.java:35`) |
| 이메일·닉네임을 알아볼 수 없는 값으로, 비밀번호 해시·자기소개·이메일 확인 시각·프로필 이미지 연결 삭제 | BE `MemberPurgeMapper.xml:64-69`, `WithdrawnMemberPurge.java:39,93,102` | |
| 소셜 계정 연결 기록(제공자 식별값·이메일)과 연결 해제 요청 기록 삭제 | BE `MemberPurgeMapper.xml:26-32`, `WithdrawnMemberPurge.java:94-95` | |
| 받은 알림, 출하 지켜보기(그룹·항목) 삭제 | BE `MemberPurgeMapper.xml:34-44`, `WithdrawnMemberPurge.java:96-98` | |
| 조회 기록은 남기고 회원 연결만 끊음 | BE `MemberPurgeMapper.xml:48-50`, `WithdrawnMemberPurge.java:99` | 되짚을 수 없는 난수로 바꾼다는 설명은 원문에 쓰지 않음 |
| AI 질문·답 원문 삭제, 나머지 기록 유지 | BE `MemberPurgeMapper.xml:52-55`, `WithdrawnMemberPurge.java:100` | |
| 카드 표시 값(카드사·끝 4자리) 삭제 | BE `MemberPurgeMapper.xml:58-61`, `WithdrawnMemberPurge.java:101` | |
| 자동 결제 키 암호문은 남고 결제사 삭제 확인 뒤 비움 | BE `MemberPurgeMapper.xml:57`(주석), `subscription/SubscriptionMapper.xml:200`, BE `docs/db/member-withdrawal-purge.md:48` | 정리 작업은 암호문을 건드리지 않음(부재의 근거). 삭제 확인 뒤 비우는 흐름은 해당 SQL만 확인하고 호출 경로는 따라가지 않음 |
| 구독·결제·동의 기록, 가입 동의 기록, 문의 메일, 회원 번호·시각·상태는 남음, 결제 기록 보관 기한 미정 | 정리 SQL에 해당 표의 삭제·수정이 없음(`MemberPurgeMapper.xml` 전체, 부재의 근거), BE `docs/db/member-withdrawal-purge.md:41,46-47,87` | 문의 메일은 DB 밖(Gmail)이라 코드로 확인할 수 없음 |
| 게시글·댓글·첨부 이미지·댓글 언급 관계·등록한 챌린지는 남고, 본문·사진 속 개인정보는 그대로 | 정리 SQL에 해당 표의 삭제·수정이 없음(부재의 근거), BE `docs/db/member-withdrawal-purge.md:42-43,45`, BE `comment/dto/CommentResponse.java:26` | 본문·사진의 내용은 이용자가 적은 것이라 코드가 알 수 없음 |
| 다른 회원이 받은 알림은 남고 행위자는 ‘탈퇴한 회원’ | BE `MemberPurgeMapper.xml:34-36`(받은 알림만 삭제), `notification/dto/NotificationResponse.java:9`, `notification/service/NotificationService.java:52` | |
| 탈퇴할 때 이미 처리하는 것(프로필 이미지, 좋아요, 팔로우, 챌린지 참여·인증, 소셜 연결 해제 표시) | BE `member/service/MemberWithdrawalService.java:185-197` | v2 근거 표와 같음 |
| 지운 값은 되돌릴 수 없고, 로그·백업의 사본은 따로 | BE `docs/db/member-withdrawal-purge.md:3,79-82`, `WithdrawnMemberPurge.java:21` | 백업·로그 보관은 이번에도 확인하지 못함(v2와 같음) |
| 이메일 요청에 따른 삭제 절차·백업 복원 뒤 재삭제·서비스 종료 때 삭제는 확인하지 않음 | BE `docs/db/member-withdrawal-purge.md:77-87`(백업 복원 시 다시 지운다는 설명은 문서뿐, 이행 확인 없음) | 원문에 "아직 확인하지 않았습니다"로 남김 |

원문에 "확인하지 못함"·"목표"로 남긴 것은 v2와 같다(처리 위탁·국외 이전, 사업자별 지역·보관 기간, AI 서비스 보관·학습, SMTP 사업자, 토스 쿠키, 보유·삭제·파기의 운영 이행, 로그·백업 30일).
여기에 더해 **정리 작업의 운영 이행(실제 삭제)** 을 확인하지 못했다고 4절에 적었다.

## v3 릴리스 순서 — **아직 실행하지 않음**

순서와 끊기는 구간은 위 "v2 릴리스 순서"와 같고 값만 다르다(`VITE_SIGNUP_EFFECTIVE_DATE_V3`, 버전 `v3`, `/legal/v3/...`, BE `SIGNUP_DOCUMENT_VERSION=v3`, DB 확인은 `document_version='v3'`).
v1·v2의 시행일 변수는 그대로 둔다.

0. **공개 전 확인.** v3 4절은 "정리 작업은 2026-12-15에 켰다"고 적는다. 공개하는 날에 운영의 정리 작업 설정(`WITHDRAWAL_PURGE_ENABLED`)이 켜진 채인지 확인하고, 꺼져 있으면 원문과 어긋나므로 공개하지 않는다(원문은 공개 전에만 고칠 수 있다).
1. **코드 배포(설정 변경 없음).** 확인: 가입 화면은 "문서 버전: v2"와 v2 링크, `/legal/v3/*`는 "(시행 전)", v1 화면의 새 버전 안내는 v2를 가리키고 v2 화면에는 안내가 없음.
2. **v3 공개.** Vercel Production에 `VITE_SIGNUP_EFFECTIVE_DATE_V3=<그날의 KST 날짜>`를 더하고 다시 빌드·배포한다. 확인: `/legal/v3/*`에 시행일, v1·v2 화면에 v3 안내, 가입 화면은 여전히 v2.
3. **전환 준비·4. 전환·5. 확인·6. 열린 탭**: v2 순서의 3~6단계와 같다(버전·URL을 v3로).

### v3 되돌리기

v2 되돌리기와 같다: FE의 버전·URL 세 변수를 v2 값으로, BE `SIGNUP_DOCUMENT_VERSION=v2`로 함께 되돌린다. `VITE_SIGNUP_EFFECTIVE_DATE_V3`는 공개한 뒤에는 지우지 않는다.
v1·v2·v3 원문과 세 시행일 값은 고치지 않는다. SCRUM-144 이전 배포로 되돌리면 `/legal/v3/*` 주소가 사라진다(v3에 동의한 회원이 있으면 쓰지 않는다).

## FE 설정 (빌드 시점)

아래 값의 예는 v1이다. v2·v3는 버전 `v2`·`v3`와 `/legal/v2/...`·`/legal/v3/...` 주소를 쓴다.

| 변수 | 값 |
| --- | --- |
| `VITE_SIGNUP_EFFECTIVE_DATE` | `v1`을 공개 배포한 KST 날짜. 한 번 공개하면 이후 모든 Production 빌드에 같은 값 유지 |
| `VITE_SIGNUP_EFFECTIVE_DATE_V2` | `v2`를 공개 배포한 KST 날짜. 위와 같은 규칙. 비우면 v2는 "시행 전" |
| `VITE_SIGNUP_EFFECTIVE_DATE_V3` | `v3`를 공개 배포한 KST 날짜. 위와 같은 규칙. 비우면 v3는 "시행 전" |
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

## v1 릴리스 순서 (v1 준비 때의 기록)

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
2. 이 변경이 담긴 `main`을 배포한다. 배포가 다음 날로 밀리면 값을 그날로 바꾼 뒤 배포한다(원문 작성일 2026-12-04는 바꾸지 않는다).
3. 로그아웃 상태에서 두 URL을 새로고침해 "문서 버전 v1 · 시행일 <그 날짜>"가 보이고 "(시행 전)"이 없는지, 가입 화면에는 아직
   문서 링크가 없는지 확인한다.
4. 배포 커밋 SHA, 버전 `v1`, 시행일, 확인 시각을 D02에 남긴다.

### 3. 설정 적용 (BE)

BE 호스트의 `prod.env`에 `SIGNUP_DOCUMENT_VERSION=v1`, `SIGNUP_DOCUMENT_VERSION_REQUIRED=false`를 넣고 `deploy/`에서
`bash dc.sh up -d --force-recreate app`, 헬스 확인 후 1단계 요청을 다시 보내 `INVALID_INPUT`인지 본다.
이 단계 전에 FE를 켜면 새 화면의 가입이 모두 400이 된다.

### 4. FE 표시와 합성 가입 기록 대조

1. Vercel Production에 `VITE_SIGNUP_EFFECTIVE_DATE`를 유지한 채 세 변수를 위 표의 값으로 넣고 다시 빌드·배포한다. Preview에는 같은 버전의 BE와 짝일 때만 넣는다.
2. 새로 연 가입 화면에서 "문서 버전: v1"과 두 링크, 각 새 창의 원문·시행일을 확인한다.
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
- 소셜 가입(SCRUM-27)은 이메일 가입과 같은 설정·검증(`documentVersion`)을 쓴다.

## 되돌리기

- FE를 버전 없는 상태로 되돌리려면 **먼저** BE `SIGNUP_DOCUMENT_VERSION_REQUIRED=false`로 바꾼 뒤, 세 변수를 비우고 다시 배포한다.
  `VITE_SIGNUP_EFFECTIVE_DATE`는 남긴다(지우면 공개한 문서가 "시행 전"으로 보인다).
- FE(열린 탭 포함)가 버전을 보내는 동안에는 BE `SIGNUP_DOCUMENT_VERSION`을 비우거나 PR #36 이전 이미지로 되돌리지 않는다.
- 배포 호스트에서 이전 배포로 즉시 되돌리면 그 빌드에 들어간 이전 설정값(과 이전 문서 화면)이 함께 돌아온다.

## 검증 범위

SCRUM-144: `tests/signupDocuments.test.mjs`에 v2 원문 해시 고정, v3 묶음, v3 시행일·버전·경로 대응, v3 원문 검사(탈퇴 30일 서술·v2와 같은 곳), v3 화면 SSR(운영과 같은 설정, 시행 전, 시행 중 안내), v3 빌드 성공·실패를 더했다. 고친 기존 검사: 버전 목록 `['v1','v2']`→`['v1','v2','v3']`, 시행일 해석의 항목 수(2→3), `tests/boardMobile.test.mjs`의 `focused: true` 개수 21→23(라우트 2개 추가).

SCRUM-141: `tests/signupDocuments.test.mjs`에 v1 원문 해시 고정, 버전별 시행일, 버전·경로 대응, 라우트 등록, v2 화면 SSR, v2 빌드 성공·실패를 더했다.

`tests/signupDocuments.test.mjs`: 설정 판정·URL 거부, 작성일·시행일·경로 검사, 요청 본문, 개발 mock의 `TERMS_VERSION_MISMATCH`,
가입·문서 화면의 SSR 초기 렌더링, 빌드 성공·실패.

2026-12-04 격리 확인(커밋 `b85c1ca`의 문구·표시 기준. 이후 원문·표시를 고친 뒤에는 브라우저·BE 격리 확인을 다시 하지 않았다): FE 전체 테스트 602건·`build`·`check:build` 통과, BE `632a69d`의 가입 버전 관련 테스트 53건 통과(Testcontainers 포함).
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
