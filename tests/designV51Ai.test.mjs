/**
 * SCRUM-134 AI 도우미 화면(v5.1): 시세 질문·사진 코칭 두 칸. 실제 AiChat.vue를 Vite SSR로 그린다.
 * 인증 저장소·앱 세션·앱 대화 객체는 대역이다: 진짜 앱 세션은 BroadcastChannel을 열어 프로세스가 끝나지 않는다. 요청은 하지 않는다.
 */
import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
let vite
let createSSRApp
let renderToString
let createRouter
let createMemoryHistory
let AiChat
let aiChat

const STUBS = {
  auth: "export const useAuthStore = () => ({ status: 'authenticated', loginUnconfirmed: false })",
  appSession: 'export const appSession = { getState: () => ({ status: "authenticated" }), subscribe: () => () => {} }',
  appAiChat: `export const aiChat = {
  state: { entries: [], busy: false, usage: { status: 'idle', data: null }, announcement: '' },
  refreshUsage() {},
}`,
}

before(async () => {
  vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [
      {
        name: 'test-ai-auth-stub',
        enforce: 'pre',
        resolveId: (source) => {
          const name = source.replaceAll('\\', '/').match(/\/(?:stores\/(auth)|auth\/(appSession)|features\/ai\/(appAiChat))(?:\.js)?$/)
          return name ? `\0stub:${name[1] ?? name[2] ?? name[3]}` : null
        },
        load: (id) => (id.startsWith('\0stub:') ? STUBS[id.slice('\0stub:'.length)] : null),
      },
    ],
  })
  ;({ createSSRApp } = await import('vue'))
  ;({ renderToString } = await import('vue/server-renderer'))
  ;({ createRouter, createMemoryHistory } = await import('vue-router'))
  ;({ aiChat } = await vite.ssrLoadModule('/src/features/ai/appAiChat.js'))
  ;({ default: AiChat } = await vite.ssrLoadModule('/src/components/ai/AiChat.vue'))
})
after(() => vite?.close())
beforeEach(() => aiChat.state.entries.splice(0))

async function render(variant = 'page') {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
  await router.push('/ai')
  const html = await renderToString(createSSRApp(AiChat, { variant }).use(router))
  return html.replace(/<!--.*?-->/g, '')
}
const chatEntry = { id: 1, type: 'chat', question: '합성 질문', status: 'cancelled' }
const photoEntry = { id: 2, type: 'photo', previewUrl: null, status: 'cancelled' }
const entriesShown = (html) =>
  [...html.matchAll(/<li class="ai-entry"([^>]*)>/g)].map((m) => !/display:\s*none/.test(m[1]))

describe('AI 도우미의 두 칸 (v5.1)', () => {
  it('처음에는 시세 질문 칸이다: 예시 질문과 입력 칸이 있고 사진 올리기 버튼은 없다', async () => {
    const html = await render()
    assert.match(html, /aria-pressed="true"[^>]*>\s*시세 질문/)
    assert.match(html, /class="ai-example"/)
    assert.match(html, /class="ai-input"/)
    assert.doesNotMatch(html, /ai-composer__photo/)
    assert.match(html, />AI 답변은 참고용이에요\. 언제 팔지 권하지 않아요\./)
  })

  it('마지막이 사진이면 사진 코칭 칸이다: 사진 올리기 버튼만 있고 시세 대화는 숨겨 둔다', async () => {
    aiChat.state.entries.push({ ...chatEntry }, { ...photoEntry })
    const html = await render()
    assert.match(html, /aria-pressed="true"[^>]*>\s*사진 코칭/)
    assert.match(html, /ai-composer__photo/)
    assert.doesNotMatch(html, /class="ai-input"|class="ai-example"/)
    assert.deepEqual(entriesShown(html), [false, true])
  })

  it('안내 문구는 화면에서는 본문에, PC 패널에서는 입력 줄 위에 한 번만 있다', async () => {
    for (const variant of ['page', 'panel']) {
      const html = await render(variant)
      assert.equal(html.match(/class="ai-disclaimer"/g).length, 1, variant)
      assert.equal(/<form[\s\S]*class="ai-disclaimer"/.test(html), variant === 'panel', variant)
    }
  })

  it('첫 진입 외에는 화면을 바꿔 끼우지 않는다: 기다리는 중에도 예시·입력 줄의 자리가 남는다', async () => {
    aiChat.state.entries.push({ ...chatEntry, status: 'loading' })
    const html = await render()
    assert.match(html, /data-testid="ai-waiting"/)
    assert.match(html, /class="ai-example"/)
    assert.match(html, /class="ai-input"/)
    assert.doesNotMatch(html, /data-state="loading"/)
  })
})
