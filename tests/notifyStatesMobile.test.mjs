import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

/**
 * SCRUM-104: 알림 목록과 공통 상태 화면의 시안 v2 모바일 모양(E1~E6). 값은 전부 합성이다.
 * 실제 SFC를 SSR로 그리고, 폭에 따른 모양은 CSS 원문을 확인한다. 실제 화면은 브라우저로 따로 확인한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const css = read('src/styles/base.css')
const mobile = css.split('@media (max-width: 767px) {').slice(1).map((s) => s.slice(0, s.indexOf('\n}'))).join('\n')

const STUBS = {
  auth: `export const useAuthStore = () => globalThis.__notify.auth`,
  notification: `export const useNotificationStore = () => globalThis.__notify.store`,
  appSession: `export const authSession = { getState: () => ({ status: 'anonymous', busy: null, notice: null }), subscribe: () => () => {} }`,
}

let vite
let createSSRApp
let h
let renderToString
let createRouter
let createMemoryHistory
let ApiError

before(async () => {
  vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [
      {
        name: 'test-notify-stubs',
        enforce: 'pre',
        resolveId: (source) => {
          const name = source.replaceAll('\\', '/').match(/\/(?:stores\/(auth|notification)|auth\/(appSession))(?:\.js)?$/)
          return name ? `\0stub:${name[1] ?? name[2]}` : null
        },
        load: (id) => (id.startsWith('\0stub:') ? STUBS[id.slice('\0stub:'.length)] : null),
      },
    ],
  })
  ;({ createSSRApp, h } = await import('vue'))
  ;({ renderToString } = await import('vue/server-renderer'))
  ;({ createRouter, createMemoryHistory } = await import('vue-router'))
  ;({ ApiError } = await vite.ssrLoadModule('/src/api/ApiError.js'))
})
after(() => vite?.close())

async function render(file, props, slots) {
  const { default: Component } = await vite.ssrLoadModule(`/src/${file}`)
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', name: 'login', component: { render: () => null } }] })
  await router.push('/')
  const html = await renderToString(createSSRApp({ render: () => h(Component, props, slots) }).use(router))
  return html.replace(/<!--.*?-->/g, '')
}
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

const item = (id, read) => ({
  notificationId: id,
  type: 'COMMENT',
  actor: null,
  target: { type: 'POST', postId: 1, commentId: 2 },
  message: `합성 알림 ${id}`,
  read,
  createdAt: '2026-12-01T00:00:00Z',
})

async function renderNotifications(items, extra = {}) {
  globalThis.__notify = {
    auth: { status: 'authenticated', busy: null, notice: null },
    store: {
      active: true,
      unread: { count: items.filter((i) => !i.read).length },
      readAllState: { status: 'idle', error: null },
      hasUnreadLoaded: items.some((i) => !i.read),
      listStatus: 'success',
      moreStatus: 'idle',
      listError: null,
      hasMore: false,
      items,
      pendingIds: new Set(),
      itemErrors: new Map(),
      feedback: '',
      ...extra,
    },
  }
  return render('views/notifications/NotificationsView.vue')
}

describe('알림 카드 (E1)', () => {
  it('읽지 않은 알림은 색뿐 아니라 "읽지 않음" 글자가 종류·내용과 함께 읽힌다', async () => {
    const html = await renderNotifications([item(1, false), item(2, true)])
    const cards = [...html.matchAll(/<li[^>]*class="[^"]*notification-item[^"]*"[\s\S]*?<\/li>/g)].map((m) => m[0])
    assert.equal(cards.length, 2)
    const [unread, done] = cards
    assert.match(unread, /class="[^"]*is-unread/)
    assert.match(text(unread), /^댓글 읽지 않음 합성 알림 1 /)
    assert.match(done, /class="notification-item"/)
    assert.match(text(done), /^댓글 읽음 합성 알림 2 /)
    // 상태 글자는 접근성 트리에 남는다: 카드 안에서 숨기거나 이름을 덮어쓰지 않는다
    assert.doesNotMatch(unread, /aria-hidden|aria-label=/)
    // 이동·읽음 버튼의 접근성 이름에는 어느 알림인지가 들어간다 (SCRUM-105부터 대상이 있으면 "보기"가 앞에 온다)
    const buttons = [...unread.matchAll(/<button[\s\S]*?<\/button>/g)].map((m) => text(m[0]))
    assert.deepEqual(buttons, ['보기 : 합성 알림 1', '읽음 표시 : 합성 알림 1'])
    assert.doesNotMatch(unread, /준비 중/)
    // 점은 장식(대체 글자 없음)이고 글자를 대신하지 않는다
    assert.match(read('src/views/notifications/NotificationsView.vue'), /\.notification-state--unread::before \{\s*content: '\\25CF\\00a0';\s*content: '\\25CF\\00a0' \/ '';/)
  })

  it('더 불러오는 동안에도 같은 버튼 자리를 두고 뼈대·불러오는 상자로 바꾸지 않는다 (SCRUM-134)', async () => {
    const html = await renderNotifications([item(1, false)], { hasMore: false, moreStatus: 'loading' })
    assert.match(html, /<button type="button" class="button button--secondary" data-testid="load-more" aria-disabled="true" aria-busy="true"[^>]*>\s*불러오는 중…/)
    assert.doesNotMatch(html, /data-state="loading"/)
    assert.match(html, /data-notification-id="1"/)
  })

  it('계약에 없는 보관 기간 문구는 두지 않고, 끝 안내와 "모두 읽음"은 그대로다', async () => {
    const body = text(await renderNotifications([item(1, false)]))
    assert.match(body, /알림 모두 읽음 /)
    assert.match(body, /모든 알림을 확인했습니다\./)
    assert.doesNotMatch(body, /30일|보관/)
  })
})

describe('공통 상태 부품의 구조', () => {
  it('불러오는 중: 알림 방식은 그대로이고 뼈대는 읽지 않는다', async () => {
    const html = await render('components/common/LoadingState.vue', { message: '합성 불러오는 중' })
    assert.match(html, /role="status" aria-live="polite" aria-busy="true" data-state="loading"/)
    assert.match(html, /<div class="skeleton" aria-hidden="true">/)
    assert.equal(html.match(/class="skeleton-card"/g).length, 3)
    assert.equal(text(html), '합성 불러오는 중')
  })

  it('움직임 줄이기 설정에서는 뼈대가 움직이지 않는다', () => {
    const on = css.indexOf('animation: skeleton-pulse')
    const off = css.search(/@media \(prefers-reduced-motion: reduce\) \{\s*\.skeleton-line \{\s*animation: none;/)
    assert.ok(on > 0 && off > on, '끄는 규칙이 켜는 규칙 뒤에 있어야 한다')
    assert.equal(css.match(/animation: skeleton-pulse/g).length, 1)
  })

  it('검색 결과 없음만 "?" 표시이고 그 밖의 빈 상태는 아니다', async () => {
    const props = { status: 'empty', emptyTitle: '합성 빈 상태' }
    assert.match(await render('components/common/AsyncContent.vue', { ...props, emptySearch: true }), /class="state state--empty state--search"/)
    assert.doesNotMatch(await render('components/common/AsyncContent.vue', props), /state--search/)
    assert.match(css, /\.state--search::before \{\s*content: '\?';\s*content: '\?' \/ '';/)
    assert.match(read('src/views/board/BoardView.vue'), /:empty-search="Boolean\(emptyDescription\)"/)
  })

  it('이동만 할 수 있는 오류는 채운 버튼 하나, 다시 시도할 수 있는 오류는 새로 고침 표시와 "다시 시도"', async () => {
    const of = (status) => render('components/common/ApiErrorState.vue', { error: new ApiError({ kind: 'http', status }) })
    for (const [status, kind, label] of [[404, 'notFound', '홈으로 이동'], [403, 'forbidden', '홈으로 이동'], [401, 'unauthorized', '로그인으로 이동']]) {
      const html = await of(status)
      assert.match(html, new RegExp(`data-error-kind="${kind}"`))
      assert.doesNotMatch(html, /state--retry|<button/)
      assert.match(html, new RegExp(`class="(?:router-link-[a-z-]+ )*button"[^>]*>\\s*${label}\\s*</a>`))
    }
    const retry = await of(503)
    assert.match(retry, /class="state state--error state--retry" role="alert"/)
    assert.match(retry, /<button type="button" class="button">\s*다시 시도\s*<\/button>/)
    assert.match(css, /\.state--retry::before \{\s*content: '\\21BB';\s*content: '\\21BB' \/ '';/)
  })

  it('767px 이하: 빈 상태·권한 없음은 카드 없이, 카드 안의 작은 오류 상자보다 약한 선택자로 적용한다', () => {
    assert.match(mobile, /\.state--empty:not\(\.state--login\) \{\s*background: none;\s*border: 0;/)
    assert.match(mobile, /:where\(\.api-error\[data-error-kind='forbidden'\]\) > \.state \{/)
  })

  it('로그인 유도 상태는 같은 모양(아이콘 없음)을 쓴다', () => {
    for (const file of ['views/notifications/NotificationsView.vue', 'views/profile/ProfileView.vue', 'views/profile/PasswordChangeView.vue', 'views/profile/WithdrawalView.vue']) {
      assert.match(read(`src/${file}`), /state--login/, file)
    }
    assert.match(css, /\.state--login::before,\s*:where\(\.api-error\[data-error-kind='unauthorized'\]\) > \.state::before \{\s*display: none;/)
  })

  it('없는 주소 화면에는 숫자 코드를 쓰지 않는다', () => {
    assert.doesNotMatch(read('src/views/NotFoundView.vue'), /404/)
  })
})

describe('프로필 글 목록의 페이지 이동', () => {
  it('767px 이하에서 게시판처럼 줄바꿈하지 않는다', () => {
    // v5.1: 게시판과 같은 PostPager(꺾쇠 · "n / m")라 긴 버튼 글자가 없어 줄이 바뀌지 않는다 (SCRUM-134)
    assert.match(read('src/components/profile/ProfilePostList.vue'), /<PostPager /)
    assert.match(css, /\.post-pager \{[^}]*display: flex;/)
  })
})
