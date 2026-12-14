/** SCRUM-136: 전 화면을 다시 재고 고친 곳 (오류 카드의 목록 링크, 좁은 폭 규칙, 버튼 굵기). */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const css = read('src/styles/base.css')

let vite
before(async () => {
  vite = await createServer({ root, configFile: `${root}/vite.config.js`, logLevel: 'silent', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false } })
})
after(async () => {
  await vite?.close()
})

async function renderError(status, props = {}) {
  const [{ createSSRApp, h }, { renderToString }, { createRouter, createMemoryHistory }, { default: View }, { ApiError }] = await Promise.all([
    import('vue'),
    import('vue/server-renderer'),
    import('vue-router'),
    vite.ssrLoadModule('/src/components/common/ApiErrorState.vue'),
    vite.ssrLoadModule('/src/api/ApiError.js'),
  ])
  const blank = { render: () => null }
  const router = createRouter({ history: createMemoryHistory(), routes: ['/', '/login', '/board'].map((path) => ({ path, component: blank })) })
  await router.push('/')
  const error = new ApiError({ status, code: 'X', message: 'x' })
  const html = await renderToString(createSSRApp({ render: () => h(View, { error, ...props }) }).use(router))
  return [...html.matchAll(/<(a|button)\b([^>]*)>([\s\S]*?)<\/\1>/g)].map(([, tag, attrs, body]) => ({
    tag,
    href: /href="([^"]*)"/.exec(attrs)?.[1],
    secondary: attrs.includes('button--secondary'),
    text: body.replace(/<[^>]*>/g, '').trim(),
  }))
}

describe('오류 카드 안의 "게시판 목록으로"', () => {
  const back = { to: '/board', label: '게시판 목록으로' }

  it('찾을 수 없는 글은 카드 안 주 버튼 하나다 (홈 이동을 대신한다)', async () => {
    const actions = await renderError(404, { back })
    assert.deepEqual(actions, [{ tag: 'a', href: '/board', secondary: false, text: '게시판 목록으로' }])
  })

  it('다시 시도할 수 있는 오류는 "다시 시도" 옆에 보조 버튼으로 둔다', async () => {
    const actions = await renderError(503, { back })
    assert.deepEqual(actions.map((a) => [a.text, a.secondary]), [['다시 시도', false], ['게시판 목록으로', true]])
  })

  it('로그인이 필요한 오류는 로그인 안내를 바꾸지 않는다', async () => {
    const actions = await renderError(401, { back })
    assert.ok(actions.some((a) => a.href === '/login'), JSON.stringify(actions))
    assert.ok(!actions.some((a) => a.href === '/board'))
  })

  it('back을 주지 않는 화면은 그대로다', async () => {
    assert.equal((await renderError(404)).at(0).href, '/')
  })

  it('글 상세는 카드 밖에 버튼을 따로 두지 않는다', () => {
    const view = read('src/views/board/PostDetailView.vue')
    assert.doesNotMatch(view, /post-detail__return/)
    assert.match(view, /:error-back="\{ to: listTo, label: '게시판 목록으로' \}"/)
  })
})

describe('좁은 폭과 버튼 모양', () => {
  it('일별 가격 표와 차트 머리는 카드 폭을 기준으로 배치를 바꾼다', () => {
    assert.match(css, /container: chart-card \/ inline-size;/)
    assert.match(css, /@container chart-card \(min-width: 620px\)/)
    assert.match(css, /container: price-table \/ inline-size;/)
    assert.match(css, /@container price-table \(max-width: 519px\)/)
  })

  it('.button의 font 줄임 속성이 굵기를 지우지 않고, 테두리 버튼은 500이다', () => {
    const button = css.match(/\n\.button \{[^}]*\}/)[0]
    assert.ok(button.indexOf('font: inherit') < button.indexOf('font-weight: 700'))
    assert.match(css.match(/\n\.button--secondary \{[^}]*\}/)[0], /font-weight: 500/)
  })
})

describe('768~1199px에서 눌리던 곳', () => {
  it('관찰 작물 카드가 좁으면 가격 두 칸 아래에 변동 줄을 둔다', () => {
    const watch = read('src/styles/watch.css')
    assert.match(watch, /container: watch-item \/ inline-size;/)
    assert.match(watch, /@container watch-item \(max-width: 379px\) \{\s*\.watch-actual \{[^}]*grid-template-areas:\s*'prices'\s*'line'\s*'message';/)
  })

  it('홈 챌린지 줄은 칸 사이를 띄운다', () => {
    assert.match(read('src/styles/challenge.css'), /@media \(min-width: 768px\) and \(max-width: 1199px\) \{\s*\.ch-home \.ch-home__item \{\s*column-gap: 24px;/)
  })
})

describe('프로필의 "팔로잉" 버튼', () => {
  it('테두리 버튼은 시안처럼 500이다', () => {
    assert.match(css, /\.profile-summary \.follow-control \.button\.button--secondary \{\s*font-weight: 500;/)
  })
})

describe('목록 카드의 "검색 결과 없음"', () => {
  it('비어 있는 버튼 줄은 자리를 차지하지 않는다', () => {
    assert.match(css, /\.state--empty \.state-actions:empty \{\s*display: none;/)
  })
})
