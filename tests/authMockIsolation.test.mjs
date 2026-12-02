import assert from 'node:assert/strict'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import viteConfig from '../vite.config.js'
import { AUTH_MOCK_PLUGIN_NAME } from '../mock-server/viteAuthMockPlugin.js'

/**
 * SCRUM-23 개발 인증 mock 격리.
 * - vite.config.js: 개발 서버 + VITE_USE_MOCK=true에서만 인증 mock 플러그인을 넣는다 (build·preview·mock off 제외).
 * - 실제 Vite 개발 서버를 mock on/off로 띄워 /api/v1/auth/*, /__mock-auth 응답 여부를 확인한다.
 * 번들 미포함은 buildIsolation.test.mjs의 check:build가 확인한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))

function withEnv(vars, fn) {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]))
  Object.assign(process.env, vars)
  try {
    return fn()
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

const pluginNames = (env) =>
  (env.config.plugins ?? []).flat().map((p) => p?.name)

function resolveConfig(command, { useMock, isPreview = false, mode = 'development' }) {
  return withEnv({ VITE_USE_MOCK: useMock }, () => ({ config: viteConfig({ command, mode, isPreview }) }))
}

describe('vite.config.js 인증 mock 연결 조건', () => {
  it('개발 서버 + VITE_USE_MOCK=true에서만 연결된다', () => {
    assert.ok(pluginNames(resolveConfig('serve', { useMock: 'true' })).includes(AUTH_MOCK_PLUGIN_NAME))
    assert.ok(!pluginNames(resolveConfig('serve', { useMock: 'false' })).includes(AUTH_MOCK_PLUGIN_NAME))
    assert.ok(!pluginNames(resolveConfig('serve', { useMock: 'true', isPreview: true })).includes(AUTH_MOCK_PLUGIN_NAME))
    assert.ok(!pluginNames(resolveConfig('build', { useMock: 'true' })).includes(AUTH_MOCK_PLUGIN_NAME))
    assert.ok(!pluginNames(resolveConfig('build', { useMock: 'true', mode: 'production' })).includes(AUTH_MOCK_PLUGIN_NAME))
  })
})

describe('Vite 개발 서버의 인증 mock 미들웨어', () => {
  const servers = []
  after(async () => {
    for (const s of servers) await s.close()
  })

  async function start(useMock) {
    // 설정 함수는 createServer 안에서 비동기로 평가되므로 끝날 때까지 환경 변수를 유지한다.
    const saved = process.env.VITE_USE_MOCK
    process.env.VITE_USE_MOCK = useMock
    let server
    try {
      server = await createServer({
        root,
        configFile: `${root}vite.config.js`,
        logLevel: 'silent',
        server: { port: 0, host: '127.0.0.1', ws: false },
      })
    } finally {
      if (saved === undefined) delete process.env.VITE_USE_MOCK
      else process.env.VITE_USE_MOCK = saved
    }
    servers.push(server)
    await server.listen()
    const { port } = server.httpServer.address()
    return `http://127.0.0.1:${port}`
  }

  const login = (origin) =>
    fetch(`${origin}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mock-farmer@example.test', password: 'mock-pass-1234' }),
    })

  it('mock on: 가짜 계정 로그인 200 + HttpOnly refresh 쿠키, 조작 경로 응답', async () => {
    const origin = await start('true')
    const res = await login(origin)
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.tokenType, 'Bearer')
    const cookie = res.headers.getSetCookie().join('\n')
    assert.match(cookie, /HttpOnly/)
    assert.match(cookie, /SameSite=Lax/)
    assert.match(cookie, /Path=\/api\/v1\/auth/)
    const state = await fetch(`${origin}/__mock-auth/state`)
    assert.equal(state.status, 200)
    assert.ok(!JSON.stringify(await state.json()).includes(body.accessToken), '상태 응답에 토큰이 없어야 한다')
  })

  it('mock off: 인증 mock 경로가 열리지 않는다', async () => {
    const origin = await start('false')
    const res = await login(origin)
    assert.notEqual(res.status, 200)
    assert.equal(res.headers.getSetCookie().length, 0)
    const state = await fetch(`${origin}/__mock-auth/state`)
    assert.ok(!/application\/json/.test(state.headers.get('content-type') ?? ''), 'mock 상태 JSON이 없어야 한다')
  })
})
