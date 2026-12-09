import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'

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
    export const takePostFlash = () => null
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
    PostImageAttachments: 'src/components/board/PostImageAttachments.vue',
    PostFormView: 'src/views/board/PostFormView.vue',
    FollowButton: 'src/components/profile/FollowButton.vue',
    BoardView: 'src/views/board/BoardView.vue',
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

async function mount(name, { url = '/board', props, auth = 'authenticated', narrow = true, api = {} } = {}) {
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
    matches: query === '(max-width: 767px)' && narrow,
    addEventListener: (_, fn) => media.add({ query, fn }),
    removeEventListener: (_, fn) => media.forEach((m) => m.fn === fn && media.delete(m)),
  })
  const calls = { remove: [], deleteComment: [], follow: [], unfollow: [] }
  globalThis.__board = {
    auth,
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
    ],
  })
  if (routed) await router.push('/board') // 브라우저 뒤로 가기로 돌아갈 곳
  await router.push(url)
  const { RouterView } = await import('vue-router')
  const app = Vue.createRenderer(nodeOps).createApp({ render: () => Vue.h(routed ? RouterView : components[name], props) })
  const pinia = createPinia()
  app.use(pinia).use(router)
  for (const [key, component] of Object.entries(components)) app.component(key, component)
  // 언급 자동완성이 있는 입력 칸은 이 검사와 무관하다. 버튼 슬롯만 그린다.
  app.component('CommentField', {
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
  cleanup.push(() => {
    app.unmount()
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
  return { host, errors, calls, router, media, all, one, fire, click, button, focused: () => globalThis.document.activeElement }
}

const openDetail = (over, options = {}) =>
  mount('PostDetailView', {
    url: '/board/posts/11?category=PEST&page=2',
    ...options,
    api: { get: async () => detail(over), ...options.api },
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

  it('남의 글을 지울 수 있는 경우의 삭제 버튼은 767px 이하에서도 숨기지 않는다', async () => {
    const view = await openDetail({ canDelete: true })
    assert.ok(!matches(view.one('.post-actions'), '.post-actions--mine'))
    assert.ok(view.button('삭제하기'))
    assert.match(rules('max-width: 767px'), /\.post-actions--mine \{\s*display: none;/)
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

  it('"닫기"·Esc(cancel 포함)·바깥 누름·넓어짐으로 닫히고, 닫히면 "내 글 관리"로 초점이 돌아온다', async () => {
    const ways = {
      닫기: (view, dialog) => view.click(view.button('닫기', dialog)),
      Esc: (view, dialog) => view.fire(dialog, 'onKeydown', { key: 'Escape' }),
      cancel: (view, dialog) => view.fire(dialog, 'onCancel'),
      바깥: (view, dialog) => view.fire(dialog, 'onClick'),
      넓어짐: async (view) => {
        for (const m of view.media) if (m.query === '(min-width: 768px)') m.fn({ matches: true })
        await settle()
      },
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

  it('768px 이상의 화면 안 "삭제하기"도 같은 창을 연다', async () => {
    const view = await openDetail(MINE)
    const inline = view.button('삭제하기', view.one('.post-actions'))
    await view.click(inline)
    await view.click(view.button('취소', view.one('dialog')))
    assert.ok(view.focused() === inline)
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

  it('작성 칸은 767px 이하에서 목록 위, 768px 이상에서 목록 아래다', async () => {
    const api = { listComments: async () => ({ content: [comment()], page: 1, size: 20, totalElements: 1, totalPages: 1 }) }
    const order = async (narrow) => {
      const view = await mount('PostComments', { narrow, props: { api, postId: 11, commentCount: 1, authenticated: true } })
      return findAll(view.host, (n) => matches(n, '.post-comments__list') || matches(n, '.post-comments__write')).map((n) => n.props.class)
    }
    assert.deepEqual(await order(true), ['post-comments__write', 'post-comments__list'])
    assert.deepEqual(await order(false), ['post-comments__list', 'post-comments__write'])
  })
})

describe('첨부 사진 이전·다음 (C2)', () => {
  const state = (view) => ({
    count: squash(view.one('.post-photos__count')),
    shown: view.all('li').map((li, i) => (matches(li, '.is-off') ? null : i + 1)).filter(Boolean),
    prev: view.one('.post-photos__prev')?.props['aria-disabled'] ?? null,
    next: view.one('.post-photos__next')?.props['aria-disabled'] ?? null,
  })

  it('사진이 1장이면 버튼이 없다', async () => {
    const view = await mount('PostPhotoViewer', { props: { images: images(1) } })
    assert.equal(view.all('button').length, 0)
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
    assert.equal(squash(withPhoto.querySelector('.post-card__photo')), '사진 첨부')
    assert.equal(squash(withPhoto.querySelector('.post-card__stats')), '조회 34 · 좋아요 5 · 댓글 1')
    assert.deepEqual(bare.querySelectorAll('span.post-badge').map(squash), ['자유'])
    assert.equal(bare.querySelector('.post-card__photo'), null)
  })

  it('품목이 3종까지면 칩이 있고, 누르면 주소의 itemId가 바뀌며 page는 1로 돌아간다', async () => {
    const view = await mount('BoardView', { url: '/board?page=2', api: { list, getItems: async () => items(2) } })
    const group = view.one('.board-items')
    assert.deepEqual(group.querySelectorAll('button').map(squash), ['품목 전체', '#품목1', '#품목2'])
    assert.equal(group.querySelector('button').props['aria-pressed'], true)
    await view.click(view.button('#품목2', group))
    assert.equal(view.router.currentRoute.value.fullPath, '/board?itemId=2')
  })

  it('품목이 4종 이상이거나 목록에 없는 품목이 선택돼 있으면 칩 없이 select를 쓴다(가로 스크롤 없음)', async () => {
    for (const [url, n] of [['/board', 4], ['/board?itemId=99', 2], ['/board', 0]]) {
      const view = await mount('BoardView', { url, api: { list, getItems: async () => items(n) } })
      assert.equal(view.one('.board-items'), null, `${url} ${n}`)
      assert.ok(!matches(view.one('.board-selects'), '.board-selects--chips'))
    }
    const css = rules('max-width: 767px')
    assert.match(css, /\.board-selects--chips \.board-selects__item \{\s*display: none;/)
    assert.doesNotMatch(css, /overflow-x: (auto|scroll)/)
  })

  it('767px 이하의 페이지 이동은 줄바꿈하지 않는다', () => {
    assert.match(rules('max-width: 767px'), /\.board \.board-pager \{\s*flex-wrap: nowrap;/)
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
    assert.equal(router.match(/focused: true/g).length, 12)
    assert.match(read('src/App.vue'), /'app-header--focused': route\.meta\.focused/)
    assert.match(rules('max-width: 767px'), /\.app-header--focused \{\s*display: none;/)
    const view = await openDetail({})
    const back = view.one('.board-back').querySelector('a')
    assert.match(squash(back), /← 뒤로$/)
    assert.equal(back.props.href, '/board?category=PEST&page=2')
  })

  it('SCRUM-105: 알림 목록에서 온 상세의 "← 뒤로"만 이력으로 돌아가고, 그 밖의 진입은 게시판 목록이다', async () => {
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
    assert.deepEqual(await press('/notifications'), { backs: 1, path: detailPath })
    // 직접 접근·게시판·이전/다음 글·다른 화면, redirect 쿼리나 외부 주소는 목적지가 되지 않는다
    for (const previous of [null, undefined, '/board', '/board/posts/10', '/members/7', '/board?redirect=%2Fnotifications', 'https://evil.example/notifications']) {
      assert.deepEqual(await press(previous), { backs: 0, path: list }, String(previous))
    }
    // 768px 이상의 "게시판 목록으로"는 알림에서 왔어도 목록으로 간다
    assert.deepEqual(await press('/notifications', { narrow: false }), { backs: 0, path: list })
    // 새 탭 열기(Ctrl+누름)는 링크에 맡긴다
    assert.deepEqual(await press('/notifications', { extra: { ctrlKey: true } }), { backs: 0, path: detailPath })
  })

  it('작성·수정의 위 줄 저장 버튼은 같은 폼을 제출하고 같은 조건으로 꺼진다', () => {
    const form = read('src/views/board/PostFormView.vue')
    assert.match(form, /<form v-else id="post-editor"/)
    assert.match(form, /type="submit"\s+form="post-editor"\s+:disabled="submitting \|\| sessionLost \|\| attachments\?\.isBusy\(\)"/)
    assert.match(form, /:id="index === 0 \? 'post-category' : undefined"/, '검증 실패 때 초점이 갈 곳')
    assert.match(form, /:id="index === 0 \? 'post-itemId' : undefined"/)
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
  const pick = (name, value) => set(radio(name, value), value)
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
