/**
 * 저장소에 함께 배포하는 가입 문서 묶음의 식별 정보 (SCRUM-21, Notion D02).
 * 원문은 signupDocumentContent.js, 화면은 views/legal/LegalDocumentView.vue.
 * vite.config.js(빌드 검사)도 읽으므로 Node에서 불러올 수 있는 값만 둔다.
 *
 * approvedOn은 승인자가 이 버전의 원문을 확정한 날, effectiveDate는 시행일이다(둘 다 KST, 'YYYY-MM-DD').
 * 하나라도 null이면 시행 전 초안이다. 초안이거나 시행일이 오지 않은 버전은 가입 동의 버전으로 켤 수 없다(signupDocuments.js).
 * 두 날짜를 채워 배포한 뒤에는 이 버전의 원문을 고치지 않는다. 바꾸려면 새 버전과 새 경로를 만든다.
 */
function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return false
  const time = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value)
}

/** 승인일과 시행일이 모두 실제 날짜로 적혀 있지 않으면 초안이다 */
export const isDraftBundle = ({ approvedOn, effectiveDate }) => !isCalendarDate(approvedOn) || !isCalendarDate(effectiveDate)

/** 한국 시간 기준 날짜 'YYYY-MM-DD' */
export const kstDate = (now = Date.now()) => new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)

export const SIGNUP_DOCUMENT_BUNDLE = Object.freeze({
  version: 'v1',
  approvedOn: null,
  effectiveDate: null,
  paths: Object.freeze({ terms: '/legal/v1/terms', privacy: '/legal/v1/privacy' }),
})
