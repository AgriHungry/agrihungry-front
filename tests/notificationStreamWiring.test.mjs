import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { createServer } from 'vite'

/**
 * SCRUM-74 앱 연결(appNotifications.js)의 SSE 켜고 끄는 설정. Vite SSR로 실제 env.js를 읽고,
 * '@/auth/appSession'만 로그인 상태의 대역으로 바꿔 어떤 요청이 나가는지 본다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const STUB = '\0test-authenticated-session'
const stubSource = `
export const calls = []
const state = { status: 'authenticated', busy: null, expiresAt: 1 }
export const authSession = { getState: () => state, subscribe: () => () => {} }
// 나가는 요청의 URL만 기록하고, 응답이 오지 않는 어댑터로 바꾼다.
export function authInterceptors(instance) {
  instance.interceptors.request.use(
    (config) => {
      calls.push(String(config.url))
      config.adapter = () => new Promise(() => {})
      return config
    },
    undefined,
    { synchronous: true },
  )
}
`

async function requestedUrls(vars) {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]))
  Object.assign(process.env, vars)
  let vite
  try {
    vite = await createServer({
      root,
      configFile: `${root}/vite.config.js`,
      logLevel: 'silent',
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [
        {
          name: 'test-authenticated-session',
          enforce: 'pre',
          resolveId: (source) => (/(^@|\/src)\/auth\/appSession(\.js)?$/.test(source.replaceAll('\\', '/')) ? STUB : null),
          load: (id) => (id === STUB ? stubSource : null),
        },
      ],
    })
    // SCRUM-90: 알림 상태는 Pinia 저장소가 한 번 만든다(같은 연결 의존성 createAppNotificationDeps).
    const pinia = createPinia()
    setActivePinia(pinia)
    const { useNotificationStore } = await vite.ssrLoadModule('/src/stores/notification.js')
    useNotificationStore(pinia)
    const { calls } = await vite.ssrLoadModule('@/auth/appSession')
    const urls = [...calls]
    disposePinia(pinia)
    return urls
  } finally {
    await vite?.close()
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

describe('알림 SSE 설정 경계', () => {
  const base = { VITE_USE_MOCK: 'false', VITE_API_BASE_URL: '/api/v1', VITE_NOTIFICATION_STREAM: '' }
  const streams = (urls) => urls.filter((u) => u.endsWith('/notifications/stream'))

  it('기본값: 로그인 상태면 N-5에 연결한다', async () => {
    const urls = await requestedUrls(base)
    assert.deepEqual(streams(urls), ['/api/v1/notifications/stream'])
  })

  it('VITE_NOTIFICATION_STREAM=off: 연결하지 않고 N-2만 부른다', async () => {
    const urls = await requestedUrls({ ...base, VITE_NOTIFICATION_STREAM: 'off' })
    assert.deepEqual(urls, ['/api/v1/notifications/unread-count'])
  })

  it('개발 mock 모드: 연결하지 않고 N-2만 부른다', async () => {
    const urls = await requestedUrls({ ...base, VITE_USE_MOCK: 'true' })
    assert.deepEqual(urls, ['/api/v1/notifications/unread-count'])
  })
})
