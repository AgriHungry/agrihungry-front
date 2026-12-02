// SCRUM-76: 개발 서버 전용 /api 프록시 (선택 사항, 기본 꺼짐).
// - AGRIHUNGRY_DEV_API_PROXY_TARGET(접두사 VITE_ 아님 → 브라우저 번들에 들어가지 않음)에 로컬 BE origin을 넣을 때만 켠다.
// - vite.config.js가 `vite`(serve, preview 아님)일 때만 이 모듈을 사용한다. vite build·vite preview에는 프록시가 없다.
// - 허용 대상: http/https + loopback 호스트(localhost, 127.0.0.0/8, [::1]) + origin만(경로·query·fragment·계정 정보 금지).
// - VITE_USE_MOCK=true와 동시에 켜면 거부한다: 인증 mock은 일부 /api/v1 경로만 응답하고 나머지는 다음 미들웨어로 넘기므로,
//   같이 켜면 한 화면 안에서 mock 응답과 실제 BE 응답이 섞여 어느 쪽 결과인지 알 수 없게 된다.

export const DEV_API_PROXY_ENV = 'AGRIHUNGRY_DEV_API_PROXY_TARGET'
export const DEV_API_PROXY_ENV_PREFIX = 'AGRIHUNGRY_'
export const DEV_API_PROXY_PLUGIN_NAME = 'agrihungry-dev-api-proxy'
/** 프록시하는 경로 접두사. `/api`, `/api/...`, `/api?...`만 일치한다 (`/apiary` 등은 제외). */
export const DEV_API_PROXY_PATH = '/api'
export const DEV_API_PROXY_CONTEXT = '^/api(?:/|\\?|$)'

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:'])

export class DevApiProxyConfigError extends Error {
  constructor(message) {
    super(`[dev api proxy] ${message}`)
    this.name = 'DevApiProxyConfigError'
  }
}

function isLoopbackHostname(hostname) {
  if (hostname === 'localhost' || hostname === '[::1]') return true
  // WHATWG URL이 IPv4 표기를 정규화한다 (예: 127.1 → 127.0.0.1).
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)
}

/**
 * 프록시 대상 값을 검사해 origin 문자열을 돌려준다. 비어 있으면 null(프록시 꺼짐).
 * 오류 메시지에는 입력 원문을 넣지 않는다 (계정 정보·토큰이 섞여 있어도 로그에 남지 않게).
 * @param {unknown} raw
 * @returns {string | null}
 */
export function parseDevApiProxyTarget(raw) {
  const value = String(raw ?? '').trim()
  if (value === '') return null

  let url
  try {
    url = new URL(value)
  } catch {
    throw new DevApiProxyConfigError(`${DEV_API_PROXY_ENV} 값이 URL 형식이 아닙니다. 예: http://localhost:8080`)
  }
  if (url.username || url.password) {
    throw new DevApiProxyConfigError(`${DEV_API_PROXY_ENV}에 계정 정보(user:password@)를 넣을 수 없습니다.`)
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new DevApiProxyConfigError(`${DEV_API_PROXY_ENV}는 http 또는 https만 허용합니다.`)
  }
  if (!isLoopbackHostname(url.hostname)) {
    throw new DevApiProxyConfigError(
      `${DEV_API_PROXY_ENV}는 로컬 BE(localhost, 127.0.0.0/8, [::1])만 허용합니다. 받은 호스트: ${url.hostname}`,
    )
  }
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new DevApiProxyConfigError(
      `${DEV_API_PROXY_ENV}에는 origin만 넣습니다(경로·query·fragment 없이). 요청 경로 ${DEV_API_PROXY_PATH}/...는 그대로 전달됩니다.`,
    )
  }
  return url.origin
}

function assertRelativeApiBase(apiBaseUrl) {
  const base = String(apiBaseUrl ?? '').trim()
  if (/^[a-z][a-z0-9+.-]*:/i.test(base) || base.startsWith('//')) {
    throw new DevApiProxyConfigError(
      `VITE_API_BASE_URL이 절대 URL이면 브라우저가 BE를 직접 호출하므로 프록시를 쓸 수 없습니다. 상대 경로(/api/v1)로 두세요.`,
    )
  }
  const pathname = new URL(base || '/', 'http://proxy.invalid').pathname
  if (pathname !== DEV_API_PROXY_PATH && !pathname.startsWith(`${DEV_API_PROXY_PATH}/`)) {
    throw new DevApiProxyConfigError(
      `VITE_API_BASE_URL(${pathname})이 ${DEV_API_PROXY_PATH} 아래가 아니어서 프록시되지 않습니다. 기본값 /api/v1을 쓰세요.`,
    )
  }
}

/**
 * 개발 서버 프록시 설정을 만든다. 꺼져 있으면 null.
 * @param {{ isDevServer: boolean, useMock: boolean, apiBaseUrl: string, rawTarget: unknown }} options
 * @returns {{ target: string, proxy: Record<string, import('vite').ProxyOptions> } | null}
 */
export function resolveDevApiProxy({ isDevServer, useMock, apiBaseUrl, rawTarget }) {
  // 빌드·preview에서는 값을 읽지도 검사하지도 않는다 (운영 경로에 영향 없음).
  if (!isDevServer) return null
  const target = parseDevApiProxyTarget(rawTarget)
  if (!target) return null
  if (useMock) {
    throw new DevApiProxyConfigError(
      `VITE_USE_MOCK=true와 ${DEV_API_PROXY_ENV}를 함께 켤 수 없습니다. ` +
        `mock으로 확인하려면 ${DEV_API_PROXY_ENV}를 비우고, 실제 BE로 확인하려면 VITE_USE_MOCK=false로 실행하세요.`,
    )
  }
  assertRelativeApiBase(apiBaseUrl)
  return {
    target,
    proxy: {
      [DEV_API_PROXY_CONTEXT]: {
        target,
        // Host를 FE origin(예: localhost:5173)으로 유지 → BE의 Origin 검사·OAuth redirect_uri가 FE 기준으로 만들어진다.
        changeOrigin: false,
        // X-Forwarded-Host/Proto/For 전달 (스테이징 리버스 프록시와 같은 모양).
        xfwd: true,
        ws: false,
      },
    },
  }
}

/** 개발 서버 시작 시 프록시 대상을 한 줄 알린다 (origin만, 계정 정보는 검사에서 이미 거부됨). */
export function devApiProxyPlugin({ target }) {
  return {
    name: DEV_API_PROXY_PLUGIN_NAME,
    apply: 'serve',
    configureServer(server) {
      server.config.logger.info(`  [dev api proxy] ${DEV_API_PROXY_PATH}/* -> ${target} (${DEV_API_PROXY_ENV}, VITE_USE_MOCK=false)`)
    },
  }
}
