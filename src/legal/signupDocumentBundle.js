/**
 * 저장소에 함께 배포하는 가입 문서 묶음의 식별 정보 (SCRUM-21, Notion D02).
 * 원문은 버전마다 파일이 하나다(v1: signupDocumentContent.js, v2: signupDocumentContentV2.js, v3: signupDocumentContentV3.js). 화면은 views/legal/LegalDocumentView.vue.
 * vite.config.js(빌드 검사)도 읽으므로 Node에서 불러올 수 있는 값만 둔다.
 *
 * preparedOn은 이 버전의 원문을 작성해 적용을 준비한 날이다(KST, 'YYYY-MM-DD'). 원문 승인 기록이 아니며 시행일의 하한으로만 쓴다.
 * 시행일은 저장소에 적지 않고, 문서를 공개 배포할 때 그날의 날짜를 그 버전의 빌드 설정(effectiveDateEnv)에 넣는다.
 * 시행일이 없거나 오지 않은 버전은 가입 동의 버전으로 켤 수 없다(signupDocuments.js).
 * 공개한 뒤에는 이 버전의 원문과 시행일을 고치지 않는다. 바꾸려면 새 버전과 새 경로를 만들고 이전 버전은 남긴다.
 */
export const EFFECTIVE_DATE_ENV = 'VITE_SIGNUP_EFFECTIVE_DATE'
export const EFFECTIVE_DATE_V2_ENV = 'VITE_SIGNUP_EFFECTIVE_DATE_V2'
export const EFFECTIVE_DATE_V3_ENV = 'VITE_SIGNUP_EFFECTIVE_DATE_V3'

export const SIGNUP_DOCUMENT_BUNDLE = Object.freeze({
  version: 'v1',
  preparedOn: '2026-12-04',
  paths: Object.freeze({ terms: '/legal/v1/terms', privacy: '/legal/v1/privacy' }),
  effectiveDateEnv: EFFECTIVE_DATE_ENV,
})

export const SIGNUP_DOCUMENT_BUNDLE_V2 = Object.freeze({
  version: 'v2',
  preparedOn: '2026-12-15',
  paths: Object.freeze({ terms: '/legal/v2/terms', privacy: '/legal/v2/privacy' }),
  effectiveDateEnv: EFFECTIVE_DATE_V2_ENV,
})

export const SIGNUP_DOCUMENT_BUNDLE_V3 = Object.freeze({
  version: 'v3',
  preparedOn: '2026-12-15',
  paths: Object.freeze({ terms: '/legal/v3/terms', privacy: '/legal/v3/privacy' }),
  effectiveDateEnv: EFFECTIVE_DATE_V3_ENV,
})

/** 저장소에 있는 모든 버전. 오래된 것부터 둔다. */
export const SIGNUP_DOCUMENT_BUNDLES = Object.freeze([SIGNUP_DOCUMENT_BUNDLE, SIGNUP_DOCUMENT_BUNDLE_V2, SIGNUP_DOCUMENT_BUNDLE_V3])

/** 지금 안내할 문서: 시행 중인 가장 새 버전. 시행 중인 것이 없으면 첫 버전이다. */
export const currentBundle = (scheduled) => scheduled.findLast((bundle) => bundle.inForce) ?? scheduled[0]

function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return false
  const time = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value)
}

/** 한국 시간 기준 날짜 'YYYY-MM-DD' */
export const kstDate = (now = Date.now()) => new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)

/**
 * 빌드 설정의 시행일을 문서 묶음에 붙인다.
 * @param {Record<string, unknown>} source bundle.effectiveDateEnv를 가진 환경 값
 * @param {typeof SIGNUP_DOCUMENT_BUNDLE} [bundle]
 * @param {string} [today] 시행 여부를 판단할 KST 날짜
 * @returns {Readonly<{version: string, preparedOn: string, paths: {terms: string, privacy: string}, effectiveDateEnv: string,
 *   effectiveDate: string | null, inForce: boolean, problem: string | null}>}
 *   problem이 있으면 설정한 시행일은 버린다(effectiveDate null). problem에는 입력 값이 없다.
 */
export function scheduleBundle(source, bundle = SIGNUP_DOCUMENT_BUNDLE, today = kstDate()) {
  const raw = String(source?.[bundle.effectiveDateEnv] ?? '').trim()
  let problem = null
  if (raw !== '') {
    if (!isCalendarDate(raw)) problem = '실제 날짜(YYYY-MM-DD)가 아님'
    else if (!isCalendarDate(bundle.preparedOn) || raw < bundle.preparedOn) problem = '원문 작성일보다 앞서거나 작성일이 없음'
  }
  const effectiveDate = raw !== '' && !problem ? raw : null
  const inForce = effectiveDate !== null && effectiveDate <= today
  return Object.freeze({ ...bundle, effectiveDate, inForce, problem })
}
