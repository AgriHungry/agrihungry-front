/**
 * 저장소에 함께 배포하는 가입 문서 묶음의 식별 정보 (SCRUM-21, Notion D02).
 * 원문은 signupDocumentContent.js, 화면은 views/legal/LegalDocumentView.vue.
 * vite.config.js(빌드 검사)도 읽으므로 Node에서 불러올 수 있는 값만 둔다.
 *
 * approvedOn은 승인자(고경민)가 이 버전의 원문을 승인한 날이다(KST, 'YYYY-MM-DD').
 * 시행일은 저장소에 적지 않고, 문서를 공개 배포할 때 그날의 날짜를 빌드 설정 VITE_SIGNUP_EFFECTIVE_DATE에 넣는다.
 * 시행일이 없거나 오지 않은 버전은 가입 동의 버전으로 켤 수 없다(signupDocuments.js).
 * 공개한 뒤에는 이 버전의 원문과 시행일을 고치지 않는다. 바꾸려면 새 버전과 새 경로를 만든다.
 */
export const EFFECTIVE_DATE_ENV = 'VITE_SIGNUP_EFFECTIVE_DATE'

export const SIGNUP_DOCUMENT_BUNDLE = Object.freeze({
  version: 'v1',
  approvedOn: '2026-12-04',
  paths: Object.freeze({ terms: '/legal/v1/terms', privacy: '/legal/v1/privacy' }),
})

function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return false
  const time = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value)
}

/** 한국 시간 기준 날짜 'YYYY-MM-DD' */
export const kstDate = (now = Date.now()) => new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)

/**
 * 빌드 설정의 시행일을 문서 묶음에 붙인다.
 * @param {Record<string, unknown>} source EFFECTIVE_DATE_ENV를 가진 환경 값
 * @param {typeof SIGNUP_DOCUMENT_BUNDLE} [bundle]
 * @param {string} [today] 시행 여부를 판단할 KST 날짜
 * @returns {Readonly<{version: string, approvedOn: string | null, paths: {terms: string, privacy: string},
 *   effectiveDate: string | null, approved: boolean, inForce: boolean, problem: string | null}>}
 *   problem이 있으면 설정한 시행일은 버린다(effectiveDate null). problem에는 입력 값이 없다.
 */
export function scheduleBundle(source, bundle = SIGNUP_DOCUMENT_BUNDLE, today = kstDate()) {
  const raw = String(source?.[EFFECTIVE_DATE_ENV] ?? '').trim()
  const approved = isCalendarDate(bundle.approvedOn)
  let problem = null
  if (raw !== '') {
    if (!isCalendarDate(raw)) problem = '실제 날짜(YYYY-MM-DD)가 아님'
    else if (!approved || raw < bundle.approvedOn) problem = '원문 승인일보다 앞서거나 승인일이 없음'
  }
  const effectiveDate = raw !== '' && !problem ? raw : null
  const inForce = effectiveDate !== null && effectiveDate <= today
  return Object.freeze({ ...bundle, effectiveDate, approved, inForce, problem })
}
