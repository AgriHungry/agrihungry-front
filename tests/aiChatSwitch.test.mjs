import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

/**
 * SCRUM-109 기능 스위치 VITE_AI_CHAT. 꺼짐(기본)에서는 /ai가 404 라우트로 풀리고 진입 요소를 그리지 않는다.
 * 라우터·근거 컴포넌트는 Vite SSR로 불러온다(브라우저 history는 최소 대역).
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// 실제 세션 모듈은 BroadcastChannel을 열어 테스트 프로세스가 끝나지 않으므로 대역을 쓴다.
const STUB = '\0test-ai-session'
const stubPlugin = {
  name: 'test-ai-session',
  enforce: 'pre',
  resolveId: (source) => (/(^@|\/src)\/auth\/appSession(\.js)?$/.test(source.replaceAll('\\', '/')) ? STUB : null),
  load: (id) => (id === STUB ? "export const authSession = { getState: () => ({ status: 'anonymous' }), subscribe: () => () => {} }" : null),
}

function stubBrowser() {
  const location = { pathname: '/', search: '', hash: '', protocol: 'http:', host: 'localhost', origin: 'http://localhost' }
  const history = { state: null, length: 1, replaceState(state) { this.state = state }, pushState(state) { this.state = state }, go() {} }
  const window = Object.assign(new EventTarget(), { location, history, scrollX: 0, scrollY: 0 })
  const document = Object.assign(new EventTarget(), { querySelector: () => null, createElement: () => ({}), createElementNS: () => ({}), title: '' })
  Object.assign(globalThis, { window, document, location, history })
  return () => {
    for (const key of ['window', 'document', 'location', 'history']) delete globalThis[key]
  }
}

async function withVite(value, run) {
  if (value === undefined) delete process.env.VITE_AI_CHAT
  else process.env.VITE_AI_CHAT = value
  const vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [stubPlugin],
  })
  try {
    await run(vite)
  } finally {
    await vite.close()
    delete process.env.VITE_AI_CHAT
  }
}

describe('VITE_AI_CHAT', () => {
  let restore
  before(() => (restore = stubBrowser()))
  after(() => restore())

  for (const [value, enabled] of [
    [undefined, false],
    ['', false],
    ['1', false],
    ['false', false],
    [' TRUE ', true],
  ]) {
    it(`${JSON.stringify(value)} → ${enabled ? '켜짐(/ai 화면)' : '꺼짐(/ai는 404)'}`, () =>
      withVite(value, async (vite) => {
        const { env } = await vite.ssrLoadModule('/src/config/env.js')
        assert.equal(env.aiChat, enabled)
        const { default: router } = await vite.ssrLoadModule('/src/router/index.js')
        assert.equal(router.resolve('/ai').name, enabled ? 'ai-chat' : 'not-found')
      }))
  }

  it('진입 버튼·패널(App)과 "이 시세 물어보기"(가격)는 env.aiChat일 때만 그린다', () => {
    assert.match(read('src/App.vue'), /const AiEntry = env\.aiChat \? defineAsyncComponent/)
    assert.match(read('src/App.vue'), /<component :is="AiEntry" v-if="AiEntry" \/>/)
    const explorer = read('src/components/price/PriceExplorer.vue')
    assert.match(explorer, /const canAsk = computed\(\(\) => env\.aiChat &&/)
    assert.match(explorer, /<button v-if="canAsk"/)
  })

  it('근거: SYNTHETIC이면 시험용 자료 표시와 priceTypeLabel, KAMIS면 표시 없음. 큰 숫자는 evidence 값', () =>
    withVite('true', async (vite) => {
      const [{ default: AiEvidence }, { createSSRApp }, { renderToString }, { createRouter, createMemoryHistory }] = await Promise.all([
        vite.ssrLoadModule('/src/components/ai/AiEvidence.vue'),
        import('vue'),
        import('vue/server-renderer'),
        import('vue-router'),
      ])
      const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
      const render = (source, priceTypeLabel) =>
        renderToString(
          createSSRApp(AiEvidence, {
            evidence: [
              { regionName: '춘천', itemName: '양파', unit: '1kg', source, priceTypeLabel, basis: '비교 설명', observedAt: '2026-12-07', price: 2300, basePrice: 2000, change: 300 },
            ],
            links: [
              { label: '춘천 양파 가격 차트 보기', route: '/prices?region=3211&item=101' },
              { label: '바깥 링크', route: 'https://evil.example' },
            ],
          }).use(router),
        )
      const synthetic = await render('SYNTHETIC', '시험용 합성 자료(실제 가격 아님)')
      assert.match(synthetic, /data-testid="ai-test-data"/)
      assert.match(synthetic, /시험용 합성 자료\(실제 가격 아님\)/)
      const kamis = await render('KAMIS', 'KAMIS 소매가')
      assert.doesNotMatch(kamis, /ai-test-data/)
      for (const text of ['2,300원', '300원 오름', '2,000원', '비교 설명', '2026.12.07', 'KAMIS 소매가']) assert.ok(kamis.includes(text), text)
      assert.match(kamis, /href="\/prices\?region=3211&amp;item=101"/)
      assert.doesNotMatch(kamis, /evil\.example/)
    }))

  it('대화는 브라우저 저장소에 두지 않는다', () => {
    for (const file of ['aiChatController.js', 'appAiChat.js', 'aiLauncher.js', 'aiApi.js']) {
      assert.doesNotMatch(read(`src/features/ai/${file}`), /localStorage|sessionStorage|indexedDB|document\.cookie/)
    }
  })

  it('문서: README·.env.example이 스위치와 기본 꺼짐을 적는다', () => {
    assert.match(read('README.md'), /\| `VITE_AI_CHAT` \| 비어 있음\(꺼짐\)/)
    assert.match(read('.env.example'), /# VITE_AI_CHAT=true/)
  })
})
