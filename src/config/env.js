/**
 * 공개 환경 변수의 단일 진입점.
 * Vite는 VITE_ 접두사 값만 번들에 넣으므로 비밀값을 여기에 두지 않는다.
 */
const DEFAULT_API_BASE_URL = '/api/v1'

function parseBoolean(value) {
  return String(value ?? '').trim().toLowerCase() === 'true'
}

export const env = Object.freeze({
  /** 백엔드 HTTP 기본 경로. HTTP 클라이언트(SCRUM-19)가 이 값을 사용한다. */
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL || DEFAULT_API_BASE_URL,
  /** .env의 VITE_USE_MOCK 원본 설정값 */
  useMockSetting: parseBoolean(import.meta.env.VITE_USE_MOCK),
  /** 개발 서버(npm run dev) 여부. 빌드 결과물에서는 항상 false */
  isDev: import.meta.env.DEV,
  mode: import.meta.env.MODE,
})

/** mock 진입점은 개발 서버 + VITE_USE_MOCK=true 일 때만 활성화된다. */
export const isMockEnabled = import.meta.env.DEV && env.useMockSetting

/**
 * mock 진입점 경로. 빌드 시 `import.meta.env.DEV`가 false로 치환되어
 * 경로 문자열 자체가 번들에서 제거된다. 비활성화 시 null.
 */
export const mockEntryPath = import.meta.env.DEV && isMockEnabled ? '/dev/mock-states' : null
