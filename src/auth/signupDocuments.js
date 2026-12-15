/**
 * 가입 화면에 연결할 문서(서비스 이용약관·개인정보 처리방침) 설정 (SCRUM-21, Notion D02).
 * 운영 활성화 선행조건과 순서: docs/signup-document-consent.md
 *
 * 세 값은 빌드 시점에 같은 번들에 들어가므로, 보여 주는 링크와 보내는 버전이 한 배포로 묶인다.
 * 설정에는 어떤 URL·버전의 기본값도 없다. vite.config.js(빌드 검사)와 src/config/env.js(화면)가 같은 판정을 쓴다.
 * 저장소에 함께 배포하는 문서(src/legal/)를 설정에 쓰려면 그 버전의 시행일(v1: VITE_SIGNUP_EFFECTIVE_DATE,
 * v2: VITE_SIGNUP_EFFECTIVE_DATE_V2, v3: VITE_SIGNUP_EFFECTIVE_DATE_V3)이 설정되어 그날이 되었으며, 버전·경로가 맞아야 한다. 다른 주소의 문서는 시행 여부를 FE가 확인할 수 없다.
 * 어느 버전이든 시행일 값이 틀리면 세 값이 비어 있어도 invalid다.
 *
 *   - off     : 셋 다 비어 있음. 링크를 보여 주지 않고 버전도 보내지 않는다(설정 전 동작).
 *   - ready   : 셋 다 유효. 링크를 보여 주고 같은 설정의 버전을 보낸다.
 *   - invalid : 일부만 있거나 값이 허용되지 않음. off로 바꾸지 않는다(빌드 실패, 화면은 가입 차단).
 */
import { SIGNUP_DOCUMENT_BUNDLES, kstDate, scheduleBundle } from '../legal/signupDocumentBundle.js'

export const SIGNUP_DOCUMENT_ENV = Object.freeze({
  version: 'VITE_SIGNUP_DOCUMENT_VERSION',
  termsUrl: 'VITE_SIGNUP_TERMS_URL',
  privacyUrl: 'VITE_SIGNUP_PRIVACY_URL',
})

// BE app.signup-consent.document-version과 같은 형식 (agrihungry-back-spring 58e7d12)
const VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/
// URL 해석기가 조용히 지우거나 '/'로 바꾸는 문자(공백·제어 문자·백슬래시)는 해석 전에 거부한다
const UNSAFE_URL_CHARS = /[\s\u0000-\u001f\u007f-\u009f\\]/

/** 공개 문서 링크로 쓸 수 있는 절대 https URL이면 정규화한 주소, 아니면 null */
function publicDocumentUrl(value) {
  if (UNSAFE_URL_CHARS.test(value) || !/^https:\/\/[^/?#]/i.test(value)) return null
  let url
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.username || url.password) return null
  const host = url.hostname.replace(/\.$/, '')
  // 공개 도메인만: 단일 라벨(localhost 등)·*.localhost·IP 주소는 거부
  if (!host.includes('.') || host.endsWith('.localhost') || host.startsWith('[') || /^[\d.]+$/.test(host)) return null
  return url.href
}

const RULES = {
  version: { read: (v) => (VERSION_PATTERN.test(v) ? v : null), reason: '영문·숫자로 시작하는 32자 이하의 영문·숫자·.·_·- 형식이 아님' },
  termsUrl: { read: publicDocumentUrl, reason: '공개 도메인의 절대 https URL(계정 정보 없음)이 아님' },
  privacyUrl: { read: publicDocumentUrl, reason: '공개 도메인의 절대 https URL(계정 정보 없음)이 아님' },
}

/** 저장소 문서를 가리키는 설정의 어긋남: 시행일 미설정·시행일 전, 버전과 다른 문서 경로, 뒤바뀐 링크 */
function bundledDocumentProblems(documents, bundles) {
  const bundle = bundles.find((item) => item.version === documents.version)
  const problems = []
  if (bundle && bundle.effectiveDate === null) {
    problems.push(`${bundle.effectiveDateEnv}: 비어 있음 (저장소의 ${bundle.version} 문서는 시행일을 정해야 켤 수 있음)`)
  } else if (bundle && !bundle.inForce) {
    problems.push(`${bundle.effectiveDateEnv}: 저장소의 ${bundle.version} 문서는 시행일 전임`)
  }
  const bundledPaths = bundles.flatMap((item) => Object.values(item.paths))
  for (const [key, kind] of [['termsUrl', 'terms'], ['privacyUrl', 'privacy']]) {
    const path = new URL(documents[key]).pathname.replace(/\/$/, '')
    if (bundle ? path !== bundle.paths[kind] : bundledPaths.includes(path)) {
      problems.push(`${SIGNUP_DOCUMENT_ENV[key]}: 저장소 문서의 버전·종류와 경로가 맞지 않음`)
    }
  }
  return problems
}

/**
 * @param {Record<string, unknown>} source SIGNUP_DOCUMENT_ENV와 버전별 시행일 변수의 이름을 가진 환경 값
 * @param {typeof SIGNUP_DOCUMENT_BUNDLES | typeof SIGNUP_DOCUMENT_BUNDLES[number]} [bundles] 저장소 문서 버전(들)
 * @param {string} [today] 시행일 도래를 판단할 KST 날짜. 앱은 빌드한 날짜를 넘겨 이용자 기기의 시계에 의존하지 않는다.
 * @returns {Readonly<{status: 'off'} | {status: 'ready', version: string, termsUrl: string, privacyUrl: string}
 *   | {status: 'invalid', problems: string[]}>} problems에는 변수 이름과 이유만 있고 입력 값은 없다
 */
export function resolveSignupDocuments(source, bundles = SIGNUP_DOCUMENT_BUNDLES, today = kstDate()) {
  const scheduled = [bundles].flat().map((bundle) => scheduleBundle(source, bundle, today))
  const problems = scheduled.filter((b) => b.problem).map((b) => `${b.effectiveDateEnv}: ${b.problem}`)
  const entries = Object.entries(SIGNUP_DOCUMENT_ENV).map(([key, name]) => [key, name, String(source?.[name] ?? '').trim()])
  if (entries.every(([, , raw]) => raw === '')) {
    return Object.freeze(problems.length > 0 ? { status: 'invalid', problems: Object.freeze(problems) } : { status: 'off' })
  }

  const documents = {}
  for (const [key, name, raw] of entries) {
    if (raw === '') {
      problems.push(`${name}: 비어 있음`)
      continue
    }
    const value = RULES[key].read(raw)
    if (value === null) problems.push(`${name}: ${RULES[key].reason}`)
    else documents[key] = value
  }
  if (problems.length === 0) problems.push(...bundledDocumentProblems(documents, scheduled))
  if (problems.length > 0) return Object.freeze({ status: 'invalid', problems: Object.freeze(problems) })
  return Object.freeze({ status: 'ready', ...documents })
}

/** 빌드 실패·개발 서버 경고 문구 (운영자용). 화면에는 쓰지 않는다. */
export function signupDocumentsProblemMessage({ problems }) {
  return [
    '[signup documents] 가입 문서 설정이 불완전하거나 허용되지 않습니다.',
    ...problems.map((problem) => `  - ${problem}`),
    `  ${Object.values(SIGNUP_DOCUMENT_ENV).join(', ')} 를 모두 올바르게 설정하거나 모두 비우세요.`,
    `  ${SIGNUP_DOCUMENT_BUNDLES.map((b) => b.effectiveDateEnv).join(', ')}는 저장소 문서의 버전별 공개 배포일이며 비우거나 올바른 날짜여야 합니다 (docs/signup-document-consent.md).`,
  ].join('\n')
}
