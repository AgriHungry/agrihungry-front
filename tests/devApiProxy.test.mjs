import assert from 'node:assert/strict'
import { createServer as createHttpServer } from 'node:http'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import viteConfig from '../vite.config.js'
import {
  DEV_API_PROXY_CONTEXT,
  DEV_API_PROXY_PLUGIN_NAME,
  DevApiProxyConfigError,
  parseDevApiProxyTarget,
  resolveDevApiProxy,
} from '../dev-server/devApiProxy.js'
import { AUTH_MOCK_PLUGIN_NAME } from '../mock-server/viteAuthMockPlugin.js'

/**
 * SCRUM-76 개발 전용 /api 프록시.
 * - 대상 검사(스킴·loopback 호스트·origin만·계정 정보 거부, 오류에 원문 미출력)
 * - vite.config.js: 기본 꺼짐, 개발 서버에서만 server.proxy, build·preview 제외, mock과 동시 사용 거부
 * - 실제 Vite 개발 서버(임의 포트) → 가짜 로컬 BE(임의 포트): JSON·Set-Cookie·전달 헤더, 기본 꺼짐 시 SPA HTML
 * 번들 미포함은 buildIsolation.test.mjs가 확인한다. 실제 BE 인증 엔드포인트와의 연동은 확인하지 않는다(BE 미구현).
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const ENV_KEYS = ['VITE_USE_MOCK', 'VITE_API_BASE_URL', 'AGRIHUNGRY_DEV_API_PROXY_TARGET']

/** 명시한 값만 쓰고 나머지 키는 빈 문자열로 덮어 로컬 .env 값이 섞이지 않게 한다(셸 환경 변수가 .env보다 우선). */
async function withEnv(vars, fn) {
  const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))
  for (const k of ENV_KEYS) process.env[k] = vars[k] ?? ''
  try {
    return await fn()
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

describe('parseDevApiProxyTarget', () => {
  it('비어 있으면 null (기본 꺼짐)', () => {
    for (const v of [undefined, null, '', '   ']) assert.equal(parseDevApiProxyTarget(v), null)
  })

  it('loopback http/https origin만 허용하고 origin으로 정규화한다', () => {
    assert.equal(parseDevApiProxyTarget('http://localhost:8080'), 'http://localhost:8080')
    assert.equal(parseDevApiProxyTarget(' http://localhost:8080/ '), 'http://localhost:8080')
    assert.equal(parseDevApiProxyTarget('http://LOCALHOST:8080'), 'http://localhost:8080')
    assert.equal(parseDevApiProxyTarget('http://127.0.0.1:8080'), 'http://127.0.0.1:8080')
    assert.equal(parseDevApiProxyTarget('http://127.1:8080'), 'http://127.0.0.1:8080')
    assert.equal(parseDevApiProxyTarget('http://[::1]:8080'), 'http://[::1]:8080')
    assert.equal(parseDevApiProxyTarget('https://localhost:8443'), 'https://localhost:8443')
  })

  const rejects = (value, pattern) =>
    assert.throws(
      () => parseDevApiProxyTarget(value),
      (err) => err instanceof DevApiProxyConfigError && pattern.test(err.message),
    )

  it('http/https 이외 스킴을 거부한다', () => {
    for (const v of ['ftp://localhost:21', 'file:///etc/passwd', 'javascript:alert(1)', 'ws://localhost:8080']) {
      rejects(v, /http 또는 https/)
    }
  })

  it('loopback이 아닌 호스트를 거부한다', () => {
    for (const v of [
      'http://example.com',
      'https://api.example.com',
      'http://192.168.0.10:8080',
      'http://0.0.0.0:8080',
      'http://localhost.example.com:8080',
      'http://128.0.0.1:8080',
    ]) {
      rejects(v, /로컬 BE/)
    }
  })

  it('경로·query·fragment가 있으면 거부한다', () => {
    for (const v of ['http://localhost:8080/api', 'http://localhost:8080/?a=1', 'http://localhost:8080/#x']) {
      rejects(v, /origin만/)
    }
  })

  it('URL이 아니면 거부한다', () => {
    for (const v of ['localhost:8080', '8080', 'http://']) rejects(v, /URL 형식|http 또는 https/)
  })

  it('계정 정보를 거부하고 오류 메시지에 비밀값을 남기지 않는다', () => {
    for (const v of ['http://admin:s3cr3t-pw@localhost:8080', 'http://s3cr3t-pw@localhost:8080', 'http://:s3cr3t-pw@example.com']) {
      assert.throws(
        () => parseDevApiProxyTarget(v),
        (err) => {
          assert.ok(err instanceof DevApiProxyConfigError)
          assert.match(err.message, /계정 정보/)
          assert.ok(!err.message.includes('s3cr3t-pw'), err.message)
          return true
        },
      )
    }
    // URL 파싱 실패여도 원문을 출력하지 않는다.
    assert.throws(
      () => parseDevApiProxyTarget('http://user:s3cr3t-pw@[bad'),
      (err) => !err.message.includes('s3cr3t-pw'),
    )
  })
})

describe('resolveDevApiProxy', () => {
  const base = { isDevServer: true, useMock: false, apiBaseUrl: '/api/v1', rawTarget: 'http://localhost:8080' }

  it('개발 서버가 아니면 값이 잘못돼도 읽지 않고 null', () => {
    assert.equal(resolveDevApiProxy({ ...base, isDevServer: false }), null)
    assert.equal(resolveDevApiProxy({ ...base, isDevServer: false, rawTarget: 'http://user:pw@example.com' }), null)
    assert.equal(resolveDevApiProxy({ ...base, isDevServer: false, useMock: true }), null)
  })

  it('대상이 없으면 mock 설정과 관계없이 null', () => {
    assert.equal(resolveDevApiProxy({ ...base, rawTarget: '' }), null)
    assert.equal(resolveDevApiProxy({ ...base, rawTarget: '', useMock: true }), null)
  })

  it('/api 경로만 대상 origin으로 전달하는 설정을 만든다 (Host 유지, X-Forwarded-*)', () => {
    const resolved = resolveDevApiProxy(base)
    assert.equal(resolved.target, 'http://localhost:8080')
    assert.deepEqual(Object.keys(resolved.proxy), [DEV_API_PROXY_CONTEXT])
    const opts = resolved.proxy[DEV_API_PROXY_CONTEXT]
    assert.equal(opts.target, 'http://localhost:8080')
    assert.equal(opts.changeOrigin, false)
    assert.equal(opts.xfwd, true)
    assert.equal(opts.ws, false)
    const match = new RegExp(DEV_API_PROXY_CONTEXT)
    for (const p of ['/api', '/api/', '/api/v1/prices?page=1', '/api?x=1']) assert.ok(match.test(p), p)
    for (const p of ['/', '/apiary', '/prices', '/dev/api-pages', '/__mock-auth/state', '/x/api/v1']) {
      assert.ok(!match.test(p), p)
    }
  })

  it('mock과 동시에 켜면 두 해결 방법을 알려 주며 거부한다', () => {
    assert.throws(
      () => resolveDevApiProxy({ ...base, useMock: true }),
      (err) =>
        err instanceof DevApiProxyConfigError &&
        /VITE_USE_MOCK=true와 AGRIHUNGRY_DEV_API_PROXY_TARGET를 함께 켤 수 없습니다/.test(err.message) &&
        /VITE_USE_MOCK=false/.test(err.message),
    )
  })

  it('VITE_API_BASE_URL이 절대 URL이거나 /api 밖이면 거부한다', () => {
    for (const apiBaseUrl of ['http://localhost:8080/api/v1', '//localhost:8080/api/v1']) {
      assert.throws(() => resolveDevApiProxy({ ...base, apiBaseUrl }), /절대 URL/)
    }
    for (const apiBaseUrl of ['/custom/api', '/apiv1']) {
      assert.throws(() => resolveDevApiProxy({ ...base, apiBaseUrl }), /\/api 아래가 아니어서/)
    }
    assert.ok(resolveDevApiProxy({ ...base, apiBaseUrl: '/api/v2' }))
  })
})

describe('vite.config.js 개발 프록시 연결 조건', () => {
  const resolve = (env, command, { isPreview = false, mode = 'development' } = {}) =>
    withEnv(env, () => viteConfig({ command, mode, isPreview }))
  const names = (config) => (config.plugins ?? []).flat().map((p) => p?.name)
  const target = 'http://127.0.0.1:18080'

  it('기본(대상 없음): server.proxy·프록시 플러그인 없음, 기존 mock 연결 유지', async () => {
    const off = await resolve({ VITE_USE_MOCK: 'false' }, 'serve')
    assert.equal(off.server?.proxy, undefined)
    assert.ok(!names(off).includes(DEV_API_PROXY_PLUGIN_NAME))
    const mock = await resolve({ VITE_USE_MOCK: 'true' }, 'serve')
    assert.equal(mock.server?.proxy, undefined)
    assert.ok(names(mock).includes(AUTH_MOCK_PLUGIN_NAME))
  })

  it('개발 서버 + 대상 + mock off: server.proxy와 플러그인 연결', async () => {
    const on = await resolve({ VITE_USE_MOCK: 'false', AGRIHUNGRY_DEV_API_PROXY_TARGET: target }, 'serve')
    assert.equal(on.server.proxy[DEV_API_PROXY_CONTEXT].target, target)
    assert.ok(names(on).includes(DEV_API_PROXY_PLUGIN_NAME))
    assert.ok(!names(on).includes(AUTH_MOCK_PLUGIN_NAME))
  })

  it('build·preview에는 대상이 있어도(mock과 동시여도) 프록시가 없다', async () => {
    for (const useMock of ['false', 'true']) {
      const env = { VITE_USE_MOCK: useMock, AGRIHUNGRY_DEV_API_PROXY_TARGET: target }
      for (const [command, opts] of [
        ['build', {}],
        ['build', { mode: 'production' }],
        ['serve', { isPreview: true }],
      ]) {
        const config = await resolve(env, command, opts)
        assert.equal(config.server, undefined, `${command} ${JSON.stringify(opts)}`)
        assert.equal(config.preview, undefined)
        assert.ok(!names(config).includes(DEV_API_PROXY_PLUGIN_NAME))
        assert.ok(!JSON.stringify(config.define).includes('18080'))
      }
    }
  })

  it('개발 서버 + 대상 + mock on: 설정 단계에서 거부', async () => {
    await assert.rejects(
      resolve({ VITE_USE_MOCK: 'true', AGRIHUNGRY_DEV_API_PROXY_TARGET: target }, 'serve'),
      DevApiProxyConfigError,
    )
  })

  it('개발 서버 + 잘못된 대상: 설정 단계에서 거부', async () => {
    await assert.rejects(
      resolve({ VITE_USE_MOCK: 'false', AGRIHUNGRY_DEV_API_PROXY_TARGET: 'https://api.example.com' }, 'serve'),
      /로컬 BE/,
    )
  })
})

describe('실제 Vite 개발 서버 → 가짜 로컬 BE', () => {
  /** @type {{ method: string, url: string, headers: import('node:http').IncomingHttpHeaders, body: string }[]} */
  const seen = []
  let backend
  let backendOrigin
  const servers = []

  before(async () => {
    backend = createHttpServer((req, res) => {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') })
        if (req.method === 'POST' && req.url === '/api/v1/auth/refresh') {
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Set-Cookie': 'agrihungry_refresh=fake-rotated-value; HttpOnly; SameSite=Lax; Path=/api/v1/auth',
          })
          return res.end(JSON.stringify({ accessToken: 'fake-access', tokenType: 'Bearer', expiresIn: 900 }))
        }
        if (req.method === 'GET' && req.url === '/api/v1/prices?page=1') {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          return res.end(JSON.stringify({ content: [], page: 1, size: 20, totalElements: 0, totalPages: 0 }))
        }
        res.writeHead(404, { 'Content-Type': 'application/problem+json' })
        res.end(JSON.stringify({ status: 404, code: 'FAKE_BE_NOT_FOUND', instance: req.url }))
      })
    })
    await new Promise((r) => backend.listen(0, '127.0.0.1', r))
    backendOrigin = `http://127.0.0.1:${backend.address().port}`
  })

  after(async () => {
    for (const s of servers) await s.close()
    await new Promise((r) => backend.close(r))
  })

  async function startVite(env) {
    // 설정 함수는 createServer 안에서 비동기로 평가되므로 끝날 때까지 환경 변수를 유지한다.
    const server = await withEnv(env, () =>
      createServer({
        root,
        configFile: `${root}vite.config.js`,
        logLevel: 'silent',
        server: { port: 0, host: '127.0.0.1', strictPort: false, ws: false },
      }),
    )
    servers.push(server)
    await server.listen()
    return `http://127.0.0.1:${server.httpServer.address().port}`
  }

  it('프록시 on: /api 요청이 가짜 BE의 JSON·Set-Cookie를 그대로 돌려주고, Host·쿠키·본문을 전달한다', async () => {
    const origin = await startVite({ VITE_USE_MOCK: 'false', AGRIHUNGRY_DEV_API_PROXY_TARGET: backendOrigin })
    const host = new URL(origin).host
    const before = seen.length

    const refresh = await fetch(`${origin}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: 'agrihungry_refresh=fake-old-value' },
      body: '{}',
    })
    assert.equal(refresh.status, 200)
    assert.match(refresh.headers.get('content-type'), /^application\/json/)
    assert.deepEqual(await refresh.json(), { accessToken: 'fake-access', tokenType: 'Bearer', expiresIn: 900 })
    assert.deepEqual(refresh.headers.getSetCookie(), [
      'agrihungry_refresh=fake-rotated-value; HttpOnly; SameSite=Lax; Path=/api/v1/auth',
    ])

    const got = seen[before]
    assert.equal(got.method, 'POST')
    assert.equal(got.url, '/api/v1/auth/refresh')
    assert.equal(got.body, '{}')
    assert.equal(got.headers['content-type'], 'application/json')
    assert.equal(got.headers.cookie, 'agrihungry_refresh=fake-old-value')
    assert.equal(got.headers.origin, origin)
    assert.equal(got.headers.host, host, 'changeOrigin:false → BE가 받는 Host는 FE origin')
    assert.equal(got.headers['x-forwarded-host'], host)
    assert.equal(got.headers['x-forwarded-proto'], 'http')

    const prices = await fetch(`${origin}/api/v1/prices?page=1`)
    assert.equal(prices.status, 200)
    assert.match(prices.headers.get('content-type'), /^application\/json/)
    assert.equal((await prices.json()).page, 1)

    const missing = await fetch(`${origin}/api/v1/unknown`)
    assert.equal(missing.status, 404)
    assert.match(missing.headers.get('content-type'), /^application\/problem\+json/)
    assert.equal((await missing.json()).code, 'FAKE_BE_NOT_FOUND')

    // /api 밖은 Vite가 처리하고 BE로 가지 않는다.
    const countBefore = seen.length
    for (const path of ['/', '/prices', '/apiary']) {
      const res = await fetch(`${origin}${path}`)
      assert.equal(res.status, 200, path)
      assert.match(res.headers.get('content-type'), /text\/html/, path)
      await res.text()
    }
    assert.equal(seen.length, countBefore, '/api 밖 요청은 BE에 전달되지 않는다')

    // 개발 mock 경로는 열리지 않는다 (mock off).
    const mockState = await fetch(`${origin}/__mock-auth/state`)
    assert.ok(!/application\/json/.test(mockState.headers.get('content-type') ?? ''))
    await mockState.text()
  })

  it('프록시 on + BE 꺼짐: SPA HTML 대신 502를 돌려준다', async () => {
    const closed = createHttpServer()
    await new Promise((r) => closed.listen(0, '127.0.0.1', r))
    const deadOrigin = `http://127.0.0.1:${closed.address().port}`
    await new Promise((r) => closed.close(r))
    const origin = await startVite({ VITE_USE_MOCK: 'false', AGRIHUNGRY_DEV_API_PROXY_TARGET: deadOrigin })
    const res = await fetch(`${origin}/api/v1/prices?page=1`)
    assert.equal(res.status, 502)
    assert.ok(!/text\/html/.test(res.headers.get('content-type') ?? ''))
    await res.text()
  })

  it('기본(프록시 off, mock off): /api/v1 요청은 SPA HTML이고 BE에 가지 않는다 (기존 동작)', async () => {
    const origin = await startVite({ VITE_USE_MOCK: 'false' })
    const before = seen.length
    const res = await fetch(`${origin}/api/v1/prices?page=1`)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type'), /text\/html/)
    await res.text()
    assert.equal(seen.length, before)
  })

  it('mock on(프록시 off): 인증 mock이 그대로 응답하고 BE에 가지 않는다', async () => {
    const origin = await startVite({ VITE_USE_MOCK: 'true' })
    const before = seen.length
    const res = await fetch(`${origin}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mock-farmer@example.test', password: 'mock-pass-1234' }),
    })
    assert.equal(res.status, 200)
    assert.equal((await res.json()).tokenType, 'Bearer')
    assert.match(res.headers.getSetCookie().join('\n'), /agrihungry_mock_refresh=/)
    assert.equal(seen.length, before)
  })

  it('mock on + 프록시 대상: 개발 서버가 시작되지 않는다', async () => {
    const before = seen.length
    await assert.rejects(
      withEnv({ VITE_USE_MOCK: 'true', AGRIHUNGRY_DEV_API_PROXY_TARGET: backendOrigin }, () =>
        createServer({
          root,
          configFile: `${root}vite.config.js`,
          logLevel: 'silent',
          server: { port: 0, host: '127.0.0.1', ws: false },
        }),
      ),
      /VITE_USE_MOCK=true와 AGRIHUNGRY_DEV_API_PROXY_TARGET를 함께 켤 수 없습니다/,
    )
    assert.equal(seen.length, before)
  })
})
