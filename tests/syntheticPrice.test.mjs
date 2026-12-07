import assert from 'node:assert/strict'
import { createServer as createHttpServer } from 'node:http'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { effectScope } from 'vue'
import viteConfig from '../vite.config.js'
import {
  DEV_SYNTHETIC_PRICE_PLUGIN_NAME,
  isLocalServerHost,
  resolveDevSyntheticPrice,
} from '../dev-server/devSyntheticPrice.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createLivePriceSource } from '../src/features/prices/livePriceSource.js'
import { formatSourceLine } from '../src/features/prices/priceFormat.js'
import { createSyntheticPriceSource } from '../src/features/prices/syntheticPriceSource.js'
import { usePriceExplorer } from '../src/features/prices/usePriceExplorer.js'

/**
 * SCRUM-77: 개발 서버 전용 합성 가격 시연 모드.
 * - 켜는 조건(설정 하나로는 켜지지 않음, build·preview에서는 항상 꺼짐)
 * - SYNTHETIC만 받는 계약과 KAMIS 전용 실제 계약의 분리
 * - 합성 표시 문구
 * BE는 PR agrihungry-back-spring#44의 응답 모양을 손으로 옮긴 가짜 loopback 서버다. 값은 모두 지어낸 것이다.
 * 운영 번들 미포함은 buildIsolation.test.mjs가 확인한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const TODAY = '2026-11-29'

const ENV_KEYS = ['AGRIHUNGRY_DEV_SYNTHETIC_PRICE', 'AGRIHUNGRY_DEV_API_PROXY_TARGET', 'VITE_PRICE_API', 'VITE_USE_MOCK', 'VITE_API_BASE_URL']
const enabledEnv = (target = 'http://127.0.0.1:18080') => ({
  AGRIHUNGRY_DEV_SYNTHETIC_PRICE: 'true',
  AGRIHUNGRY_DEV_API_PROXY_TARGET: target,
  VITE_PRICE_API: 'live',
  VITE_USE_MOCK: 'false',
})

/** 관련 환경 변수를 모두 지우고 vars만 설정한 채 fn을 실행한 뒤 되돌린다. */
async function withEnv(vars, fn) {
  const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))
  for (const k of ENV_KEYS) delete process.env[k]
  Object.assign(process.env, vars)
  try {
    return await fn()
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

function resolveConfig(vars, { command = 'serve', mode = 'development', isPreview = false } = {}) {
  return withEnv(vars, () => viteConfig({ command, mode, isPreview }))
}
const flagOf = (config) => JSON.parse(config.define.__AGRIHUNGRY_DEV_SYNTHETIC_PRICE__)
const pluginNames = (config) => config.plugins.flat().map((p) => p?.name)

describe('resolveDevSyntheticPrice: 켜는 조건', () => {
  const ok = { isDevServer: true, raw: 'true', useMock: false, priceApi: 'live', hasLocalProxy: true }

  it('모든 조건이 맞을 때만 켜지고, 비었거나 false면 꺼진다', () => {
    assert.equal(resolveDevSyntheticPrice(ok), true)
    assert.equal(resolveDevSyntheticPrice({ ...ok, raw: ' TRUE ', priceApi: ' Live ' }), true)
    for (const raw of [undefined, null, '', '  ', 'false', 'FALSE']) {
      assert.equal(resolveDevSyntheticPrice({ ...ok, raw }), false)
    }
  })

  it('개발 서버가 아니면 어떤 값이든 읽지 않고 꺼진다', () => {
    for (const raw of ['true', 'yes', '1']) {
      assert.equal(resolveDevSyntheticPrice({ ...ok, isDevServer: false, raw }), false)
    }
  })

  it('조건이 빠지거나 값이 다르면 조용히 넘어가지 않고 거부한다', () => {
    const rejects = (override, pattern) =>
      assert.throws(() => resolveDevSyntheticPrice({ ...ok, ...override }), pattern)
    rejects({ raw: 'yes' }, /true 또는 false/)
    rejects({ raw: '1' }, /true 또는 false/)
    rejects({ useMock: true }, /VITE_USE_MOCK=false/)
    rejects({ priceApi: undefined }, /VITE_PRICE_API=live/)
    rejects({ priceApi: 'synthetic' }, /VITE_PRICE_API=live/)
    rejects({ hasLocalProxy: false }, /AGRIHUNGRY_DEV_API_PROXY_TARGET/)
  })

  it('로컬 server.host만 허용한다', () => {
    for (const host of [undefined, false, 'localhost', '127.0.0.1', '127.1.2.3', '::1']) {
      assert.equal(isLocalServerHost(host), true, String(host))
    }
    for (const host of [true, '0.0.0.0', '::', '192.168.0.10', 'example.test', '127.0.0.1.example.test']) {
      assert.equal(isLocalServerHost(host), false, String(host))
    }
  })
})

describe('vite.config.js: 합성 모드 컴파일 상수', () => {
  it('기본은 꺼짐', async () => {
    const config = await resolveConfig({})
    assert.equal(flagOf(config), false)
    assert.ok(!pluginNames(config).includes(DEV_SYNTHETIC_PRICE_PLUGIN_NAME))
  })

  it('개발 서버 + 네 설정이 모두 있으면 켜진다', async () => {
    const config = await resolveConfig(enabledEnv())
    assert.equal(flagOf(config), true)
    assert.ok(pluginNames(config).includes(DEV_SYNTHETIC_PRICE_PLUGIN_NAME))
  })

  it('build·preview는 설정이 모두 있어도(production·development mode) 항상 꺼짐', async () => {
    for (const options of [
      { command: 'build', mode: 'production' },
      { command: 'build', mode: 'development' },
      { command: 'serve', mode: 'production', isPreview: true },
    ]) {
      const config = await resolveConfig(enabledEnv(), options)
      assert.equal(flagOf(config), false, JSON.stringify(options))
      assert.ok(!pluginNames(config).includes(DEV_SYNTHETIC_PRICE_PLUGIN_NAME))
    }
  })

  it('합성 설정 하나만으로는: build는 꺼진 채 성공하고, 개발 서버는 시작을 거부한다', async () => {
    const only = { AGRIHUNGRY_DEV_SYNTHETIC_PRICE: 'true' }
    assert.equal(flagOf(await resolveConfig(only, { command: 'build', mode: 'production' })), false)
    await assert.rejects(resolveConfig(only).then(), /dev synthetic price/)
  })

  it('로컬이 아닌 BE나 절대 API 주소로는 켤 수 없다', async () => {
    await assert.rejects(resolveConfig(enabledEnv('https://api.example.test')), /localhost/)
    await assert.rejects(resolveConfig({ ...enabledEnv(), VITE_API_BASE_URL: 'https://api.example.test/api/v1' }), /절대 URL/)
  })
})

const meta = (source) => ({ source, priceType: 'RETAIL', currency: 'KRW', collectedAt: null })
const responses = (source) => ({
  '/price-regions': [{ regionCode: '9001', name: '합성지역' }],
  '/items': [{ itemId: 1, name: '합성품목', kind: '시험', grade: '상품', unit: '1개' }],
  '/prices/latest': {
    region: '9001',
    baseDate: '2026-11-27',
    ...meta(source),
    items: [{ item: { itemId: 1, name: '합성품목' }, unit: '1개', price: 1234, status: 'TRADED', comparisonDate: null, changeAmount: null, changeRate: null }],
  },
  '/prices': {
    item: { itemId: 1, name: '합성품목' },
    region: '9001',
    unit: '1개',
    ...meta(source),
    latest: { date: '2026-11-27', price: 1234, status: 'TRADED', comparisonDate: null, changeAmount: null, changeRate: null },
    prices: [{ date: '2026-11-27', price: 1234, status: 'TRADED' }],
  },
  '/posts': { content: [], page: 1, size: 2, totalElements: 0, totalPages: 0 },
})

/** I-4는 BE 일회용 서버에 없으므로 404 */
function respond(path, source) {
  const body = responses(source)[path.replace(/^\/api\/v1/, '')]
  return body
    ? { status: 200, type: 'application/json', body }
    : { status: 404, type: 'application/problem+json', body: { status: 404, code: 'RESOURCE_NOT_FOUND' } }
}

const clientFor = (source) =>
  createHttpClient({
    baseUrl: '/api/v1',
    env: mockEnv(async (url) => {
      const r = respond(new URL(url, 'http://fe.invalid').pathname, source)
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': r.type } })
    }),
  })

async function explore(priceSource) {
  const scope = effectScope()
  const ex = scope.run(() => usePriceExplorer(priceSource.api, { today: TODAY, immediate: false }))
  ex.start()
  const busy = () => [ex.regions, ex.overview, ex.series, ex.prediction, ex.posts].some((s) => s.status === 'loading')
  const started = Date.now()
  do {
    await new Promise((r) => setTimeout(r, 5))
    if (Date.now() - started > 5000) throw new Error('timeout')
  } while (busy())
  scope.stop()
  return ex
}

describe('합성 소스와 실제 소스의 계약 분리', () => {
  it('합성 소스는 SYNTHETIC 응답을 받아 최신·기간 가격을 보여 준다', async () => {
    const source = createSyntheticPriceSource({ client: clientFor('SYNTHETIC') })
    assert.equal(source.kind, 'synthetic')
    const ex = await explore(source)
    assert.equal(ex.overview.status, 'success')
    assert.equal(ex.series.status, 'success')
    assert.equal(ex.overview.data.latest.source, 'SYNTHETIC')
    assert.equal(ex.prediction.status, 'error')
  })

  it('합성 소스는 KAMIS·그 밖의 source를 거부한다 (실제 자료를 합성 화면에 섞지 않음)', async () => {
    for (const wrong of ['KAMIS', 'MOCK', 'synthetic', undefined]) {
      const ex = await explore(createSyntheticPriceSource({ client: clientFor(wrong) }))
      assert.equal(ex.overview.status, 'error', String(wrong))
      assert.equal(ex.overview.error.code, 'CONTRACT_MISMATCH')
    }
  })

  it('합성 소스도 priceType·currency 검사는 유지한다', async () => {
    const api = createSyntheticPriceSource({
      client: { get: async () => ({ ...responses('SYNTHETIC')['/prices/latest'], currency: 'USD' }) },
    }).api
    await assert.rejects(api.getLatest({ region: '9001' }), (e) => e.code === 'CONTRACT_MISMATCH')
  })

  it('실제(live) 소스는 SYNTHETIC 응답을 계속 거부한다', async () => {
    const ex = await explore(createLivePriceSource({ client: clientFor('SYNTHETIC') }))
    assert.equal(ex.overview.status, 'error')
    assert.equal(ex.overview.data, null)
    assert.equal(ex.overview.error.code, 'CONTRACT_MISMATCH')
    assert.match(ex.overview.error.cause.message, /KAMIS/)
  })

  it('합성 표기에는 KAMIS 소매가·실측·수집 시각이라는 말이 없다', () => {
    const source = createSyntheticPriceSource({ client: clientFor('SYNTHETIC') })
    const latest = { ...responses('SYNTHETIC')['/prices/latest'], collectedAt: '2026-11-27T09:10:00+09:00' }
    const line = source.wording.sourceLine(latest)
    assert.equal(line, '출처: 합성 시험 데이터(SYNTHETIC) · 실제 가격 아님 · 단위: 원(KRW)')
    assert.match(source.wording.sourceLine({ ...latest, baseDate: null, items: [] }), /합성 값 없음$/)
    for (const text of [line, source.wording.price, source.wording.observed, source.wording.badge]) {
      assert.doesNotMatch(text, /KAMIS|소매|실측|수집/)
      assert.match(text, /합성/)
    }
    assert.match(source.notice, /^합성 시험 데이터/)
    assert.match(source.notice, /실제 가격도 KAMIS 자료도 아닙니다/)
    // 실제 소스는 표기를 바꾸지 않는다
    assert.equal(createLivePriceSource({ client: clientFor('KAMIS') }).wording, undefined)
    assert.match(formatSourceLine(responses('KAMIS')['/prices/latest']), /^출처: KAMIS 일별 소매가격/)
  })
})

describe('Vite 개발 서버: 합성 모드', () => {
  let backend
  let target
  const servers = []

  before(async () => {
    backend = createHttpServer((req, res) => {
      const r = respond(new URL(req.url, 'http://be.invalid').pathname, 'SYNTHETIC')
      res.writeHead(r.status, { 'content-type': r.type })
      res.end(JSON.stringify(r.body))
    })
    await new Promise((resolve) => backend.listen(0, '127.0.0.1', resolve))
    target = `http://127.0.0.1:${backend.address().port}`
  })
  after(async () => {
    for (const s of servers) await s.close()
    await new Promise((resolve) => backend.close(resolve))
  })

  async function start(vars, server = {}) {
    // 설정 함수는 createServer 안에서 비동기로 평가되므로 끝날 때까지 환경 변수를 유지한다.
    const vite = await withEnv(vars, () =>
      createServer({
        root,
        configFile: `${root}vite.config.js`,
        logLevel: 'silent',
        server: { port: 0, host: '127.0.0.1', ws: false, ...server },
      }),
    )
    servers.push(vite)
    return vite
  }

  /** 앱의 실제 선택 코드(priceSource.js)를 개발 서버의 컴파일 상수로 평가한다. */
  async function selected(vite, vars) {
    return withEnv(vars, async () => {
      const source = await (await vite.ssrLoadModule('/src/features/prices/priceSource.js')).loadPriceSource()
      // 앱 인증 세션의 BroadcastChannel이 Node 프로세스를 붙잡지 않게 닫는다.
      ;(await vite.ssrLoadModule('/src/auth/appSession.js')).authSession.dispose()
      return source
    })
  }

  it('합성 설정이 켜지면 priceSource가 합성 소스를 고르고, 프록시 너머 SYNTHETIC 응답을 받는다', async () => {
    const vars = enabledEnv(target)
    const vite = await start(vars)
    assert.equal((await selected(vite, vars)).kind, 'synthetic')

    await vite.listen()
    const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
    const ex = await explore(createSyntheticPriceSource({ client: createHttpClient({ baseUrl: `${origin}/api/v1` }) }))
    assert.equal(ex.overview.status, 'success')
    assert.equal(ex.series.status, 'success')
    assert.equal(ex.series.data.source, 'SYNTHETIC')
  })

  it('합성 설정이 없으면 같은 BE에 대해 KAMIS 전용 실제 소스를 고른다', async () => {
    const { AGRIHUNGRY_DEV_SYNTHETIC_PRICE: _off, ...vars } = enabledEnv(target)
    const vite = await start(vars)
    assert.equal((await selected(vite, vars)).kind, 'live')
  })

  it('합성 모드의 개발 서버는 로컬 밖(--host)으로 열 수 없다', async () => {
    for (const host of [true, '0.0.0.0']) {
      await assert.rejects(start(enabledEnv(target), { host }), /--host/)
    }
  })
})
