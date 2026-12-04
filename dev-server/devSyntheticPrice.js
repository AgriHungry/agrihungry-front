// SCRUM-77: 개발 서버 전용 합성 가격 시연 모드 (선택 사항, 기본 꺼짐).
// BE의 일회용 가격 서버가 source=SYNTHETIC으로 주는 지어낸 값을 로컬 개발 화면에서 "합성"이라고 표시해 보여 준다.
// - AGRIHUNGRY_DEV_SYNTHETIC_PRICE(접두사 VITE_ 아님 → 브라우저 번들에 들어가지 않음)=true일 때만 켠다.
// - vite.config.js가 `vite`(serve, preview 아님)일 때만 평가한다. vite build·vite preview는 값을 읽지 않고 항상 꺼짐.
// - 이 값 하나로는 켜지지 않는다: VITE_PRICE_API=live + mock off + 로컬(loopback) /api 프록시가 모두 필요하다.
//   조건이 빠지면 조용히 끄지 않고 개발 서버 시작을 거부한다 (화면이 KAMIS 모드인지 합성 모드인지 헷갈리지 않게).
// - 개발 서버를 --host 등으로 로컬 밖에 열면 거부한다.

export const DEV_SYNTHETIC_PRICE_ENV = 'AGRIHUNGRY_DEV_SYNTHETIC_PRICE'
export const DEV_SYNTHETIC_PRICE_PLUGIN_NAME = 'agrihungry-dev-synthetic-price'

export class DevSyntheticPriceConfigError extends Error {
  constructor(message) {
    super(`[dev synthetic price] ${message}`)
    this.name = 'DevSyntheticPriceConfigError'
  }
}

/**
 * 합성 가격 모드를 켤지 정한다.
 * @param {{ isDevServer: boolean, raw: unknown, useMock: boolean, priceApi: unknown, hasLocalProxy: boolean }} options
 *   hasLocalProxy: resolveDevApiProxy가 loopback 대상 프록시를 만들었는지 (VITE_API_BASE_URL이 /api 아래 상대 경로임도 거기서 확인됨)
 * @returns {boolean}
 */
export function resolveDevSyntheticPrice({ isDevServer, raw, useMock, priceApi, hasLocalProxy }) {
  if (!isDevServer) return false
  const value = String(raw ?? '').trim().toLowerCase()
  if (value === '' || value === 'false') return false
  if (value !== 'true') {
    throw new DevSyntheticPriceConfigError(`${DEV_SYNTHETIC_PRICE_ENV}는 true 또는 false만 넣습니다.`)
  }
  if (useMock) {
    throw new DevSyntheticPriceConfigError(`${DEV_SYNTHETIC_PRICE_ENV}=true는 VITE_USE_MOCK=false에서만 켤 수 있습니다.`)
  }
  if (String(priceApi ?? '').trim().toLowerCase() !== 'live') {
    throw new DevSyntheticPriceConfigError(`${DEV_SYNTHETIC_PRICE_ENV}=true에는 VITE_PRICE_API=live가 필요합니다.`)
  }
  if (!hasLocalProxy) {
    throw new DevSyntheticPriceConfigError(
      `${DEV_SYNTHETIC_PRICE_ENV}=true에는 로컬 BE 프록시(AGRIHUNGRY_DEV_API_PROXY_TARGET)가 필요합니다.`,
    )
  }
  return true
}

/** server.host가 이 PC 안에서만 접속되는 값인지. 미설정(Vite 기본 localhost)도 로컬이다. */
export function isLocalServerHost(host) {
  if (host === undefined || host === false) return true
  if (typeof host !== 'string') return false
  return host === 'localhost' || host === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
}

/** 합성 모드가 켜진 개발 서버: 로컬 밖 공개를 거부하고 시작 로그에 알린다. */
export function devSyntheticPricePlugin() {
  return {
    name: DEV_SYNTHETIC_PRICE_PLUGIN_NAME,
    apply: 'serve',
    // --host 같은 명령행 값까지 합쳐진 최종 설정을 본다.
    configResolved(config) {
      if (!isLocalServerHost(config.server.host)) {
        throw new DevSyntheticPriceConfigError(
          `${DEV_SYNTHETIC_PRICE_ENV}=true인 개발 서버는 --host(server.host)로 로컬 밖에 열 수 없습니다.`,
        )
      }
    },
    configureServer(server) {
      server.config.logger.warn(
        `  [dev synthetic price] 가격 화면은 합성 시험 자료(source=SYNTHETIC)만 받습니다. 실제 가격이 아닙니다. (${DEV_SYNTHETIC_PRICE_ENV})`,
      )
    },
  }
}
