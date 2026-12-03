import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { formatSourceLine } from '../src/features/prices/priceFormat.js'

/**
 * SCRUM-47: 홈·가격 화면 표기와 관련 글 카드 회귀 테스트. 값은 전부 합성이며 실제 KAMIS 측정값이 아니다.
 */

const META = { source: 'KAMIS', priceType: 'RETAIL', currency: 'KRW' }

describe('formatSourceLine: 수집 시각이 null이어도 값이 있으면 "수집된 값 없음"이라 하지 않는다', () => {
  const prefix = '출처: KAMIS 일별 소매가격 · 단위: 원(KRW) · '

  it('수집 시각이 있으면 한국 시간으로 표시한다', () => {
    assert.equal(
      formatSourceLine({ ...META, collectedAt: '2026-11-27T00:10:00Z', baseDate: '2026-11-27', items: [{}] }),
      `${prefix}수집 2026.11.27 09:10`,
    )
  })

  it('collectedAt null + 값 있음(I-2 행, I-3 latest 또는 prices): 수집 시각 정보 없음', () => {
    for (const body of [
      { baseDate: '2026-11-27', items: [{}] },
      { latest: { date: '2026-11-27' }, prices: [] },
      { latest: null, prices: [{ date: '2026-11-27' }] },
    ]) {
      assert.equal(formatSourceLine({ ...META, collectedAt: null, ...body }), `${prefix}수집 시각 정보 없음`)
    }
  })

  it('collectedAt null + 자료 없음: 아직 수집된 값 없음', () => {
    for (const body of [{ baseDate: null, items: [] }, { latest: null, prices: [] }]) {
      assert.equal(formatSourceLine({ ...META, collectedAt: null, ...body }), `${prefix}아직 수집된 값 없음`)
    }
  })

  it('응답이 없으면 빈 문자열', () => {
    assert.equal(formatSourceLine(null), '')
  })
})

describe('PostPreviewCards: 관련 글 카드 2개와 상세 연결', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  let vite
  let render

  before(async () => {
    vite = await createServer({
      root,
      configFile: `${root}/vite.config.js`,
      logLevel: 'error',
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, ws: false },
    })
    const [{ default: PostPreviewCards }, { createSSRApp, h }, { renderToString }, { createRouter, createMemoryHistory }] =
      await Promise.all([
        vite.ssrLoadModule('/src/components/price/PostPreviewCards.vue'),
        import('vue'),
        import('vue/server-renderer'),
        import('vue-router'),
      ])
    const stub = { render: () => null }
    render = async (props) => {
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [
          { path: '/', component: stub },
          { path: '/board', name: 'board', component: stub },
          { path: '/board/posts/:postId([1-9]\\d{0,14})', name: 'post-detail', component: stub },
        ],
      })
      router.push('/')
      await router.isReady()
      const app = createSSRApp({ render: () => h(PostPreviewCards, { title: '관련 글', ...props }) })
      app.use(router)
      return renderToString(app)
    }
  })
  after(() => vite?.close())

  const post = (postId, title) => ({ postId, title, item: null, author: { nickname: '합성회원' }, createdAt: null })
  const state = (data) => ({ status: 'success', data, error: null })
  const hrefs = (html) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1])

  it('실제 API 글은 제목이 상세 화면(/board/posts/{postId})으로 연결된다', async () => {
    const html = await render({ linkDetail: true, state: state([post(101, '합성 글 A'), post(102, '합성 글 B')]) })
    assert.equal(html.match(/<li[^>]*class="post-card"/g).length, 2)
    assert.deepEqual(hrefs(html), ['/board', '/board/posts/101', '/board/posts/102'])
    assert.doesNotMatch(html, /준비 중/)
  })

  it('개발 mock 표본 글(기본값)은 없는 상세 화면으로 연결하지 않고 표본임을 알린다', async () => {
    const html = await render({ state: state([post(7010, '[표본] 합성 글')]) })
    assert.deepEqual(hrefs(html), ['/board'])
    assert.match(html, /합성 글/)
    assert.match(html, /표본 글은 상세 화면이 없습니다/)
    assert.doesNotMatch(html, /준비 중/)
  })

  it('postId가 상세 주소에 쓸 수 없는 값이면 링크 없이 제목만 보여 준다 (화면이 깨지지 않게)', async () => {
    const bad = [undefined, null, 0, -1, 1.5, '101', 1e15]
    for (const postId of bad) {
      const html = await render({ linkDetail: true, state: state([post(postId, '합성 글')]) })
      assert.deepEqual(hrefs(html), ['/board'], String(postId))
      assert.match(html, /합성 글/)
    }
  })

  it('빈 결과는 안내만 보여 준다', async () => {
    const html = await render({ linkDetail: true, state: { status: 'empty', data: [], error: null } })
    assert.match(html, /아직 글이 없습니다/)
    assert.deepEqual(hrefs(html), ['/board'])
  })
})
