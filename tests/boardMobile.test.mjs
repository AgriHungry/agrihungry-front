import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'
import { writeButtonStop } from '../src/composables/useWriteButtonStop.js'

/**
 * SCRUM-100: 게시판의 시안 v2 모바일 배치(C1~C5). 값은 전부 합성이다.
 * 실제 SFC를 DOM 없는 렌더러에 그린다. 폭에 따른 보임·숨김은 CSS 원문을 확인하고,
 * 실제 위치·모달 동작(inert, ::backdrop)은 브라우저로 따로 확인한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const rules = (query) => read('src/styles/base.css').split(`@media (${query}) {`).slice(1).map((s) => s.slice(0, s.indexOf('\n}'))).join('\n')

/* ---- 데이터 소스·세션 대역 ---- */
const STUBS = {
  postSource: `
    export const loadPostSource = async () => globalThis.__board.source
    export const setPostFlash = (message) => (globalThis.__board.flash = message)
    export const takePostFlash = () => {
      const message = globalThis.__board.pending
      globalThis.__board.pending = null
      return message
    }
  `,
  profileSource: `export const loadProfileSource = async () => ({ kind: 'mock', api: globalThis.__board.profile })`,
  appSession: `
    export const authSession = {
      getState: () => ({ status: globalThis.__board.auth, busy: null, notice: null }),
      subscribe: () => () => {},
    }
  `,
}

/* ---- 기록용 DOM ---- */
const matches = (node, selector) => {
  const [, tag, name, attr, value] = selector.match(/^([a-z0-9]*)(?:\.([\w-]+))?(?:\[([\w-]+)="([^"]*)"\])?$/)
  if (tag && node.tag !== tag) return false
  if (name && !String(node.props.class ?? '').split(' ').includes(name)) return false
  return !attr || String(node.props[attr]) === value
}
const findAll = (node, check) => [...(check(node) ? [node] : []), ...node.children.flatMap((child) => findAll(child, check))]
const textOf = (node) => (node.tag === '#comment' ? '' : node.text + node.children.map(textOf).join(''))
const squash = (node) => textOf(node).replace(/\s+/g, ' ').trim()

function element(tag) {
  const node = {
    __v_skip: true,
    tag,
    props: {},
    children: [],
    parent: null,
    text: '',
    open: false,
    options: [],
    multiple: false,
    value: '',
    get isConnected() {
      let at = node
      while (at.parent) at = at.parent
      return at.tag === 'root'
    },
    addEventListener() {},
    removeEventListener() {},
    focus: () => (globalThis.document.activeElement = node),
    contains: (other) => findAll(node, (n) => n === other).length > 0,
    showModal: () => (node.open = true),
    close: () => (node.open = false),
    scrollIntoView() {},
    getRootNode: () => globalThis.document, // v-model 갱신이 쓴다
    querySelectorAll: (selector) => node.children.flatMap((child) => findAll(child, (n) => matches(n, selector))),
    querySelector: (selector) => node.querySelectorAll(selector)[0] ?? null,
  }
  return node
}
const detach = (child) => {
  const siblings = child.parent?.children
  if (siblings) siblings.splice(siblings.indexOf(child), 1)
  child.parent = null
}
const nodeOps = {
  createElement: element,
  createText: (text) => ({ ...element('#text'), text }),
  createComment: () => element('#comment'),
  insert(child, parent, anchor = null) {
    detach(child)
    child.parent = parent
    const at = anchor ? parent.children.indexOf(anchor) : -1
    parent.children.splice(at === -1 ? parent.children.length : at, 0, child)
  },
  remove: detach,
  patchProp: (el, key, _prev, next) => (el.props[key] = next),
  setText: (node, text) => (node.text = text),
  setElementText(el, text) {
    el.children = []
    el.text = text
  },
  parentNode: (node) => node.parent,
  nextSibling: (node) => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
}

let vite
let Vue
let ApiError
let components
let cleanup = []

/** SSR로 불러온 SFC에 클라이언트 렌더 함수를 붙인다. */
async function clientComponent(rel) {
  const [{ compile }, { parse }, { default: Component }] = await Promise.all([
    import('@vue/compiler-dom'),
    import('@vue/compiler-sfc'),
    vite.ssrLoadModule(`/${rel}`),
  ])
  const { code } = compile(parse(read(rel)).descriptor.template.content, { mode: 'function', hoistStatic: false })
  const compiled = new Function('Vue', code)(Vue)
  const render = (ctx, cache) => {
    const lookup = (key) =>
      key.startsWith('$') ? ctx : key in ctx.$.setupState ? ctx.$.setupState : key in ctx.$props ? ctx.$props : null
    const scope = new Proxy({}, {
      has: (_, key) => typeof key === 'string' && lookup(key) !== null,
      get: (_, key) => (typeof key === 'string' ? lookup(key)?.[key] : undefined),
      set: (_, key, value) => ((ctx.$.setupState[key] = value), true),
    })
    return compiled(scope, cache)
  }
  return { ...Component, ssrRender: undefined, render }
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
        name: 'test-board-stubs',
        enforce: 'pre',
        resolveId: (source) => {
          const name = source.replaceAll('\\', '/').match(/\/(postSource|profileSource|appSession)(\.js)?$/)?.[1]
          return name ? `\0stub:${name}` : null
        },
        load: (id) => (id.startsWith('\0stub:') ? STUBS[id.slice('\0stub:'.length)] : null),
      },
    ],
  })
  Vue = await import('vue')
  ;({ ApiError } = await vite.ssrLoadModule('/src/api/ApiError.js'))
  const files = {
    ApiErrorState: 'src/components/common/ApiErrorState.vue',
    AsyncContent: 'src/components/common/AsyncContent.vue',
    ConfirmDialog: 'src/components/common/ConfirmDialog.vue',
    EmptyState: 'src/components/common/EmptyState.vue',
    ErrorState: 'src/components/common/ErrorState.vue',
    LoadingState: 'src/components/common/LoadingState.vue',
    PostComments: 'src/components/board/PostComments.vue',
    PostManageSheet: 'src/components/board/PostManageSheet.vue',
    PostPhotoViewer: 'src/components/board/PostPhotoViewer.vue',
    PostPhotoLightbox: 'src/components/board/PostPhotoLightbox.vue',
    PostRows: 'src/components/board/PostRows.vue',
    PostPager: 'src/components/board/PostPager.vue',
    SkeletonBlock: 'src/components/common/SkeletonBlock.vue',
    UiIcon: 'src/components/common/UiIcon.vue',
    PostImageAttachments: 'src/components/board/PostImageAttachments.vue',
    CommentField: 'src/components/board/CommentField.vue',
    PostFormView: 'src/views/board/PostFormView.vue',
    FollowButton: 'src/components/profile/FollowButton.vue',
    BoardView: 'src/views/board/BoardView.vue',
    SearchView: 'src/views/search/SearchView.vue',
    PostDetailView: 'src/views/board/PostDetailView.vue',
  }
  components = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([name, rel]) => [name, await clientComponent(rel)])))
})
after(() => vite?.close())
afterEach(() => {
  for (const done of cleanup) done()
  cleanup = []
  delete globalThis.document
  delete globalThis.window
  delete globalThis.matchMedia
  delete globalThis.__board
  delete globalThis.localStorage
})

/* ---- 합성 데이터 ---- */
const AUTHOR = { memberId: 7, nickname: '합성회원', profileImageUrl: null, withdrawn: false, isFollowing: false }
const detail = (over = {}) => ({
  postId: 11,
  category: 'PEST',
  item: { itemId: 1, name: '품목하나' },
  title: '합성 글',
  content: '합성 본문',
  images: [],
  author: AUTHOR,
  viewCount: 34,
  likeCount: 5,
  commentCount: 1,
  edited: false,
  createdAt: '2026-11-27T00:00:00Z',
  updatedAt: null,
  isLiked: false,
  isMine: false,
  canDelete: false,
  prevPost: null,
  nextPost: null,
  ...over,
})
const MINE = { isMine: true, canDelete: true }
const comment = (over = {}) => ({
  commentId: 31,
  author: AUTHOR,
  content: '합성 댓글',
  mentions: [],
  createdAt: '2026-11-27T01:00:00Z',
  updatedAt: null,
  edited: false,
  deleted: false,
  canEdit: false,
  canDelete: true,
  ...over,
})
const images = (n) => Array.from({ length: n }, (_, i) => ({ imageId: i + 1, url: `/img-${i + 1}.jpg` }))

async function settle() {
  for (let i = 0; i < 8; i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
    await Vue.nextTick()
  }
}

async function mount(name, { url = '/board', props, auth = 'authenticated', narrow = true, api = {}, returning = false, realField = false, pending = null } = {}) {
  const { createRouter, createMemoryHistory } = await import('vue-router')
  const host = element('root')
  const body = element('body')
  globalThis.document = {
    activeElement: body,
    body,
    documentElement: { style: { overflow: '' } },
    getElementById: (id) => findAll(host, (n) => n.props.id === id)[0] ?? null,
    querySelector: () => null,
  }
  globalThis.window = Object.assign(new EventTarget(), { location: { origin: 'https://app.test' } })
  const media = new Set()
  globalThis.matchMedia = (query) => ({
    matches: narrow ? query === '(max-width: 767px)' : query === '(min-width: 768px)',
    addEventListener: (_, fn) => media.add({ query, fn }),
    removeEventListener: (_, fn) => media.forEach((m) => m.fn === fn && media.delete(m)),
  })
  const calls = { remove: [], deleteComment: [], follow: [], unfollow: [] }
  globalThis.__board = {
    auth,
    pending,
    profile: {
      follow: async (id) => calls.follow.push(id),
      unfollow: async (id) => calls.unfollow.push(id),
    },
    source: {
      kind: 'mock',
      notice: null,
      api: {
        get: async () => detail(),
        getItems: async () => [],
        list: async () => ({ content: [], page: 1, size: 20, totalElements: 0, totalPages: 0 }),
        listComments: async () => ({ content: [comment()], page: 1, size: 20, totalElements: 1, totalPages: 1 }),
        remove: async (id) => calls.remove.push(id),
        deleteComment: async (postId, commentId) => calls.deleteComment.push([postId, commentId]),
        ...api,
      },
    },
  }
  const blank = { render: () => null }
  // 작성·수정 화면은 이탈 가드(onBeforeRouteLeave)가 걸리도록 RouterView 안에 라우트 컴포넌트로 그린다.
  const routed = name === 'PostFormView'
  const formPage = routed ? components.PostFormView : blank
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/board', name: 'board', component: blank },
      { path: '/board/new', name: 'post-new', component: formPage },
      { path: '/board/posts/:postId', name: 'post-detail', component: blank },
      { path: '/board/posts/:postId/edit', name: 'post-edit', component: formPage },
      { path: '/members/:memberId', name: 'member-profile', component: blank },
      { path: '/login', name: 'login', component: blank },
      { path: '/notifications', name: 'notifications', component: blank },
      { path: '/search', name: 'search', component: blank },
      { path: '/', name: 'home', component: blank },
    ],
  })
  if (routed) await router.push('/board') // 브라우저 뒤로 가기로 돌아갈 곳
  await router.push(url)
  if (returning) router.options.history.state.forward = '/board/posts/1'
  const { RouterView } = await import('vue-router')
  const app = Vue.createRenderer(nodeOps).createApp({ render: () => Vue.h(routed ? RouterView : components[name], props) })
  const pinia = createPinia()
  app.use(pinia).use(router)
  for (const [key, component] of Object.entries(components)) app.component(key, component)
  // 언급 자동완성이 있는 입력 칸은 이 검사와 무관하다. 버튼 슬롯만 그린다.
  if (!realField) app.component('CommentField', {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    setup(_, { emit, expose, slots }) {
      expose({ focus() {}, closeMentions() {}, type: (value) => emit('update:modelValue', value) })
      return () => Vue.h('div', { class: 'comment-field', type: (value) => emit('update:modelValue', value) }, slots.action?.())
    },
  })
  app.provide(Symbol.for('v-scx'), {})
  const errors = []
  app.config.errorHandler = (error) => errors.push(error)
  app.mount(host)
  let mounted = true
  const unmount = () => {
    if (!mounted) return
    mounted = false
    app.unmount()
  }
  cleanup.push(() => {
    unmount()
    disposePinia(pinia)
  })
  await settle()
  assert.deepEqual(errors, [])

  const all = (selector) => host.querySelectorAll(selector)
  const one = (selector) => host.querySelector(selector)
  const fire = async (node, handler, extra = {}) => {
    const event = { target: node, currentTarget: node, defaultPrevented: false, preventDefault() { event.defaultPrevented = true }, stopPropagation() {}, ...extra }
    for (const fn of [node.props[handler]].flat()) fn(event)
    await settle()
    return event
  }
  const click = async (node) => {
    node.focus()
    await fire(node, 'onClick', { button: 0 })
  }
  const button = (label, within = host) => within.querySelectorAll('button').find((n) => squash(n) === label) ?? null
  return { host, errors, calls, router, unmount, media, all, one, fire, click, button, focused: () => globalThis.document.activeElement }
}

const openDetail = (over, options = {}) =>
  mount('PostDetailView', {
    url: '/board/posts/11?category=PEST&page=2',
    ...options,
    api: { get: async () => detail(over), ...options.api },
  })

describe('저장 결과 안내는 저장한 글에만 보인다', () => {
  const posts = {
    11: detail({ title: '저장한 글', prevPost: { postId: 10, title: '이전 합성 글' } }),
    10: detail({ postId: 10, title: '이전 합성 글', nextPost: { postId: 11, title: '저장한 글' } }),
  }
  for (const message of ['게시글을 등록했습니다.', '게시글을 수정했습니다.']) {
    it(`"${message}"는 도착한 글에 보이고, 다른 글로 가면(돌아와도) 사라진다`, async () => {
      const view = await openDetail({}, { pending: message, api: { get: async (id) => posts[id] } })
      const notice = () => view.one('p.notice--result')
      assert.equal(squash(notice()), message)
      await view.router.push('/board/posts/10?category=PEST&page=2')
      await settle()
      assert.equal(squash(view.one('h1.page-title')), '이전 합성 글')
      assert.ok(notice() === null, `안내가 남아 있다: ${message}`)
      await view.router.push('/board/posts/11?category=PEST&page=2')
      await settle()
      assert.ok(notice() === null, `안내가 남아 있다: ${message}`)
    })
  }
})

describe('게시판 목록의 삭제 안내는 도착한 첫 목록에만 보인다', () => {
  for (const [label, to] of [
    ['분류를', '/board?category=PEST'],
    ['품목을', '/board?itemId=1'],
    ['정렬을', '/board?sort=viewCount%2Cdesc'],
    ['쪽을', '/board?page=2'],
  ]) {
    it(`${label} 바꾸면 사라지고, 되돌려도 다시 보이지 않는다`, async () => {
      const view = await mount('BoardView', { pending: '게시글을 삭제했습니다.' })
      const notice = () => view.one('p.notice--result')
      assert.equal(squash(notice()), '게시글을 삭제했습니다.')
      await view.router.push(to)
      await settle()
      assert.ok(notice() === null, '안내가 남아 있다')
      await view.router.push('/board')
      await settle()
      assert.ok(notice() === null, '안내가 남아 있다')
    })
  }
})

describe('내 글 관리 시트 (C3)', () => {
  const open = async (over = MINE) => {
    const view = await openDetail(over)
    const manage = view.button('내 글 관리')
    assert.ok(view.one('dialog') === null)
    await view.click(manage)
    return { view, manage, dialog: view.one('dialog') }
  }

  it('본인 글에서만 "내 글 관리"가 있다 (남의 글, 삭제만 가능한 남의 글에는 없다)', async () => {
    for (const over of [{}, { canDelete: true }]) {
      const view = await openDetail(over)
      assert.equal(view.button('내 글 관리'), null, JSON.stringify(over))
    }
    const view = await openDetail(MINE)
    assert.equal(view.button('내 글 관리').props['aria-haspopup'], 'dialog')
  })

  it('남의 글을 지울 수만 있으면 "글 관리" 시트에 삭제만 있다 (SCRUM-132: ⋮ 하나가 화면 안 버튼을 대신한다)', async () => {
    const view = await openDetail({ canDelete: true })
    await view.click(view.button('글 관리'))
    const dialog = view.one('dialog')
    assert.equal(squash(dialog.querySelector('h2')), '게시글 관리')
    assert.equal(dialog.querySelector('a.post-sheet__option'), null)
    assert.ok(view.button('게시글 삭제하기', dialog))
  })

  it('이름 있는 모달 대화상자로 열려 첫 항목에 초점을 두고 뒤 스크롤을 잠근다', async () => {
    const { view, dialog } = await open()
    assert.equal(dialog.open, true, 'showModal')
    assert.equal(dialog.props.role, 'dialog')
    assert.equal(dialog.props['aria-modal'], 'true')
    assert.equal(dialog.props['aria-labelledby'], dialog.querySelector('h2').props.id)
    assert.equal(squash(dialog.querySelector('h2')), '내 게시글 관리')
    const edit = dialog.querySelector('a.post-sheet__option')
    assert.equal(squash(edit), '게시글 수정하기')
    assert.equal(edit.props.href, '/board/posts/11/edit?category=PEST&page=2')
    assert.ok(view.button('게시글 삭제하기', dialog))
    assert.ok(view.button('닫기', dialog))
    assert.ok(view.focused() === edit)
    assert.equal(globalThis.document.documentElement.style.overflow, 'hidden')
  })

  it('Tab은 처음과 끝을 이어 시트 안에 머문다', async () => {
    const { view, dialog } = await open()
    const first = dialog.querySelector('a.post-sheet__option')
    const last = view.button('닫기', dialog)
    const tab = (target, shiftKey = false) => view.fire(dialog, 'onKeydown', { key: 'Tab', target, shiftKey })
    assert.equal((await tab(last)).defaultPrevented, true)
    assert.ok(view.focused() === first)
    assert.equal((await tab(first, true)).defaultPrevented, true)
    assert.ok(view.focused() === last)
  })

  it('"닫기"·Esc(cancel 포함)·바깥 누름으로 닫히고, 닫히면 "내 글 관리"로 초점이 돌아온다', async () => {
    const ways = {
      닫기: (view, dialog) => view.click(view.button('닫기', dialog)),
      Esc: (view, dialog) => view.fire(dialog, 'onKeydown', { key: 'Escape' }),
      cancel: (view, dialog) => view.fire(dialog, 'onCancel'),
      바깥: (view, dialog) => view.fire(dialog, 'onClick'),
    }
    for (const [name, close] of Object.entries(ways)) {
      const { view, manage, dialog } = await open()
      await close(view, dialog)
      assert.ok(view.one('dialog') === null, name)
      assert.equal(dialog.open, false, name)
      assert.ok(view.focused() === manage, name)
      assert.equal(globalThis.document.documentElement.style.overflow, '', name)
      assert.deepEqual(view.calls.remove, [], name)
    }
  })
})

describe('삭제 확인 창 (C5): 게시글', () => {
  it('다른 글을 읽는 동안 남아 보이는 앞 글에서는 삭제를 확인할 수 없다', async () => {
    const view = await openDetail(MINE, { api: { get: (id) => (id === 11 ? Promise.resolve(detail(MINE)) : new Promise(() => {})) } })
    await view.router.push('/board/posts/10')
    await settle()
    await view.click(view.button('내 글 관리'))
    await view.click(view.button('게시글 삭제하기'))
    assert.equal(view.all('dialog').length, 0)
    assert.deepEqual(view.calls.remove, [])
  })
  const ask = async (options) => {
    const view = await openDetail(MINE, options)
    const manage = view.button('내 글 관리')
    await view.click(manage)
    await view.click(view.button('게시글 삭제하기'))
    const dialogs = view.all('dialog')
    assert.equal(dialogs.length, 1, '시트는 닫히고 확인 창만 남는다')
    return { view, manage, dialog: dialogs[0] }
  }

  it('alertdialog가 제목·설명을 갖고 기본 초점은 "취소"다', async () => {
    const { view, dialog } = await ask()
    assert.equal(dialog.open, true)
    assert.equal(dialog.props.role, 'alertdialog')
    assert.equal(dialog.props['aria-labelledby'], dialog.querySelector('h2').props.id)
    assert.equal(squash(dialog.querySelector('h2')), '이 게시글을 삭제할까요?')
    assert.match(squash(dialog.querySelector('p')), /되돌릴 수 없어요/)
    assert.deepEqual(dialog.querySelectorAll('button').map(squash), ['취소', '삭제하기'])
    assert.ok(view.focused() === view.button('취소', dialog))
    assert.equal(globalThis.document.documentElement.style.overflow, 'hidden')
    assert.deepEqual(view.calls.remove, [])
  })

  it('취소·Esc·바깥 누름은 삭제 요청 없이 닫고 연 버튼으로 초점을 돌린다', async () => {
    const ways = {
      취소: (view, dialog) => view.click(view.button('취소', dialog)),
      Esc: (view, dialog) => view.fire(dialog, 'onKeydown', { key: 'Escape' }),
      바깥: (view, dialog) => view.fire(dialog, 'onClick'),
    }
    for (const [name, close] of Object.entries(ways)) {
      const { view, manage, dialog } = await ask()
      await close(view, dialog)
      assert.ok(view.one('dialog') === null, name)
      assert.ok(view.focused() === manage, name)
      assert.deepEqual(view.calls.remove, [], name)
    }
  })

  it('확인하면 요청은 1번이고(연달아 눌러도), 요청 중에는 취소도 받지 않으며, 끝나면 목록 필터를 유지해 돌아간다', async () => {
    const requests = []
    let finish
    const { view, dialog } = await ask({
      api: { remove: (id) => new Promise((resolve) => ((finish = resolve), requests.push(id))) },
    })
    const confirm = view.button('삭제하기', dialog)
    await view.click(confirm)
    await view.click(confirm)
    assert.deepEqual(requests, [11])
    assert.equal(squash(confirm), '삭제 중…')
    assert.equal(confirm.props['aria-disabled'], 'true')
    await view.click(view.button('취소', dialog))
    await view.fire(dialog, 'onKeydown', { key: 'Escape' })
    assert.ok(view.one('dialog') === dialog)
    finish()
    await settle()
    assert.deepEqual(requests, [11])
    assert.equal(view.router.currentRoute.value.fullPath, '/board?category=PEST&page=2')
    assert.equal(globalThis.__board.flash, '게시글을 삭제했습니다.')
  })

  it('실패하면 창을 닫고 오류를 보이며 연 버튼으로 초점을 돌린다', async () => {
    const error = new ApiError({ kind: 'http', status: 403, code: 'AUTH_FORBIDDEN', problem: true })
    const { view, manage, dialog } = await ask({ api: { remove: async () => Promise.reject(error) } })
    await view.click(view.button('삭제하기', dialog))
    assert.ok(view.one('dialog') === null)
    assert.ok(view.one('.post-action-error'))
    assert.ok(view.focused() === manage)
  })

  it('768px 이상에서는 본문 카드의 ⋮이 같은 시트와 확인 창을 열고, 취소하면 그 버튼으로 초점이 돌아온다', async () => {
    const view = await openDetail(MINE, { narrow: false })
    const more = view.one('.post-article__more')
    await view.click(more)
    await view.click(view.button('게시글 삭제하기'))
    await view.click(view.button('취소', view.one('dialog')))
    assert.ok(view.focused() === more)
    assert.deepEqual(view.calls.remove, [])
  })
})

describe('삭제 확인 창 (C5): 댓글', () => {
  const open = async () => {
    const calls = []
    const api = {
      listComments: async () => ({ content: [comment()], page: 1, size: 20, totalElements: 1, totalPages: 1 }),
      deleteComment: async (postId, commentId) => calls.push([postId, commentId]),
    }
    const view = await mount('PostComments', { props: { api, postId: 11, commentCount: 1, authenticated: true } })
    const trigger = view.button('삭제')
    await view.click(trigger)
    return { view, calls, trigger, dialog: view.one('dialog') }
  }

  it('같은 확인 창을 쓰고 기본 초점은 "취소"다. 취소하면 삭제 요청이 없다', async () => {
    const { view, calls, dialog } = await open()
    assert.equal(dialog.props.role, 'alertdialog')
    assert.equal(squash(dialog.querySelector('h2')), '이 댓글을 삭제할까요?')
    assert.ok(view.focused() === view.button('취소', dialog))
    await view.click(view.button('취소', dialog))
    assert.ok(view.one('dialog') === null)
    assert.deepEqual(calls, [])
  })

  it('확인하면 그 댓글의 삭제 요청이 1번 나가고 창이 닫힌다', async () => {
    const { view, calls, dialog } = await open()
    await view.click(view.button('삭제하기', dialog))
    assert.deepEqual(calls, [[11, 31]])
    assert.ok(view.one('dialog') === null)
  })

  it('목록 위·아래 어느 자리에서도 댓글 등록이 요청 1번으로 끝난다(작성 칸 ref가 유지된다)', async () => {
    for (const narrow of [true, false]) {
      const created = []
      const api = {
        listComments: async () => ({ content: [], page: 1, size: 20, totalElements: 0, totalPages: 0 }),
        createComment: async (postId, body) => created.push([postId, body.content]),
      }
      const view = await mount('PostComments', { narrow, props: { api, postId: 11, commentCount: 0, authenticated: true } })
      view.one('.comment-field').props.type('합성 댓글')
      await settle()
      await view.fire(view.one('form.post-comment-create'), 'onSubmit')
      assert.deepEqual(created, [[11, '합성 댓글']], `narrow=${narrow}`)
      assert.deepEqual(view.errors, [])
    }
  })

  it('작성 칸은 어느 폭에서나 목록 위다 (SCRUM-132, v5.1)', async () => {
    const api = { listComments: async () => ({ content: [comment()], page: 1, size: 20, totalElements: 1, totalPages: 1 }) }
    const order = async (narrow) => {
      const view = await mount('PostComments', { narrow, props: { api, postId: 11, commentCount: 1, authenticated: true } })
      return findAll(view.host, (n) => matches(n, '.post-comments__list') || matches(n, '.post-comments__write')).map((n) => n.props.class)
    }
    assert.deepEqual(await order(true), ['post-comments__write', 'post-comments__list'])
    assert.deepEqual(await order(false), ['post-comments__write', 'post-comments__list'])
  })
})

describe('살아 있는 댓글이 없을 때 (SCRUM-174)', () => {
  const gone = (id) => comment({ commentId: id, deleted: true, author: null, content: null, canDelete: false })
  const listing = (content, totalPages = 1) => ({ content, page: 1, size: 20, totalElements: content.length, totalPages })
  const show = async (content, commentCount, totalPages) => {
    const api = { listComments: async () => listing(content, totalPages) }
    return mount('PostComments', { props: { api, postId: 11, commentCount, authenticated: true } })
  }

  it('삭제 자리뿐이고 댓글 수가 0이면 자리 줄과 쪽 이동 대신 빈 상태를 보인다', async () => {
    const view = await show([gone(31), gone(32)], 0, 2)
    assert.equal(squash(view.one('.post-comments__empty')), '아직 댓글이 없습니다.')
    assert.ok(view.one('.post-comment-list') === null)
    assert.ok(view.one('.board-pager') === null)
  })

  it('살아 있는 댓글이 있으면 삭제 자리는 그대로다. 다른 쪽에 있어 이 쪽이 삭제 자리뿐이어도 같다', async () => {
    for (const content of [[gone(31), comment({ commentId: 32 })], [gone(31)]]) {
      const view = await show(content, 1, 2)
      assert.ok(view.one('.post-comments__empty') === null)
      assert.match(squash(view.one('.post-comment-list')), /삭제된 댓글입니다\./)
      assert.ok(view.one('.board-pager'))
    }
  })

  it('마지막 댓글을 지운 직후에도 빈 상태이고 결과 안내가 남는다', async () => {
    let deleted = false
    const view = await mount('PostDetailView', {
      url: '/board/posts/11',
      api: {
        get: async () => detail({ commentCount: deleted ? 0 : 1 }),
        listComments: async () => listing([deleted ? gone(31) : comment()]),
        deleteComment: async () => (deleted = true),
      },
    })
    await view.click(view.button('삭제'))
    await view.click(view.button('삭제하기', view.one('dialog')))
    assert.equal(squash(view.one('.post-comments__head')), '댓글 0')
    assert.equal(squash(view.one('.post-comments__empty')), '아직 댓글이 없습니다.')
    assert.ok(view.one('.post-comment-list') === null)
    assert.match(squash(view.one('.post-comments')), /댓글을 삭제했습니다\./)
  })
})

describe('로그인 링크와 범위를 벗어난 쪽 (SCRUM-174)', () => {
  it('비로그인 "로그인하고 좋아요"와 댓글 칸의 "로그인"은 보던 글 주소(쿼리 포함)를 넘긴다', async () => {
    const url = '/board/posts/11?category=PEST&page=2'
    const view = await mount('PostDetailView', { url, auth: 'anonymous' })
    const hrefs = view
      .all('a')
      .map((n) => n.props.href)
      .filter((href) => href?.startsWith('/login'))
    assert.equal(hrefs.length, 2, hrefs.join(' '))
    for (const href of hrefs) assert.equal(new URL(href, 'http://app.test').searchParams.get('redirect'), url)
  })

  it('마지막 쪽보다 큰 번호면 쪽 이동 줄을 그리지 않고 "마지막 페이지로 이동"만 둔다', async () => {
    const api = { list: async () => ({ content: [], page: 99, size: 10, totalElements: 41, totalPages: 5 }) }
    for (const narrow of [true, false]) {
      const view = await mount('BoardView', { url: '/board?page=99', narrow, api })
      assert.ok(view.one('.post-pager') === null)
      assert.ok(view.button('마지막 페이지로 이동'))
      assert.doesNotMatch(squash(view.host), /99 \/ 5/)
    }
  })
})

describe('첨부 사진 이전·다음 (C2)', () => {
  const state = (view) => ({
    count: squash(view.one('.post-photos__count')),
    shown: view.all('li').map((li, i) => (matches(li, '.is-off') ? null : i + 1)).filter(Boolean),
    prev: view.one('.post-photos__prev')?.props['aria-disabled'] ?? null,
    next: view.one('.post-photos__next')?.props['aria-disabled'] ?? null,
  })

  it('사진이 1장이면 이전·다음 버튼이 없고, 사진은 크게 보기 버튼이다', async () => {
    const view = await mount('PostPhotoViewer', { props: { images: images(1) } })
    assert.deepEqual(view.all('button').map((n) => n.props.class), ['post-photos__open'])
    assert.equal(squash(view.one('.post-photos__count')), '첨부 사진 1 / 1')
  })

  it('한 장씩 넘기고, 처음과 끝에서는 돌아가지 않고 멈춘다(버튼은 초점을 잃지 않게 aria-disabled)', async () => {
    const view = await mount('PostPhotoViewer', { props: { images: images(3) } })
    const prev = view.one('.post-photos__prev')
    const next = view.one('.post-photos__next')
    assert.deepEqual(state(view), { count: '첨부 사진 1 / 3', shown: [1], prev: 'true', next: null })
    await view.click(prev)
    assert.equal(state(view).count, '첨부 사진 1 / 3')
    await view.click(next)
    assert.deepEqual(state(view), { count: '첨부 사진 2 / 3', shown: [2], prev: null, next: null })
    await view.click(next)
    await view.click(next)
    assert.deepEqual(state(view), { count: '첨부 사진 3 / 3', shown: [3], prev: null, next: 'true' })
    assert.equal(next.props.disabled, undefined)
    assert.ok(view.focused() === next)
    await view.click(prev)
    assert.equal(state(view).count, '첨부 사진 2 / 3')
  })

  it('768px 이상은 모두 펼치고 버튼·장수를 숨기며, 767px 이하만 한 장씩 보인다', () => {
    assert.match(rules('min-width: 768px'), /\.post-photos__count,\s*\.post-photos__nav \{\s*display: none;/)
    assert.match(rules('max-width: 767px'), /\.post-gallery li\.is-off \{\s*display: none;/)
  })
})

describe('상세 작성자 줄의 팔로우', () => {
  const followButton = (view) => view.one('.follow-control')?.querySelector('button') ?? null

  it('로그인 상태의 남의 글에만 보이고, 초기 상태는 author.isFollowing이다', async () => {
    const view = await openDetail({})
    assert.equal(squash(followButton(view)), '팔로우')
    assert.equal(followButton(view).props['aria-label'], '합성회원 팔로우')
    const following = await openDetail({ author: { ...AUTHOR, isFollowing: true } })
    assert.equal(squash(followButton(following)), '팔로우 해제')
  })

  it('누르면 그 회원의 팔로우 요청이 1번 나가고 상태가 바뀐다', async () => {
    const view = await openDetail({})
    await view.click(followButton(view))
    assert.deepEqual(view.calls.follow, [7])
    assert.equal(squash(followButton(view)), '팔로우 해제')
  })

  it('비로그인·내 글·탈퇴한 작성자·값이 없거나 형식이 다르면 그리지 않는다', async () => {
    const cases = {
      비로그인: [{}, { auth: 'anonymous' }],
      '내 글': [MINE],
      탈퇴: [{ author: { ...AUTHOR, memberId: null, withdrawn: true } }],
      '값 없음': [{ author: { ...AUTHOR, isFollowing: undefined } }],
      '형식 다름': [{ author: { ...AUTHOR, isFollowing: 'false' } }],
    }
    for (const [name, [over, options]] of Object.entries(cases)) {
      const view = await openDetail(over, options)
      assert.ok(view.one('.post-article'), name)
      assert.equal(view.one('.follow-control'), null, name)
    }
  })
})

describe('목록 (C1)', () => {
  const summary = (over) => ({ ...detail(), excerpt: '합성 요약', thumbnailUrl: null, ...over })
  const posts = [
    summary({ postId: 1, title: '사진 있는 글', thumbnailUrl: '/x.jpg' }),
    summary({ postId: 2, title: '태그 없는 글', category: 'FREE', item: null }),
  ]
  const list = async () => ({ content: posts, page: 1, size: 20, totalElements: 2, totalPages: 1 })
  const items = (n) => Array.from({ length: n }, (_, i) => ({ itemId: i + 1, name: `품목${i + 1}` }))

  it('카드의 분류·품목 태그와 "사진 첨부"는 응답에 있는 값만 보인다', async () => {
    const view = await mount('BoardView', { api: { list } })
    const [withPhoto, bare] = view.all('li.post-card')
    assert.deepEqual(withPhoto.querySelectorAll('span.post-badge').map(squash), ['병해충', '#품목하나'])
    assert.equal(withPhoto.querySelector('.post-card__photo').props.alt, '사진 첨부')
    assert.equal(withPhoto.querySelector('.post-card__photo').props.src, '/x.jpg')
    assert.equal(squash(withPhoto.querySelector('.post-card__stats')), '조회 34 좋아요 5 댓글 1')
    assert.deepEqual(bare.querySelectorAll('span.post-badge').map(squash), ['자유'])
    assert.equal(bare.querySelector('.post-card__photo'), null)
  })

  it('품목은 항상 select이고, 고르면 주소의 itemId가 바뀌며 page는 1로 돌아간다 (v5.1: 칩 없음)', async () => {
    for (const n of [2, 4]) {
      const view = await mount('BoardView', { url: '/board?page=2', api: { list, getItems: async () => items(n) } })
      assert.equal(view.one('.board-items'), null)
      const select = view.all('select')[0]
      assert.equal(select.querySelectorAll('option').length, n + 1)
      select.props['onUpdate:modelValue'](2)
      await settle()
      assert.equal(view.router.currentRoute.value.fullPath, '/board?itemId=2')
    }
    assert.doesNotMatch(rules('max-width: 767px'), /overflow-x: (auto|scroll)/)
  })

  it('페이지 이동은 한 줄이다', () => {
    assert.match(read('src/styles/base.css'), /\n\.post-pager \{\s*display: flex;/)
    assert.doesNotMatch(read('src/styles/base.css'), /\.post-pager[^{]*\{[^}]*flex-wrap: wrap/)
  })
})

describe('상세·작성의 위 줄 (767px 이하)', () => {
  it('헤더·하단 탭은 상세·작성·수정 라우트에서만 숨기고, "← 뒤로"는 목록 필터를 유지한 게시판으로 간다', async () => {
    const router = read('src/router/index.js')
    // SCRUM-101: 인증 화면 라우트 4개가 더해졌다(authScreenMobile.test.mjs). 게시판 쪽은 지금도 이 3개다.
    assert.equal(router.match(/group: 'C',[^}]*focused: true/g).length, 3)
    // SCRUM-103: 회원 프로필·비밀번호 변경·탈퇴 3개가 더해졌다(profileMobile.test.mjs).
    // SCRUM-28: 소셜 탈퇴 본인 확인 복귀 라우트(VITE_SOCIAL_WITHDRAWAL=true일 때만 등록)가 1개 더해졌다.
    // SCRUM-109: AI 도우미 화면(VITE_AI_CHAT=true일 때만 등록)이 1개 더해졌다.
    // SCRUM-133: 챌린지 상세·등록, 출하 지켜보기 목록·그룹 4개가 더해졌다(767px 이하에서 화면의 위 줄이 헤더를 대신한다).
    // SCRUM-134: 알림이 1개 더해졌다(위 줄에 뒤로·모두 읽음, 하단 탭은 남는다).
    // SCRUM-135: 가입 문서 2개가 더해졌다(위 줄에 뒤로·문서 이름).
    // SCRUM-141: 가입 문서 v2의 2개가 더해졌다(v1과 같은 화면).
    // SCRUM-144: 가입 문서 v3의 2개가 더해졌다(같은 화면).
    assert.equal(router.match(/focused: true/g).length, 23)
    // SCRUM-132: 글 상세(meta.tabBar)는 머리만 숨기고 하단 탭은 남긴다
    assert.match(read('src/App.vue'), /'app-header--focused': headerFocused/)
    assert.match(read('src/App.vue'), /const headerFocused = computed\(\(\) => \(route\.meta\.focused && !route\.meta\.tabBar\)/)
    assert.match(router, /title: '게시글', group: 'C', focused: true, tabBar: true/)
    assert.match(rules('max-width: 767px'), /\.app-header--focused \{\s*display: none;/)
    const view = await openDetail({})
    const back = view.one('.board-back').querySelector('a')
    assert.match(squash(back), /뒤로$/)
    assert.equal(back.props.href, '/board?category=PEST&page=2')
  })

  it('SCRUM-105·132: 알림·게시판·검색에서 온 상세의 "뒤로"만 이력으로 돌아가고, 그 밖의 진입은 게시판 목록이다', async () => {
    const press = async (previous, { narrow = true, extra = {} } = {}) => {
      const view = await openDetail({}, { narrow })
      view.router.options.history.state.back = previous
      let backs = 0
      view.router.back = () => (backs += 1)
      await view.fire(view.one('.board-back').querySelector('a'), 'onClick', { button: 0, ...extra })
      return { backs, path: view.router.currentRoute.value.fullPath }
    }
    const list = '/board?category=PEST&page=2'
    const detailPath = '/board/posts/11?category=PEST&page=2'
    for (const previous of ['/notifications', '/board', '/board?redirect=%2Fnotifications']) {
      assert.deepEqual(await press(previous), { backs: 1, path: detailPath }, previous)
    }
    // 직접 접근·이전/다음 글·다른 화면·외부 주소는 목적지가 되지 않는다
    for (const previous of [null, undefined, '/board/posts/10', '/members/7', 'https://evil.example/notifications']) {
      assert.deepEqual(await press(previous), { backs: 0, path: list }, String(previous))
    }
    // 768px 이상의 "게시판 목록으로"는 알림에서 왔어도 목록으로 간다
    assert.deepEqual(await press('/notifications', { narrow: false }), { backs: 0, path: list })
    // 새 탭 열기(Ctrl+누름)는 링크에 맡긴다
    assert.deepEqual(await press('/notifications', { extra: { ctrlKey: true } }), { backs: 0, path: detailPath })
  })

  it('작성·수정의 저장 버튼은 폼 아래 하나이고, 세션 종료·업로드 중에는 꺼진다 (v5.1: 위 줄 저장 없음)', () => {
    const form = read('src/views/board/PostFormView.vue')
    assert.match(form, /<form v-else id="post-editor"/)
    assert.equal(form.match(/type="submit"/g).length, 1)
    assert.match(form, /type="submit" :disabled="submitting \|\| sessionLost \|\| attachments\?\.isBusy\(\)"/)
    assert.match(form, /:id="index === 0 \? 'post-category' : undefined"/, '검증 실패 때 초점이 갈 곳')
    assert.match(form, /<select\s+id="post-itemId"/)
  })
})

/* ---- 글 작성·수정: 이탈 확인과 필드 오류 (SCRUM-100 후속) ---- */
const uploader = () => ({
  upload: async () => ({ imageId: 90, url: '/preview', expiresAt: '2026-12-31T00:00:00Z' }),
  preview: async () => new Blob(['x'], { type: 'image/png' }),
  cancel: async () => {},
})

async function openForm({ edit = false, api = {}, ...options } = {}) {
  const requests = []
  const view = await mount('PostFormView', {
    url: edit ? '/board/posts/11/edit?category=PEST' : '/board/new?category=PEST',
    ...options,
    api: {
      get: async () => detail({ ...MINE, images: images(2) }),
      getItems: async () => [{ itemId: 1, name: '품목하나' }, { itemId: 2, name: '품목둘' }],
      images: uploader(),
      create: async (body) => (requests.push(body), { postId: 50 }),
      update: async (id, body) => (requests.push(body), { postId: id }),
      ...api,
    },
  })
  const field = (id) => globalThis.document.getElementById(id)
  const radio = (name, value) => view.all(`input[name="${name}"]`).find((n) => n.props.value === value)
  const set = async (node, value) => {
    node.props['onUpdate:modelValue'](value)
    await settle()
  }
  const type = (id, value) => set(field(id), value)
  const pick = (name, value) => set(name === 'itemId' ? field('post-itemId') : radio(name, value), value)
  const back = () => view.click(view.one('.board-back').querySelector('a'))
  const browserBack = async () => {
    view.router.back()
    await settle()
  }
  const path = () => view.router.currentRoute.value.fullPath
  const dialog = () => view.one('dialog')
  const submit = () => view.fire(view.one('form.form'), 'onSubmit')
  const error = (name) => squash(field(`post-${name}-msg`))
  const upload = () => view.fire(field('post-images-input'), 'onChange', {
    target: { files: [new File(['x'], 'a.png', { type: 'image/png' })], value: '' },
  })
  const photo = (label) => view.click(view.all('button').find((n) => n.props['aria-label'] === label))
  return { view, requests, field, type, pick, back, browserBack, path, dialog, submit, error, upload, photo }
}

describe('글 작성·수정의 이탈 확인', () => {
  const NEW = '/board/new?category=PEST'
  const EDIT = '/board/posts/11/edit?category=PEST'

  it('바뀐 것이 없으면 묻지 않고 나간다 (작성·수정, 위 줄 링크와 브라우저 뒤로)', async () => {
    for (const edit of [false, true]) {
      for (const way of ['back', 'browserBack']) {
        const form = await openForm({ edit })
        await form[way]()
        assert.equal(form.dialog(), null)
        const expected = way === 'browserBack' ? '/board' : edit ? '/board/posts/11?category=PEST' : '/board?category=PEST'
        assert.equal(form.path(), expected, `${edit} ${way}`)
      }
    }
  })

  it('입력이 있으면 확인 창을 띄운다: 문구·기본 초점, "계속 작성"·Esc는 머물고 입력과 초점을 지킨다', async () => {
    const form = await openForm()
    await form.type('post-title', '합성 제목')
    const link = form.view.one('.board-back').querySelector('a')
    for (const close of ['button', 'esc']) {
      await form.back()
      const dialog = form.dialog()
      assert.equal(dialog.props.role, 'alertdialog')
      assert.equal(squash(dialog.querySelector('h2')), '작성 중인 내용을 버릴까요?')
      assert.match(squash(dialog.querySelector('p')), /저장하지 않은 내용이 사라집니다/)
      assert.deepEqual(dialog.querySelectorAll('button').map(squash), ['계속 작성', '나가기'])
      assert.ok(form.view.focused() === form.view.button('계속 작성', dialog))
      if (close === 'esc') await form.view.fire(dialog, 'onKeydown', { key: 'Escape' })
      else await form.view.click(form.view.button('계속 작성', dialog))
      assert.equal(form.dialog(), null, close)
      assert.equal(form.path(), NEW)
      assert.equal(squash(form.field('post-title-count')), '5 / 100자') // 폼 값이 남아 있다
      assert.ok(form.view.focused() === link, close)
    }
  })

  it('"나가기"는 원래 가려던 곳으로 간다 (위 줄 링크·아래 취소 링크·브라우저 뒤로)', async () => {
    const ways = {
      위: [(form) => form.back(), '/board?category=PEST'],
      취소: [(form) => form.view.click(form.view.one('.post-form__actions').querySelector('a')), '/board?category=PEST'],
      브라우저: [(form) => form.browserBack(), '/board'],
    }
    for (const [name, [go, expected]] of Object.entries(ways)) {
      const form = await openForm()
      await form.type('post-content', '합성 본문')
      await go(form)
      assert.equal(form.path(), NEW, name)
      await form.view.click(form.view.button('나가기', form.dialog()))
      assert.equal(form.path(), expected, name)
    }
  })

  it('브라우저 뒤로에서 "계속 작성"을 고른 뒤에도 다음 뒤로 가기가 다시 묻고 같은 곳으로 간다', async () => {
    const form = await openForm()
    await form.type('post-title', '합성')
    await form.browserBack()
    await form.view.click(form.view.button('계속 작성', form.dialog()))
    assert.equal(form.path(), NEW)
    await form.browserBack()
    await form.view.click(form.view.button('나가기', form.dialog()))
    assert.equal(form.path(), '/board')
  })

  it('분류·품목·사진 추가만 해도 묻는다', async () => {
    const changes = {
      분류: (form) => form.pick('category', 'CROP'),
      품목: (form) => form.pick('itemId', 2),
      사진: (form) => form.upload(),
    }
    for (const [name, change] of Object.entries(changes)) {
      const form = await openForm()
      await change(form)
      await form.back()
      assert.ok(form.dialog(), name)
    }
  })

  it('수정: 제목·분류·품목·사진 추가/삭제/순서가 바뀌면 묻고, 되돌리면 묻지 않는다', async () => {
    const changes = {
      제목: (form) => form.type('post-title', '바꾼 제목'),
      분류: (form) => form.pick('category', 'FREE'),
      품목: (form) => form.pick('itemId', null),
      '사진 추가': (form) => form.upload(),
      '사진 삭제': (form) => form.photo('1번째 사진 지우기'),
      '사진 순서': (form) => form.photo('1번째 이미지를 뒤로'),
      '올리는 중': (form) => form.upload(),
    }
    for (const [name, change] of Object.entries(changes)) {
      const api = name === '올리는 중' ? { images: { ...uploader(), upload: () => new Promise(() => {}) } } : {}
      const form = await openForm({ edit: true, api })
      await change(form)
      await form.back()
      assert.ok(form.dialog(), name)
      assert.equal(form.path(), EDIT, name)
    }
    const form = await openForm({ edit: true })
    await form.type('post-title', '바꾼 제목')
    await form.type('post-title', '합성 글')
    await form.back()
    assert.equal(form.dialog(), null)
    assert.equal(form.path(), '/board/posts/11?category=PEST')
  })

  it('저장에 성공한 뒤의 이동은 묻지 않는다 (작성·수정)', async () => {
    for (const edit of [false, true]) {
      const form = await openForm({ edit })
      if (!edit) await form.pick('category', 'FREE')
      await form.type('post-title', '저장할 제목')
      await form.type('post-content', '저장할 본문')
      await form.submit()
      assert.equal(form.requests.length, 1)
      assert.equal(form.dialog(), null)
      assert.equal(form.path(), `/board/posts/${edit ? 11 : 50}?category=PEST`)
    }
  })

  it('저장 요청 중에 물었는데 저장이 끝나면 창을 닫고 저장한 글로 간다', async () => {
    let finish
    const form = await openForm({ api: { create: () => new Promise((resolve) => (finish = resolve)) } })
    await form.pick('category', 'FREE')
    await form.type('post-title', '제목')
    await form.type('post-content', '본문')
    await form.submit()
    await form.back()
    assert.ok(form.dialog())
    finish({ postId: 50 })
    await settle()
    assert.equal(form.dialog(), null)
    assert.equal(form.path(), '/board/posts/50?category=PEST')
  })

  it('가려던 곳이 가드에서 다른 곳으로 바뀌어도 한 번만 묻는다', async () => {
    const form = await openForm()
    form.view.router.beforeEach((to) => (to.name === 'member-profile' ? { name: 'login' } : true))
    await form.type('post-title', '합성')
    form.view.router.push('/members/7')
    await settle()
    await form.view.click(form.view.button('나가기', form.dialog()))
    assert.equal(form.dialog(), null)
    assert.equal(form.path(), '/login')
  })
})

/** 새로고침·탭 닫기를 흉내 낸다. 반환: 브라우저의 기본 나가기 확인이 뜨는지(기본 동작을 막았는지) */
function unloadAsks() {
  const event = new Event('beforeunload', { cancelable: true })
  globalThis.window.dispatchEvent(event)
  return event.defaultPrevented
}

describe('글 작성·수정의 새로고침·탭 닫기 확인 (SCRUM-105)', () => {
  it('버려지면 안 되는 입력이 있는 동안에만 막는다 (작성·수정, 되돌리면 막지 않음)', async () => {
    const form = await openForm()
    assert.equal(unloadAsks(), false)
    await form.type('post-title', '합성 제목')
    assert.equal(unloadAsks(), true)
    await form.type('post-title', '')
    assert.equal(unloadAsks(), false)

    const edit = await openForm({ edit: true })
    assert.equal(unloadAsks(), false)
    await edit.type('post-title', '바꾼 제목')
    assert.equal(unloadAsks(), true)
    await edit.type('post-title', '합성 글')
    assert.equal(unloadAsks(), false)
  })

  it('저장 요청 중에는 막고, 저장에 성공하면 화면에 남아 있어도 막지 않는다', async () => {
    let finish
    const form = await openForm({ api: { create: () => new Promise((resolve) => (finish = resolve)) } })
    form.view.router.beforeEach((to) => to.name !== 'post-detail') // 저장 뒤 이동이 막혀 폼이 남는 경우
    await form.pick('category', 'FREE')
    await form.type('post-title', '제목')
    await form.type('post-content', '본문')
    await form.submit()
    assert.equal(unloadAsks(), true)
    finish({ postId: 50 })
    await settle()
    assert.equal(form.path(), '/board/new?category=PEST')
    assert.equal(unloadAsks(), false)
  })

  it('"계속 작성"이면 계속 막고, "나가기"를 고른 뒤와 화면을 떠난 뒤에는 막지 않는다', async () => {
    const form = await openForm()
    await form.type('post-title', '합성')
    await form.back()
    assert.equal(unloadAsks(), true, '확인 창이 떠 있는 동안')
    await form.view.click(form.view.button('계속 작성', form.dialog()))
    assert.equal(unloadAsks(), true)
    let release
    form.view.router.beforeResolve(() => new Promise((resolve) => (release = resolve)))
    await form.back()
    await form.view.click(form.view.button('나가기', form.dialog()))
    assert.equal(form.path(), '/board/new?category=PEST')
    assert.equal(unloadAsks(), false, '"나가기" 뒤 이동이 끝나기 전')
    release()
    await settle()
    assert.equal(form.path(), '/board?category=PEST')
    assert.equal(unloadAsks(), false, '화면을 떠난 뒤')
  })
})

describe('글 작성·수정의 필드 오류', () => {
  const invalid = (form, id) => form.field(id).props['aria-invalid'] ?? null
  const shown = (form) => ['category', 'title', 'content'].filter((name) => form.error(name))

  it('제출 실패 뒤 필드를 유효하게 고치면 그 필드 오류만 사라진다', async () => {
    const form = await openForm()
    await form.submit()
    assert.deepEqual(shown(form), ['category', 'title', 'content'])
    assert.ok(form.view.focused() === form.field('post-category'), '첫 오류로 초점')
    await form.type('post-title', '   ')
    assert.deepEqual(shown(form), ['category', 'title', 'content'], '공백만으로는 남는다')
    await form.type('post-title', '합성 제목')
    assert.deepEqual(shown(form), ['category', 'content'])
    assert.equal(invalid(form, 'post-title'), null)
    assert.equal(invalid(form, 'post-content'), 'true')
    assert.equal(form.field('post-title').props['aria-describedby'], 'post-title-count post-title-msg')
    await form.pick('category', 'FREE')
    assert.deepEqual(shown(form), ['content'])
    await form.type('post-content', '합성 본문')
    assert.deepEqual(shown(form), [])
    assert.deepEqual(form.requests, [], '고치는 것만으로 저장하지 않는다')
  })

  it('서버가 돌려준 필드 오류도 그 필드를 고치면 지운다', async () => {
    const error = new ApiError({
      kind: 'http', status: 400, code: 'VALIDATION_FAILED', problem: true,
      errors: [{ field: 'title' }, { field: 'content' }, { field: 'itemId' }, { field: 'imageIds' }],
    })
    const form = await openForm({ edit: true, api: { update: async () => Promise.reject(error) } })
    await form.type('post-title', '새 제목')
    await form.submit()
    const names = ['title', 'content', 'itemId', 'images']
    const left = () => names.filter((name) => form.error(name))
    assert.deepEqual(left(), names)
    await form.type('post-title', '다시 고친 제목')
    assert.deepEqual(left(), ['content', 'itemId', 'images'])
    await form.pick('itemId', 2)
    assert.deepEqual(left(), ['content', 'images'])
    await form.photo('1번째 사진 지우기')
    assert.deepEqual(left(), ['content'])
  })

  it('올리지 못한 사진 오류는 목록에서 지우면 사라진다', async () => {
    const api = { images: { ...uploader(), upload: async () => Promise.reject(new Error('합성 실패')) } }
    const form = await openForm({ api })
    await form.upload()
    await form.submit()
    assert.match(form.error('images'), /올리지 못한 이미지/)
    await form.view.click(form.view.button('목록에서 지우기'))
    assert.equal(form.error('images'), '')
    assert.ok(form.error('title'), '다른 필드 오류는 남는다')
  })
})

/* ---- SCRUM-132: 첫 진입 스켈레톤, 다시 불러올 때 내용 유지, 검색 화면, 구역 순서 ---- */
const summary = (over) => ({ ...detail(), excerpt: '합성 요약', thumbnailUrl: null, ...over })
const page = (content, over = {}) => ({ content, page: 1, size: 20, totalElements: content.length, totalPages: content.length ? 1 : 0, ...over })
/** 부를 때마다 응답을 손으로 끝내는 API */
const deferred = () => {
  const calls = []
  const fn = (args) => new Promise((resolve) => calls.push({ args, resolve }))
  return { calls, fn }
}
const titles = (view) => view.all('a.post-card__title').map(squash)
const fakeStorage = (words = []) => {
  const data = new Map(words.length ? [['agrimate.recentSearches', JSON.stringify(words)]] : [])
  globalThis.localStorage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) }
  return () => JSON.parse(data.get('agrimate.recentSearches') ?? '[]')
}

describe('목록과 상세는 첫 진입만 스켈레톤이고, 그 뒤에는 이전 내용을 둔다', () => {
  it('게시판: 말머리를 바꾸는 동안 이전 글이 남고 aria-busy만 켜진다', async () => {
    const list = deferred()
    const view = await mount('BoardView', { api: { list: list.fn } })
    assert.ok(view.one('.skeleton-block'))
    list.calls[0].resolve(page([summary({ title: '처음 글' })]))
    await settle()
    assert.ok(view.one('.skeleton-block') === null)
    const rows = view.one('ul.post-list')

    await view.router.push('/board?category=CROP')
    await settle()
    assert.ok(view.one('.skeleton-block') === null)
    assert.deepEqual(titles(view), ['처음 글'])
    assert.equal(view.one('.board-list').props['aria-busy'], true)
    assert.ok(view.one('ul.post-list') === rows, '같은 목록 요소')

    list.calls[1].resolve(page([summary({ postId: 9, title: '작물 글' })]))
    await settle()
    assert.deepEqual(titles(view), ['작물 글'])
    assert.equal(view.one('.board-list').props['aria-busy'], false)
    assert.ok(view.one('ul.post-list') === rows)
  })

  it('글 상세: 첫 진입은 스켈레톤이고, 다음 글을 불러오는 동안 지금 글이 남는다', async () => {
    const get = deferred()
    const view = await mount('PostDetailView', { url: '/board/posts/11', api: { get: (id) => get.fn(id) } })
    assert.ok(view.one('.skeleton-block'))
    get.calls[0].resolve(detail())
    await settle()
    const article = view.one('.post-article')

    await view.router.push('/board/posts/12')
    await settle()
    assert.ok(view.one('.skeleton-block') === null)
    assert.ok(view.one('.post-article') === article)
    assert.equal(view.one('.post-columns').props['aria-busy'], true)
    get.calls[1].resolve(detail({ postId: 12, title: '다음 글' }))
    await settle()
    assert.equal(squash(view.one('h1')), '다음 글')
  })

  it('구역 순서: 게시판은 필터 → 목록, 상세는 본문 → 댓글 → 이전·다음', async () => {
    const list = await mount('BoardView', { api: { list: async () => page([summary()]) } })
    const order = (view, names) =>
      findAll(view.host, (n) => names.some((name) => matches(n, `.${name}`))).map((n) => names.find((name) => matches(n, `.${name}`)))
    assert.deepEqual(order(list, ['board-head', 'board-filter', 'board-list']), ['board-head', 'board-filter', 'board-list'])
    const post = await openDetail({})
    assert.deepEqual(order(post, ['sub-bar', 'post-article', 'post-comments', 'post-siblings']), ['sub-bar', 'post-article', 'post-comments', 'post-siblings'])
  })
})

describe('검색 화면', () => {
  const input = (view) => view.one('input[type="search"]')
  const type = async (view, value) => {
    input(view).props['onUpdate:modelValue'](value)
    await settle()
  }
  const submit = (view) => view.fire(view.one('form.search-bar'), 'onSubmit')
  const path = (view) => view.router.currentRoute.value.fullPath
  const words = (view) => view.all('button.recent__word').map(squash)

  it('입력 전: 최근 검색어를 보이고 조회하지 않는다. 입력에 초점을 둔다', async () => {
    fakeStorage(['양파', '마늘'])
    const list = deferred()
    const view = await mount('SearchView', { url: '/search', api: { list: list.fn } })
    assert.deepEqual(words(view), ['양파', '마늘'])
    assert.equal(list.calls.length, 0)
    assert.ok(view.focused() === input(view))
  })

  it('실행하면 /search?keyword=를 이력에 쌓고 저장한다. 뒤로 가면 입력 전이다', async () => {
    const stored = fakeStorage()
    const view = await mount('SearchView', { url: '/search', api: { list: async () => page([summary({ title: '양파 글' })]) } })
    await type(view, '  양파  ')
    await submit(view)
    assert.equal(path(view), '/search?keyword=%EC%96%91%ED%8C%8C')
    assert.deepEqual(stored(), ['양파'])
    assert.deepEqual(titles(view), ['양파 글'])
    view.router.back()
    await settle()
    assert.equal(path(view), '/search')
    assert.deepEqual(words(view), ['양파'])
  })

  it('공백만 입력하면 이동하지 않는다', async () => {
    const stored = fakeStorage()
    const view = await mount('SearchView', { url: '/search' })
    await type(view, '   ')
    await submit(view)
    assert.equal(path(view), '/search')
    assert.deepEqual(stored(), [])
  })

  it('최근 검색어를 눌러 다시 찾고, 하나씩·전체로 지운다', async () => {
    const stored = fakeStorage(['가', '나', '다'])
    const view = await mount('SearchView', { url: '/search' })
    const remove = view.all('button').find((n) => n.props['aria-label'] === '나 최근 검색어에서 지우기')
    await view.click(remove)
    assert.deepEqual(words(view), ['가', '다'])
    await view.click(view.button('전체 지우기'))
    assert.deepEqual(stored(), [])
    assert.ok(view.one('.recent__none'))

    fakeStorage(['감자'])
    const again = await mount('SearchView', { url: '/search' })
    await again.click(again.button('감자'))
    assert.equal(path(again), '/search?keyword=%EA%B0%90%EC%9E%90')
  })

  it('검색어를 바꾸면 이전 결과와 그 검색어를 둔 채 바꾼다. 첫 조회만 스켈레톤', async () => {
    fakeStorage()
    const list = deferred()
    const view = await mount('SearchView', { url: '/search?keyword=a', api: { list: list.fn } })
    assert.ok(view.one('.skeleton-block'))
    assert.equal(list.calls[0].args.filters.keyword, 'a')
    list.calls[0].resolve(page([summary({ title: 'a 글' })]))
    await settle()

    await type(view, 'b')
    await submit(view)
    assert.ok(view.one('.skeleton-block') === null)
    assert.deepEqual(titles(view), ['a 글'])
    assert.equal(squash(view.one('h1')), '‘a’ 검색 결과')
    assert.equal(view.one('.search-list').props['aria-busy'], true)
    list.calls[1].resolve(page([]))
    await settle()
    assert.equal(squash(view.one('h1')), '‘b’ 검색 결과')
    assert.equal(squash(view.one('.state-title')), '검색 결과가 없어요')
    assert.equal(squash(view.one('.search-head__count')), '검색 결과 0건')
  })

  it('결과에서 글을 열고 뒤로 가면, 응답을 기다리지 않고 보던 결과가 바로 있다', async () => {
    fakeStorage()
    const list = deferred()
    const first = await mount('SearchView', { url: '/search?keyword=돌아옴', api: { list: list.fn } })
    list.calls[0].resolve(page([summary({ title: '보던 글' })]))
    await settle()
    // 다른 화면에 갔다가 뒤로 온 것처럼: 이력에 앞 화면(forward)이 있는 상태에서 새로 마운트한다
    const again = deferred()
    const view = await mount('SearchView', { url: '/search?keyword=돌아옴', api: { list: again.fn }, returning: true })
    assert.ok(view.one('.skeleton-block') === null)
    assert.deepEqual(titles(view), ['보던 글'])
    assert.equal(again.calls.length, 1, '보인 뒤 다시 요청한다')
    assert.ok(first)
  })
})

describe('게시판: 글쓰기 버튼은 쪽 이동 줄 위에서 멈춘다 (SCRUM-171)', () => {
  // 높이 736, 버튼 bottom 109·높이 48 → 평소 자리의 위 끝은 579
  const measured = { boardTop: -900, pagerTop: 593, pagerBottom: 629, scrollY: 900, viewportHeight: 736, buttonBottom: 109, buttonHeight: 48 }

  it('쪽 이동 줄이 버튼 자리 아래에서 올라오면 자리의 끝은 쪽 이동 줄 8px 위다', () => {
    assert.equal(writeButtonStop(measured), 593 + 900 - 8)
    // 스크롤 위치가 달라도 게시판 안의 같은 자리다
    assert.equal(writeButtonStop({ ...measured, boardTop: 0, pagerTop: 1493, pagerBottom: 1529, scrollY: 0 }), 1485)
  })

  it('처음부터 버튼 자리 위에 있는 짧은 목록과, bottom을 모르는 화면(768px 이상)은 평소 자리다', () => {
    const short = { ...measured, boardTop: 80, pagerTop: 300, pagerBottom: 336, scrollY: 0 }
    assert.equal(writeButtonStop(short), null)
    assert.equal(writeButtonStop({ ...measured, buttonBottom: NaN }), null)
  })

  it('CSS: 아래 여백을 걷어내고, 자리 안에서 sticky로 띄운다(767px 이하만)', () => {
    const narrow = rules('max-width: 767px')
    assert.doesNotMatch(narrow, /\n  \.board \{[^}]*padding-bottom/)
    assert.match(narrow, /\.board--write-stop \.board-head \{[^}]*position: absolute;[^}]*justify-content: flex-end;[^}]*height: var\(--write-stop\);[^}]*pointer-events: none;/)
    assert.match(narrow, /\.board--write-stop \.board-write \{[^}]*position: sticky;[^}]*pointer-events: auto;/)
    assert.doesNotMatch(rules('min-width: 768px'), /board--write-stop/)
  })

  it('화면: 쪽 이동 줄이 없으면 버튼은 평소 자리이고, 버튼은 제목 바로 뒤 그대로다', () => {
    const view = read('src/views/board/BoardView.vue')
    assert.match(view, /:class="\{ 'board--write-stop': writeStop !== null \}"/)
    assert.match(read('src/composables/useWriteButtonStop.js'), /if \(!pager\?\.getBoundingClientRect[^{]*\{\s*stop\.value = null/)
    assert.ok(view.indexOf('class="button board-write"') < view.indexOf('<PostPager'))
  })
})

/* ---- SCRUM-175: 저장 결과를 알 수 없을 때 ---- */
const failure = (over) => new ApiError({ kind: 'http', status: 400, ...over })
const UNKNOWN_FAILURES = {
  'ApiError 아님': () => new TypeError('boom'),
  '연결 실패': () => failure({ kind: 'network', status: 0 }),
  '응답 해석 실패': () => failure({ kind: 'parse', status: 200 }),
  '5xx': () => failure({ status: 500 }),
}

describe('저장 결과를 알 수 없는 실패의 판정 (SCRUM-175)', () => {
  it('ApiError가 아님·network·parse·5xx만 해당하고 4xx와 취소는 아니다', async () => {
    const { isSaveOutcomeUnknown } = await vite.ssrLoadModule('/src/api/ApiError.js')
    for (const [name, make] of Object.entries(UNKNOWN_FAILURES)) assert.equal(isSaveOutcomeUnknown(make()), true, name)
    for (const status of [400, 401, 403, 404, 409, 429]) assert.equal(isSaveOutcomeUnknown(failure({ status })), false, `${status}`)
    assert.equal(isSaveOutcomeUnknown(new DOMException('aborted', 'AbortError')), false)
  })
})

describe('새 글 저장의 결과를 알 수 없을 때 (SCRUM-175)', () => {
  const save = async (errors, { edit = false, photo = false } = {}) => {
    const queue = [...errors]
    const fail = async () => {
      throw queue.shift()
    }
    const form = await openForm({ edit, api: { create: fail, update: fail } })
    if (!edit) await form.pick('category', 'PEST')
    await form.type('post-title', '합성 제목')
    await form.type('post-content', '합성 본문')
    if (photo) await form.upload()
    await form.submit()
    return form
  }
  const box = (form) => squash(form.field('post-submit-error'))
  const link = (form) => form.field('post-submit-error').querySelector('a')

  it('다시 저장하라고 하지 않고, 새 창으로 여는 게시판(최신순) 링크와 함께 먼저 확인하게 한다', async () => {
    for (const [name, make] of Object.entries(UNKNOWN_FAILURES)) {
      const form = await save([make()])
      assert.match(box(form), /글이 저장됐는지 확인하지 못했습니다.*게시판에서 글이 올라갔는지 먼저 확인.*입력한 내용은 그대로/, name)
      assert.doesNotMatch(box(form), /다시 저장해 주세요|다시 시도/, name)
      assert.equal(link(form).props.href, '/board')
      assert.equal(link(form).props.target, '_blank')
      assert.equal(link(form).props.rel, 'noopener')
      assert.match(squash(link(form)), /새 창/)
      assert.ok(form.view.focused() === form.field('post-submit-error'))
    }
  })

  it('4xx 거절과 글 수정의 실패는 지금 문구 그대로다', async () => {
    for (const [error, options] of [
      [failure({ status: 409 }), {}],
      [failure({ kind: 'network', status: 0 }), { edit: true }],
    ]) {
      const form = await save([error], options)
      assert.match(box(form), /입력한 내용은 그대로 남아 있습니다\. 다시 저장해 주세요\./)
      assert.doesNotMatch(box(form), /확인하지 못했습니다\.?.*게시판/)
      assert.equal(link(form), null)
    }
  })

  const gone = () => failure({ status: 404, code: 'IMAGE_NOT_FOUND' })

  it('결과를 모르는 실패 뒤의 IMAGE_NOT_FOUND는 앞선 글이 저장됐을 수 있다고 알린다', async () => {
    const form = await save([failure({ kind: 'network', status: 0 }), gone()], { photo: true })
    await form.submit()
    assert.match(box(form), /앞서 보낸 글이 이미 저장됐을 수 있습니다.*게시판에서/)
    assert.match(box(form), /입력한 내용은 그대로 남아 있습니다\. 게시판에 글이 없으면 사진을 빼고 다시 올려 주세요\./)
    assert.equal(link(form).props.href, '/board')
    assert.doesNotMatch(squash(form.view.host), /만료되었거나/)
  })

  it('그런 실패가 없었으면 IMAGE_NOT_FOUND는 지금 문구 그대로다', async () => {
    const form = await save([gone()], { photo: true })
    assert.match(squash(form.view.host), /첨부 이미지 중 만료되었거나/)
    assert.equal(form.field('post-submit-error'), null)
  })
})

describe('새 댓글 등록의 결과를 알 수 없을 때 (SCRUM-175)', () => {
  const NOTICE = /댓글이 등록됐는지 확인하지 못했습니다\. 아래 목록에 방금 쓴 댓글이 보이면 다시 등록하지 마세요\./
  const submit = async (error, { reload } = {}) => {
    const lists = []
    const api = {
      listComments: async (postId, { page }) => {
        lists.push(page)
        if (lists.length > 1 && reload) return reload()
        return { content: [comment()], page, size: 20, totalElements: 1, totalPages: 1 }
      },
      createComment: async () => {
        throw error
      },
    }
    const view = await mount('PostComments', { realField: true, props: { api, postId: 11, commentCount: 1, authenticated: true } })
    const input = view.one('textarea')
    input.props['onUpdate:modelValue']('남아야 하는 댓글')
    await settle()
    await view.fire(view.one('form.post-comment-create'), 'onSubmit')
    return { view, lists, input }
  }

  it('입력을 두고 목록을 한 번 다시 읽은 뒤 중복 등록을 말린다', async () => {
    for (const [name, make] of Object.entries(UNKNOWN_FAILURES)) {
      const { view, lists } = await submit(make())
      assert.match(squash(view.one('form.post-comment-create')), NOTICE, name)
      assert.match(squash(view.host), /9 \/ 500자/, `${name}: 입력 유지`)
      assert.deepEqual(lists, [1, 1], name)
      assert.equal(view.one('.post-action-error'), null, name)
    }
  })

  it('다시 읽기가 실패해도 오류를 더 띄우지 않고 이전 목록을 둔다', async () => {
    const { view } = await submit(failure({ kind: 'network', status: 0 }), {
      reload: () => {
        throw failure({ kind: 'network', status: 0 })
      },
    })
    assert.match(squash(view.host), NOTICE)
    assert.equal(view.one('.api-error'), null)
    assert.match(squash(view.one('.post-comment-list')), /합성 댓글/)
  })

  it('다시 읽기가 끝나지 않아도 입력 칸과 버튼은 바로 풀리고, 늦게 온 결과가 입력을 지우지 않는다', async () => {
    const pending = deferred()
    const { view, input } = await submit(failure({ kind: 'network', status: 0 }), { reload: () => pending.fn() })
    const button = view.one('.comment-submit')
    const unlocked = () => {
      assert.match(squash(view.host), NOTICE)
      assert.equal(input.props.disabled, false)
      assert.equal(button.props.disabled, false)
      assert.equal(squash(button), '등록')
      assert.match(squash(view.host), /9 \/ 500자/)
    }
    unlocked()
    pending.calls[0].resolve({ content: [comment({ content: '늦게 온 댓글' })], page: 1, size: 20, totalElements: 1, totalPages: 1 })
    await settle()
    assert.match(squash(view.one('.post-comment-list')), /늦게 온 댓글/)
    unlocked()
  })

  it('서버가 거절한 실패는 지금 그대로다', async () => {
    const { view, lists } = await submit(failure({ status: 409 }))
    assert.doesNotMatch(squash(view.host), NOTICE)
    assert.ok(view.one('.post-action-error'))
    assert.deepEqual(lists, [1])
  })
})

describe('댓글 언급 10명 제한 (SCRUM-175)', () => {
  const members = Array.from({ length: 11 }, (_, i) => ({ memberId: i + 1, nickname: `회원${String.fromCharCode(65 + i)}` }))
  const tokens = (list) => list.map((m) => `@${m.nickname} `).join('')
  const LIMIT = '한 댓글에 10명까지 언급할 수 있습니다.'

  it('buildCommentBody는 10명을 넘기지 않고(pinned 포함), 검사는 넘은 것을 알린다', async () => {
    const contract = await vite.ssrLoadModule('/src/features/posts/reactionContract.js')
    assert.equal(contract.COMMENT_MENTION_MAX, 10)
    assert.equal(contract.buildCommentBody(tokens(members), members).mentionMemberIds.length, 10)
    const pinned = members.slice(0, 5).map((m) => m.memberId)
    assert.equal(contract.buildCommentBody(tokens(members.slice(5)), members, pinned).mentionMemberIds.length, 10)
    assert.equal(contract.validateMentionCount(tokens(members.slice(0, 10)), members), null)
    assert.equal(contract.validateMentionCount(tokens(members.slice(5)), members, pinned), LIMIT)
    const error = failure({ errors: [{ field: 'mentionMemberIds' }] })
    assert.equal(contract.describeCommentError(error), `언급한 회원을 다시 선택해 주세요. ${LIMIT}`)
  })

  it('수정 저장은 11명이면 요청하지 않는다. 손대지 않았으면 변경 없음이다', async () => {
    const { startCommentEdit, submitCommentEdit } = await vite.ssrLoadModule('/src/features/posts/commentEditing.js')
    const draft = startCommentEdit({ content: tokens(members), mentions: members })
    const calls = []
    const api = { updateComment: async (...args) => calls.push(args) }
    assert.deepEqual(await submitCommentEdit(api, 1, 2, draft), { status: 'unchanged' })
    assert.deepEqual(await submitCommentEdit(api, 1, 2, { ...draft, content: `${draft.content}!` }), { status: 'invalid', message: LIMIT })
    assert.deepEqual(calls, [])
  })

  const openComments = async () => {
    const created = []
    const api = {
      listComments: async () => ({ content: [], page: 1, size: 20, totalElements: 0, totalPages: 0 }),
      createComment: async (postId, body) => created.push(body),
      searchMembers: async (prefix) => members.filter((m) => m.nickname.startsWith(prefix)),
    }
    const view = await mount('PostComments', { realField: true, props: { api, postId: 11, commentCount: 0, authenticated: true } })
    const input = view.one('textarea')
    const type = async (value) => {
      input.value = value
      input.selectionStart = value.length
      input.setSelectionRange = () => {}
      input.props['onUpdate:modelValue'](value)
      await view.fire(input, 'onInput')
      await new Promise((resolve) => setTimeout(resolve, 300))
      await settle()
    }
    const options = () => view.all('button').map(squash).filter((label) => label.startsWith('@회원'))
    const pick = (m) => view.click(view.button(`@${m.nickname}`))
    return { view, input, type, options, pick, created }
  }

  it('10명을 고른 뒤에는 11번째를 고를 수 없고 그 자리에 안내한다. 이미 고른 회원은 다시 고른다', async () => {
    const { view, input, type, options, pick } = await openComments()
    let text = ''
    for (const m of members.slice(0, 10)) {
      await type(`${text}@${m.nickname.slice(0, 3)}`)
      assert.ok(!squash(view.host).includes(LIMIT), m.nickname)
      await pick(m)
      text += `@${m.nickname} `
    }
    await type(`${text}@${members[10].nickname}`)
    assert.ok(squash(view.host).includes(LIMIT))
    assert.deepEqual(options(), [])
    assert.ok(!squash(view.host).includes('일치하는 회원이 없습니다'))

    await type(`${text}@${members[0].nickname.slice(0, 3)}`)
    assert.ok(squash(view.host).includes(LIMIT))
    assert.deepEqual(options(), [`@${members[0].nickname}`])
    await pick(members[0])
    assert.equal(view.all('button').filter((n) => n.props['aria-label']?.endsWith('언급 빼기')).length, 10)
    assert.ok(!squash(view.host).includes(LIMIT), '고르면 후보 자리가 닫힌다')
  })

  it('본문을 고쳐 11명이 되면 보내지 않고 댓글 칸의 오류로 알린다', async () => {
    const { view, input, type, pick, created } = await openComments()
    let text = ''
    for (const m of members.slice(0, 10)) {
      await type(`${text}@${m.nickname}`)
      await pick(m)
      text += `@${m.nickname} `
    }
    const dropped = text.replace(`@${members[0].nickname} `, '')
    await type(`${dropped}@${members[10].nickname}`)
    await pick(members[10])
    input.props['onUpdate:modelValue'](`${dropped}@${members[10].nickname} @${members[0].nickname}`)
    await settle()
    await view.fire(view.one('form.post-comment-create'), 'onSubmit')
    assert.deepEqual(created, [])
    assert.equal(squash(globalThis.document.getElementById('comment-msg')), LIMIT)
  })
})

describe('글 상세를 떠날 때 (SCRUM-175)', () => {
  it('진행 중인 조회를 취소하고, 늦은 응답은 화면 상태를 바꾸지 않는다', async () => {
    const calls = []
    const get = (id, { signal }) => new Promise((resolve) => calls.push({ signal, resolve }))
    const view = await mount('PostDetailView', { url: '/board/posts/11', api: { get } })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].signal.aborted, false)
    view.unmount()
    assert.equal(calls[0].signal.aborted, true)
    calls[0].resolve(detail())
    await settle()
    assert.equal(view.one('.post-article'), null)
  })

  it('세션 확인을 기다리는 중에 떠나면 그 뒤에 조회를 시작하지 않는다', async () => {
    let gets = 0
    const view = await mount('PostDetailView', { url: '/board/posts/11', auth: 'initializing', api: { get: async () => ((gets += 1), detail()) } })
    assert.equal(gets, 0)
    view.unmount()
    globalThis.__board.auth = 'authenticated'
    const { useAuthStore } = await vite.ssrLoadModule('/src/stores/auth.js')
    useAuthStore().$patch({ status: 'authenticated' })
    await settle()
    assert.equal(gets, 0)
  })
})

/* ---- SCRUM-176: 새 글·새 댓글의 Idempotency-Key ---- */
const KEY_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** 실제 postApi + httpClient + 게시글 mock 서버. 쓰기 요청의 Idempotency-Key를 순서대로 기록한다. */
async function idempotentBackend() {
  const [{ createHttpClient }, { mockEnv }, { createPostApi }, { createPostMockServer, MOCK_POST_MEMBERS }] = await Promise.all(
    ['/src/api/httpClient.js', '/src/mocks/mockTransport.js', '/src/features/posts/postApi.js', '/src/mocks/post/postMockServer.js']
      .map((path) => vite.ssrLoadModule(path)),
  )
  const server = createPostMockServer({ authenticate: async () => ({ member: { memberId: MOCK_POST_MEMBERS.OWNER } }) })
  const keys = []
  const transport = (input, init) => {
    if (init.method !== 'GET' && init.method !== 'DELETE') keys.push(init.headers.get('Idempotency-Key'))
    return server.fetch(input, init)
  }
  const client = createHttpClient({ headers: { Authorization: 'Bearer test' }, env: mockEnv(transport) })
  const api = { ...createPostApi(client), getItems: async () => [] }
  return { server, api, keys }
}

describe('새 글 저장의 Idempotency-Key (SCRUM-176)', () => {
  const fill = async (form) => {
    await form.pick('category', 'PEST')
    await form.type('post-title', '한 번만 올라갈 글')
    await form.type('post-content', '합성 본문')
  }
  const saved = (server) => server.data.posts.filter((p) => p.title === '한 번만 올라갈 글')

  it('저장한 뒤 응답이 끊겨 다시 저장해도 같은 키를 보내고 글은 하나다', async () => {
    const { server, api, keys } = await idempotentBackend()
    server.failNext({ method: 'POST', path: '/posts', kind: 'lost' })
    const form = await openForm({ api })
    await fill(form)
    await form.submit()
    assert.match(squash(form.field('post-submit-error')), /글이 저장됐는지 확인하지 못했습니다/)
    assert.equal(saved(server).length, 1)

    await form.submit()
    assert.equal(keys.length, 2)
    assert.match(keys[0], KEY_SHAPE)
    assert.equal(keys[1], keys[0])
    assert.equal(saved(server).length, 1)
    assert.equal(form.path(), `/board/posts/${saved(server)[0].postId}?category=PEST`)
  })

  it('화면을 새로 열면 다른 키다', async () => {
    const { server, api, keys } = await idempotentBackend()
    for (let i = 0; i < 2; i += 1) {
      const form = await openForm({ api })
      await fill(form)
      await form.submit()
      form.view.unmount()
    }
    assert.match(keys[1], KEY_SHAPE)
    assert.notEqual(keys[1], keys[0])
    assert.equal(saved(server).length, 2)
  })

  it('결과를 모른 뒤 내용을 고쳐 다시 저장하면 새 키이고 고친 글이 저장된다', async () => {
    const { server, api, keys } = await idempotentBackend()
    server.failNext({ method: 'POST', path: '/posts', kind: 'lost' })
    const form = await openForm({ api })
    await fill(form)
    await form.submit()
    await form.type('post-title', '고쳐서 다시 올리는 글')
    await form.submit()
    assert.notEqual(keys[1], keys[0])
    const edited = server.data.posts.filter((p) => p.title === '고쳐서 다시 올리는 글')
    assert.equal(edited.length, 1)
    assert.equal(form.path(), `/board/posts/${edited[0].postId}?category=PEST`)
  })

  it('서버가 거절한 뒤에는 같은 내용이어도 새 키다', async () => {
    const { server, api, keys } = await idempotentBackend()
    server.failNext({ method: 'POST', path: '/posts', code: 'AUTH_FORBIDDEN' })
    const form = await openForm({ api })
    await fill(form)
    await form.submit()
    await form.submit()
    assert.match(keys[1], KEY_SHAPE)
    assert.notEqual(keys[1], keys[0])
    assert.equal(saved(server).length, 1)
  })

  it('처음 만든 글이 삭제돼 POST_NOT_FOUND를 받으면 다음 저장은 새 키로 저장된다', async () => {
    const { server, api, keys } = await idempotentBackend()
    server.failNext({ method: 'POST', path: '/posts', kind: 'lost' })
    const form = await openForm({ api })
    await fill(form)
    await form.submit()
    const firstId = saved(server)[0].postId
    await api.remove(firstId)
    await form.submit() // 같은 키: 삭제된 글이라 404
    assert.equal(keys[1], keys[0])
    await form.submit()
    assert.notEqual(keys[2], keys[1])
    const latest = saved(server).at(-1)
    assert.notEqual(latest.postId, firstId)
    assert.equal(form.path(), `/board/posts/${latest.postId}?category=PEST`)
  })

  it('글 수정 저장에는 헤더가 없다', async () => {
    const { api, keys } = await idempotentBackend()
    const form = await openForm({ edit: true, api })
    await form.type('post-title', '고친 제목')
    await form.submit()
    assert.deepEqual(keys, [null])
  })
})

describe('새 댓글 저장의 Idempotency-Key (SCRUM-176)', () => {
  const open = async (backend) => {
    const props = Vue.reactive({ api: backend.api, postId: 11, commentCount: 3, authenticated: true })
    const view = await mount('PostComments', { realField: true, props })
    const submit = async (text) => {
      if (text !== undefined) {
        view.one('textarea').props['onUpdate:modelValue'](text)
        await settle()
      }
      await view.fire(view.one('form.post-comment-create'), 'onSubmit')
    }
    return { view, props, submit }
  }
  const saved = (server, content) => server.data.comments.filter((c) => c.content === content)

  it('저장한 뒤 응답이 끊겨 다시 등록해도 같은 키를 보내고 댓글은 하나다. 성공 뒤에는 새 키다', async () => {
    const backend = await idempotentBackend()
    backend.server.failNext({ method: 'POST', path: '/posts/11/comments', kind: 'lost' })
    const { view, submit } = await open(backend)
    await submit('한 번만 올라갈 댓글')
    assert.match(squash(view.host), /댓글이 등록됐는지 확인하지 못했습니다/)
    await submit()
    assert.match(backend.keys[0], KEY_SHAPE)
    assert.equal(backend.keys[1], backend.keys[0])
    assert.equal(saved(backend.server, '한 번만 올라갈 댓글').length, 1)
    assert.match(squash(view.host), /0 \/ 500자/)

    await submit('다음 댓글')
    assert.match(backend.keys[2], KEY_SHAPE)
    assert.notEqual(backend.keys[2], backend.keys[0])
    assert.equal(saved(backend.server, '다음 댓글').length, 1)
  })

  it('결과를 모른 뒤 내용을 고쳐 다시 등록하면 새 키이고 고친 댓글이 저장된다', async () => {
    const backend = await idempotentBackend()
    backend.server.failNext({ method: 'POST', path: '/posts/11/comments', kind: 'lost' })
    const { view, submit } = await open(backend)
    await submit('처음 쓴 댓글')
    await submit('전혀 다른 댓글')
    assert.notEqual(backend.keys[1], backend.keys[0])
    assert.equal(saved(backend.server, '전혀 다른 댓글').length, 1)
    assert.match(squash(view.host), /0 \/ 500자/)
  })

  it('서버가 거절한 뒤에는 같은 내용이어도 새 키다', async () => {
    const backend = await idempotentBackend()
    backend.server.failNext({ method: 'POST', path: '/posts/11/comments', code: 'AUTH_FORBIDDEN' })
    const { submit } = await open(backend)
    await submit('거절됐다가 다시 보내는 댓글')
    await submit()
    assert.equal(backend.keys.length, 2)
    assert.match(backend.keys[1], KEY_SHAPE)
    assert.notEqual(backend.keys[1], backend.keys[0])
    assert.equal(saved(backend.server, '거절됐다가 다시 보내는 댓글').length, 1)
  })

  it('성공한 뒤에는 같은 내용이어도 새 키다', async () => {
    const backend = await idempotentBackend()
    const { submit } = await open(backend)
    await submit('두 번 쓰는 댓글')
    await submit('두 번 쓰는 댓글')
    assert.notEqual(backend.keys[1], backend.keys[0])
    assert.equal(saved(backend.server, '두 번 쓰는 댓글').length, 2)
  })

  it('처음 만든 댓글이 삭제돼 COMMENT_NOT_FOUND를 받으면 다음 등록은 새 키로 저장된다', async () => {
    const backend = await idempotentBackend()
    backend.server.failNext({ method: 'POST', path: '/posts/11/comments', kind: 'lost' })
    const { view, submit } = await open(backend)
    await submit('지워졌다가 다시 쓰는 댓글')
    await backend.api.deleteComment(11, saved(backend.server, '지워졌다가 다시 쓰는 댓글')[0].commentId)
    await submit() // 같은 키: 삭제된 댓글이라 404
    assert.equal(backend.keys[1], backend.keys[0])
    await submit()
    assert.notEqual(backend.keys[2], backend.keys[1])
    assert.equal(saved(backend.server, '지워졌다가 다시 쓰는 댓글').filter((c) => !c.deleted).length, 1)
    assert.match(squash(view.host), /0 \/ 500자/)
  })

  it('다른 글로 옮기면 새 키다', async () => {
    const backend = await idempotentBackend()
    backend.server.failNext({ method: 'POST', path: '/posts/11/comments', kind: 'lost' })
    const { props, submit } = await open(backend)
    await submit('첫 글의 댓글')
    props.postId = 14
    await settle()
    await submit('다른 글의 댓글')
    assert.match(backend.keys[1], KEY_SHAPE)
    assert.notEqual(backend.keys[1], backend.keys[0])
    assert.equal(saved(backend.server, '다른 글의 댓글')[0].postId, 14)
  })
})
