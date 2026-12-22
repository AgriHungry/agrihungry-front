import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'

/**
 * SCRUM-103: 프로필·회원정보의 시안 v2 모바일 배치(D1~D6). 값은 전부 합성이다.
 * 실제 SFC를 DOM 없는 렌더러에 그린다(boardMobile.test.mjs와 같은 방식). 폭에 따른 보임·숨김은 CSS 원문을 확인하고
 * 실제 배치는 브라우저로 따로 확인한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const mobileRules = () => read('src/styles/base.css').split('@media (max-width: 767px) {').slice(1).map((s) => s.slice(0, s.indexOf('\n}'))).join('\n')

const STUBS = {
  profileSource: `export const loadProfileSource = async () => ({ kind: 'mock', notice: null, api: globalThis.__profile.api })`,
  profileImageSource: `export const loadProfileImageSource = async () => ({ kind: 'mock', notice: null, api: globalThis.__profile.imageApi })`,
  appSession: `
    const listeners = new Set()
    export const authSession = {
      getState: () => ({ status: globalThis.__profile.auth, busy: null, notice: null }),
      subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    }
    export const emit = () => listeners.forEach((fn) => fn(authSession.getState()))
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
    getRootNode: () => globalThis.document,
    closest: () => null,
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
let components
let cleanup = []

async function clientComponent(rel) {
  const [{ compile }, { parse }, { default: Component }] = await Promise.all([
    import('@vue/compiler-dom'),
    import('@vue/compiler-sfc'),
    vite.ssrLoadModule(`/${rel}`),
  ])
  const { code } = compile(parse(read(rel)).descriptor.template.content, {
    mode: 'function',
    hoistStatic: false,
    // ProfileTabPanel의 두 갈래가 같은 key를 쓰는 기존 코드(29)는 dev 컴파일러만 문제 삼는다. 그 밖의 오류는 던진다.
    onError: (error) => {
      if (error.code !== 29) throw error
    },
  })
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
        name: 'test-profile-stubs',
        enforce: 'pre',
        resolveId: (source) => {
          const name = source.replaceAll('\\', '/').match(/\/(profileSource|profileImageSource|appSession)(\.js)?$/)?.[1]
          return name ? `\0stub:${name}` : null
        },
        load: (id) => (id.startsWith('\0stub:') ? STUBS[id.slice('\0stub:'.length)] : null),
      },
    ],
  })
  Vue = await import('vue')
  const files = [
    'src/components/common/ApiErrorState.vue',
    'src/components/common/AsyncContent.vue',
    'src/components/common/ConfirmDialog.vue',
    'src/components/common/EmptyState.vue',
    'src/components/common/ErrorState.vue',
    'src/components/common/LoadingState.vue',
    'src/components/common/SkeletonBlock.vue',
    'src/components/common/UiIcon.vue',
    'src/components/board/PostPager.vue',
    'src/components/board/PostRows.vue',
    'src/components/auth/AuthTopBar.vue',
    'src/components/profile/FollowButton.vue',
    'src/components/profile/MemberRelationList.vue',
    'src/components/profile/ProfilePostList.vue',
    'src/components/profile/ProfileSummary.vue',
    'src/components/profile/ProfileTabPanel.vue',
    'src/components/profile/ProfileEditForm.vue',
    'src/components/profile/ProfileImageSection.vue',
    'src/components/profile/MyProfilePanel.vue',
    'src/components/profile/PublicProfilePanel.vue',
    'src/views/profile/MemberProfileView.vue',
  ]
  const loaded = await Promise.all(files.map(clientComponent))
  components = Object.fromEntries(files.map((rel, i) => [rel.match(/(\w+)\.vue$/)[1], loaded[i]]))
})
after(() => vite?.close())
afterEach(() => {
  for (const done of cleanup) done()
  cleanup = []
  delete globalThis.document
  delete globalThis.window
  delete globalThis.matchMedia
  delete globalThis.__profile
})

const ME = {
  memberId: 100,
  nickname: '합성농부',
  bio: '합성 소개',
  profileImageUrl: null,
  email: 'synthetic@example.test',
  createdAt: '2026-11-20T00:00:00Z',
  postCount: 2,
  receivedLikeCount: 3,
  followingCount: 4,
  followerCount: 5,
}
const emptyPage = { content: [], page: 1, size: 20, totalElements: 0, totalPages: 0 }

async function settle() {
  for (let i = 0; i < 10; i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
    await Vue.nextTick()
  }
}

async function mount(name, { url = '/profile', props, api = {}, imageApi = {}, narrow = true } = {}) {
  const { createRouter, createMemoryHistory, RouterView } = await import('vue-router')
  const host = element('root')
  const body = element('body')
  globalThis.document = { activeElement: body, body, documentElement: { style: { overflow: '' } } }
  globalThis.window = Object.assign(new EventTarget(), { scrollTo() {} })
  globalThis.matchMedia = (query) => ({ matches: query === '(max-width: 767px)' && narrow, addEventListener() {}, removeEventListener() {} })
  const updates = []
  globalThis.__profile = {
    auth: 'authenticated',
    imageApi,
    api: {
      getMe: async () => ({ ...ME }),
      updateMe: async (patch) => (updates.push(patch), { ...ME, ...patch }),
      listMemberPosts: async () => emptyPage,
      listLikedPosts: async () => emptyPage,
      getMember: async () => ({ ...ME, joinedAt: '2026-11-20', isMe: false, isFollowing: false }),
      ...api,
    },
  }
  const blank = { render: () => null }
  const page = { render: () => Vue.h(components[name], typeof props === 'function' ? props() : props) }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: blank },
      { path: '/board', name: 'board', component: blank },
      { path: '/login', name: 'login', component: blank },
      { path: '/notifications', name: 'notifications', component: blank },
      { path: '/profile', name: 'profile', component: name === 'MyProfilePanel' ? page : blank },
      { path: '/board/posts/:postId', name: 'post-detail', component: blank },
      { path: '/profile/password', name: 'profile-password', component: blank },
      { path: '/profile/withdrawal', name: 'profile-withdrawal', component: blank },
      { path: '/members/:memberId', name: 'member-profile', component: name === 'MemberProfileView' ? page : blank },
    ],
  })
  await router.push('/board')
  await router.push(url)
  const app = Vue.createRenderer(nodeOps).createApp({ render: () => Vue.h(RouterView) })
  const pinia = createPinia()
  app.use(pinia).use(router)
  // 컴파일한 템플릿은 자식 컴포넌트를 이름으로 찾는다(boardMobile.test.mjs와 같다).
  for (const [key, component] of Object.entries(components)) app.component(key, component)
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

  const one = (selector) => host.querySelector(selector)
  const all = (selector) => host.querySelectorAll(selector)
  const fire = async (node, handler, extra = {}) => {
    const event = { target: node, currentTarget: node, defaultPrevented: false, preventDefault() { event.defaultPrevented = true }, stopPropagation() {}, ...extra }
    for (const fn of [node.props[handler]].flat()) fn(event)
    await settle()
  }
  const click = async (node) => {
    node.focus()
    await fire(node, 'onClick', { button: 0 })
  }
  const button = (label, within = host) => within.querySelectorAll('button').find((n) => squash(n) === label) ?? null
  const link = (label) => all('a').find((n) => squash(n) === label) ?? null
  const type = async (id, value) => {
    findAll(host, (n) => n.props.id === id)[0].props['onUpdate:modelValue'](value)
    await settle()
  }
  const go = async (to) => {
    router.push(to)
    await settle()
  }
  const path = () => router.currentRoute.value.fullPath
  return { host, router, one, all, fire, click, button, link, type, go, path, updates, dialog: () => one('dialog') }
}

const myProfile = () => mount('MyProfilePanel', { props: () => ({ api: globalThis.__profile.api }) })

describe('"← 뒤로" 목적지 규칙 (router/profileBack.js)', () => {
  async function run(name, previous, ...args) {
    const rules = await vite.ssrLoadModule('/src/router/profileBack.js')
    const { createRouter, createMemoryHistory } = await import('vue-router')
    const blank = { render: () => null }
    const route = (path, routeName, meta = {}) => ({ path, name: routeName, meta, component: blank })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        route('/', 'home'),
        route('/board', 'board'),
        route('/board/posts/:postId', 'post-detail'),
        route('/login', 'login', { guestOnly: true }),
        route('/signup', 'signup', { guestOnly: true }),
        route('/auth/oauth/callback', 'oauth-callback'),
        route('/profile', 'profile', { requiresAuth: true }),
        route('/profile/password', 'profile-password', { requiresAuth: true }),
        route('/profile/withdrawal', 'profile-withdrawal', { requiresAuth: true }),
        route('/members/:memberId', 'member-profile'),
      ],
    })
    await router.push('/')
    router.options.history.state.back = previous
    const moves = []
    router.back = () => moves.push('back')
    router.replace = (to) => moves.push(to.name)
    rules[name](router, ...args)
    return moves
  }

  it('비밀번호 변경·탈퇴: 직전이 내 프로필(탭 포함)이면 그 이력으로, 아니면 지금 이력을 내 프로필로 바꾼다', async () => {
    for (const previous of ['/profile', '/profile?tab=liked&page=2']) {
      assert.deepEqual(await run('backToMyProfile', previous), ['back'], previous)
    }
    for (const previous of [null, undefined, '/', '/login?redirect=%2Fprofile%2Fpassword', '/profile/password', '/profile/withdrawal']) {
      assert.deepEqual(await run('backToMyProfile', previous), ['profile'], String(previous))
    }
  })

  it('회원 프로필: 앱 안의 직전 화면으로, 직전이 없으면 게시판', async () => {
    for (const signedIn of [true, false]) {
      for (const previous of ['/', '/board?category=PEST', '/board/posts/11', '/members/7?tab=followers']) {
        assert.deepEqual(await run('leaveMemberProfile', previous, { signedIn }), ['back'], previous)
      }
      assert.deepEqual(await run('leaveMemberProfile', null, { signedIn }), ['board'])
    }
  })

  it('회원 프로필: 가드가 되돌려 보내는 화면으로는 돌아가지 않는다 (순환 없음)', async () => {
    for (const previous of ['/login', '/signup', '/auth/oauth/callback']) {
      assert.deepEqual(await run('leaveMemberProfile', previous, { signedIn: true }), ['board'], previous)
    }
    for (const previous of ['/profile', '/profile/password', '/auth/oauth/callback']) {
      assert.deepEqual(await run('leaveMemberProfile', previous, { signedIn: false }), ['board'], previous)
    }
    assert.deepEqual(await run('leaveMemberProfile', '/profile', { signedIn: true }), ['back'])
    assert.deepEqual(await run('leaveMemberProfile', '/login?redirect=%2Fprofile', { signedIn: false }), ['back'])
  })
})

describe('위 줄과 meta.focused', () => {
  it('회원 프로필·비밀번호 변경·탈퇴만 meta.focused이고 내 프로필은 헤더·하단 탭이 있다', () => {
    const router = read('src/router/index.js')
    const route = (name) => router.match(new RegExp(`name: '${name}',[\\s\\S]*?meta: \\{[^}]*\\}`))[0]
    for (const name of ['member-profile', 'profile-password', 'profile-withdrawal']) assert.match(route(name), /focused: true/, name)
    assert.doesNotMatch(route('profile'), /focused/)
  })

  it('비밀번호 변경·탈퇴의 위 줄 "← 뒤로"는 backToMyProfile에 이어지고, 아래 "프로필로 돌아가기"는 768px 이상 전용이다', () => {
    for (const rel of ['src/views/profile/PasswordChangeView.vue', 'src/views/profile/WithdrawalView.vue']) {
      const view = read(rel)
      assert.match(view, /<AuthTopBar @back="backToMyProfile\(router\)">\s*<h1 id="page-title" class="page-title post-topbar__title">/, rel)
      assert.match(view, /class="form-footer form-footer--back only-wide"/, rel)
      assert.match(view, /class="page auth-page[^"]* profile-screen"/, rel)
    }
    assert.match(mobileRules(), /\.profile-screen \{\s*display: flex;/, '위 줄이 고정되려면 grid 칸 안이면 안 된다')
  })

  it('회원 프로필: 위 줄의 제목은 남·본인·없는(탈퇴한) 회원 모두 "프로필"(v5.1 시안). "← 뒤로"는 직전 화면', async () => {
    const { ApiError } = await vite.ssrLoadModule('/src/api/ApiError.js')
    const missing = async () => {
      throw new ApiError({ kind: 'http', status: 404, code: 'MEMBER_NOT_FOUND' })
    }
    const member = { ...ME, joinedAt: '2026-11-20', isFollowing: false }
    for (const getMember of [async () => ({ ...member, isMe: false }), async () => ({ ...member, isMe: true }), missing]) {
      const view = await mount('MemberProfileView', { url: '/members/100', api: { getMember } })
      const bar = view.one('.auth-topbar')
      assert.equal(squash(bar.querySelector('h1')), '프로필')
      assert.equal(squash(bar.querySelector('button')), '← 뒤로')
      view.router.options.history.state.back = '/board'
      const moves = []
      view.router.back = () => moves.push('back')
      await view.click(bar.querySelector('button'))
      assert.deepEqual(moves, ['back'])
    }
  })
})

describe('내 프로필 (D1)', () => {
  it('제목 "프로필" → 카드(숫자 4칸, 수정) → 계정 메뉴 → 글 탭 순서다', async () => {
    const view = await myProfile()
    const text = squash(view.host)
    let at = -1
    // PC에서는 왼쪽(요약·메뉴)과 오른쪽(글)이 나란하고, 모바일에서는 이 순서로 쌓인다.
    for (const needle of ['프로필', '합성농부', '수정', '작성 글', '받은 좋아요', '팔로잉', '4', '팔로워', '5', '알림', '공개 프로필 보기', '비밀번호 변경', '회원 탈퇴 안내 보기', '내가 쓴 글', '좋아요 누른 글']) {
      const next = text.indexOf(needle, at + 1)
      assert.ok(next > at, needle)
      at = next
    }
    assert.equal(view.all('dt').length, 4)
    assert.doesNotMatch(text, /출하 지켜보기/, '지켜보기 스위치가 꺼져 있으면 메뉴에 그 줄이 없다')
    assert.equal(view.button('로그아웃'), null, '로그아웃은 헤더의 계정 메뉴에만 있다')
    assert.ok(view.all('a').filter((a) => squash(a) === '회원 탈퇴 안내 보기').every((a) => a.props.href === '/profile/withdrawal'))
  })

  const startEdit = (view) => view.click(view.button('수정'))

  it('"수정"을 누르면 카드가 그 자리에서 수정 상태가 된다: 별명에 초점, 요약 내용은 숨고 나머지는 남는다', async () => {
    const view = await myProfile()
    assert.equal(view.one('form'), null)
    await startEdit(view)
    const editor = view.one('.profile-editor')
    assert.equal(squash(editor.querySelector('h2')), '프로필 수정')
    assert.equal(globalThis.document.activeElement.props.id, 'profile-nickname')
    assert.equal(view.one('.profile-summary'), null)
    assert.equal(view.button('수정'), null)
    assert.doesNotMatch(squash(editor), /가입일|synthetic@example|받은 좋아요/)
    assert.match(squash(editor), /사진 바꾸기.*별명 \(닉네임\).*자기소개.*취소.*저장/)
    assert.match(squash(editor), /255자 이하/)
    assert.ok(view.one('.profile-menu') && view.one('.profile-tabs'), '메뉴와 글 목록은 그대로')
    assert.equal(view.button('사진 지우기'), null, '사진이 없으면 지우기가 없다')
    assert.equal(view.button('이 이미지로 바꾸기'), null)
    const css = read('src/styles/base.css')
    assert.doesNotMatch(css, /profile-manage|profile-edit-card|profile-edit-topbar|profile-unsaved/)
    assert.match(css, /\.profile-editor \.form \.field textarea\.input \{\s*height: 88px;/)
    assert.match(css, /\.profile-edit__actions \{[^}]*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 2fr\);/)
  })

  it('"취소"는 확인 없이 입력을 버리고 닫으며 "수정"에 초점이 돌아간다', async () => {
    const view = await myProfile()
    await startEdit(view)
    assert.equal(view.button('저장').props.disabled, true)
    await view.type('profile-nickname', '새농부')
    assert.equal(view.button('저장').props.disabled, false)
    await view.click(view.button('취소'))
    assert.equal(view.one('form'), null)
    assert.equal(view.dialog(), null)
    assert.equal(globalThis.document.activeElement, view.button('수정'))
    assert.deepEqual(view.updates, [])
    assert.doesNotMatch(squash(view.host), /저장하지 않은 수정 내용/)
    assert.equal(unloadAsks(), false)
    await view.go('/profile/password')
    assert.equal(view.dialog(), null)
    await view.go('/profile')
    await startEdit(view)
    assert.equal(view.button('저장').props.disabled, true, '다시 열면 저장된 값')
  })

  it('저장에 성공하면 닫히고 카드가 새 값을 보이며, 안내를 읽어 주고 "수정"에 초점', async () => {
    const view = await myProfile()
    await startEdit(view)
    await view.type('profile-nickname', '새농부')
    await view.fire(view.one('form'), 'onSubmit')
    assert.deepEqual(view.updates, [{ nickname: '새농부' }])
    assert.equal(view.one('form'), null)
    assert.equal(squash(view.one('.profile-summary').querySelector('h2')), '새농부')
    assert.ok(view.all('p').some((p) => p.props.role === 'status' && squash(p) === '내 정보를 저장했습니다.'))
    assert.equal(globalThis.document.activeElement, view.button('수정'))
  })

  it('저장 오류: 수정 상태와 입력이 남고 그 칸에 안내와 초점', async () => {
    const { ApiError } = await vite.ssrLoadModule('/src/api/ApiError.js')
    const view = await mount('MyProfilePanel', {
      props: () => ({ api: globalThis.__profile.api }),
      api: { updateMe: async () => { throw new ApiError({ kind: 'http', status: 409, code: 'NICKNAME_DUPLICATED' }) } },
    })
    await startEdit(view)
    await view.type('profile-nickname', '새농부')
    await view.fire(view.one('form'), 'onSubmit')
    assert.match(squash(view.one('.profile-editor')), /이미 사용 중인 닉네임입니다\./)
    assert.equal(globalThis.document.activeElement.props.id, 'profile-nickname')
    assert.equal(view.button('저장').props.disabled, false)
  })

  it('공개 프로필에는 내가 볼 때를 포함해 "수정" 버튼이 없다', async () => {
    for (const isMe of [false, true]) {
      const getMember = async () => ({ ...ME, joinedAt: '2026-11-20', isMe, isFollowing: false })
      const view = await mount('MemberProfileView', { url: '/members/100', api: { getMember } })
      assert.ok(view.one('.profile-summary'))
      assert.equal(view.button('수정'), null)
      assert.equal(view.one('.profile-edit-button'), null)
    }
  })

  it('글 쪽을 넘기는 동안에는 이전 줄이 그대로 있고, 뼈대로 바꾸지 않는다', async () => {
    const post = (id) => ({
      postId: id, category: 'FREE', item: null, title: `합성 글 ${id}`, excerpt: '합성 본문', thumbnailUrl: null,
      author: { memberId: 100, nickname: '합성농부', withdrawn: false }, createdAt: '2026-12-01T00:00:00Z', edited: false,
      viewCount: 0, likeCount: 0, commentCount: 0,
    })
    let release
    const listMemberPosts = (memberId, { page }) =>
      page === 1
        ? Promise.resolve({ content: [post(1)], page: 1, size: 20, totalElements: 21, totalPages: 2 })
        : new Promise((resolve) => (release = () => resolve({ content: [post(2)], page: 2, size: 20, totalElements: 21, totalPages: 2 })))
    const view = await mount('MyProfilePanel', {
      props: () => ({ api: globalThis.__profile.api }),
      api: { listMemberPosts },
    })
    await view.go('/profile?page=2')
    assert.match(squash(view.host), /합성 글 1/)
    assert.doesNotMatch(squash(view.host), /글을 불러오는 중입니다/)
    release()
    await settle()
    assert.match(squash(view.host), /합성 글 2/)
  })

  it('팔로워·팔로잉 화면(?tab=)은 위 줄에 별명, 그 아래 두 탭만 둔다', async () => {
    const view = await myProfile()
    await view.go('/profile?tab=followers')
    assert.equal(squash(view.one('.profile-relations-topbar').querySelector('h2')), '합성농부')
    assert.ok(view.one('.profile-page--relations'))
    const tabs = squash(view.one('.profile-tabs').querySelector('nav'))
    assert.match(tabs, /팔로워\s*5\s*팔로잉\s*4/)
    assert.doesNotMatch(tabs, /내가 쓴 글/)
    assert.match(mobileRules(), /\.profile-page--relations > \.profile-side,\s*\.profile-page--relations > \.profile-page__title \{\s*display: none;/)
  })
})

describe('프로필 수정의 "저장" 하나로 고른 사진까지 (SCRUM-169)', () => {
  const NEW_URL = 'https://example.test/new.png'
  const gate = () => {
    let open
    const promise = new Promise((resolve) => (open = resolve))
    return { promise, open }
  }
  /** 요청 순서를 calls에 남긴다. replace·updateMe를 주면 그 동작으로 바꾼다(성공 값은 여기서 만든다). */
  async function editing({ replace, updateMe, photoUrl = null, remove } = {}) {
    const calls = []
    let saved = { ...ME, profileImageUrl: photoUrl }
    const view = await mount('MyProfilePanel', {
      props: () => ({ api: globalThis.__profile.api }),
      api: {
        getMe: async () => ({ ...saved }),
        updateMe: async (patch) => {
          calls.push(['patch', patch])
          await updateMe?.()
          return (saved = { ...saved, ...patch })
        },
      },
      imageApi: {
        replace: async (file) => {
          calls.push(['photo', file.name])
          await replace?.()
          saved = { ...saved, profileImageUrl: NEW_URL }
          return { profileImageUrl: NEW_URL }
        },
        remove: async () => {
          calls.push(['remove'])
          await remove?.()
          saved = { ...saved, profileImageUrl: null }
        },
      },
    })
    await view.click(view.button('수정'))
    const input = () => view.one('input[type="file"]')
    const pick = () => view.fire(input(), 'onChange', { target: { files: [new File(['x'], 'synthetic.png', { type: 'image/png' })], value: '' } })
    const submit = () => view.fire(view.one('form'), 'onSubmit')
    const field = (id) => view.one(`${id === 'profile-bio' ? 'textarea' : 'input'}[id="${id}"]`)
    return { ...view, calls, input, pick, submit, field }
  }
  const failNetwork = async () => {
    const { ApiError } = await vite.ssrLoadModule('/src/api/ApiError.js')
    throw new ApiError({ kind: 'network' })
  }
  const failDuplicated = async () => {
    const { ApiError } = await vite.ssrLoadModule('/src/api/ApiError.js')
    throw new ApiError({ kind: 'http', status: 409, code: 'NICKNAME_DUPLICATED' })
  }
  const avatarSrc = (view) => view.one('img.avatar')?.props.src

  it('사진만 골라도 "저장"이 켜지고, 따로 올리는 버튼은 없다. "선택 취소"하면 다시 꺼진다', async () => {
    const view = await editing()
    assert.equal(view.button('저장').props.disabled, true)
    await view.pick()
    assert.equal(view.button('저장').props.disabled, false)
    assert.equal(view.button('이 이미지로 바꾸기'), null)
    assert.match(squash(view.one('.profile-editor')), /저장을 누르면 이 사진으로 바뀝니다\./)
    await view.click(view.button('선택 취소'))
    assert.equal(view.button('저장').props.disabled, true)
    assert.equal(avatarSrc(view), undefined)
    assert.deepEqual(view.calls, [])
  })

  it('"사진 지우기"는 사진 칸의 "사진 바꾸기" 아래에 있고, 확인은 아래 전체 폭 자리에 보인다', async () => {
    const view = await editing({ photoUrl: NEW_URL })
    const area = () => view.one('.profile-photo__pickarea')
    const actions = () => view.one('.profile-photo__actions')
    const remove = () => view.button('사진 지우기')
    assert.equal(remove().parent, area())
    assert.match(squash(area()), /사진 바꾸기 ?사진 지우기/)
    assert.equal(actions(), null, '고른 사진도 확인도 없으면 아래 줄이 없다')

    await view.click(remove())
    assert.equal(remove(), null)
    assert.equal(actions().parent.props.class, 'profile-photo__extra')
    assert.match(squash(actions()), /^프로필 이미지를 삭제할까요\? ?삭제 ?취소$/)

    await view.click(view.button('취소', actions()))
    assert.equal(actions(), null)
    assert.equal(remove().parent, area())

    await view.pick()
    assert.equal(remove().parent, area())
    assert.equal(view.button('선택 취소').parent, actions())
    await view.click(view.button('선택 취소'))

    await view.click(remove())
    await view.click(view.button('삭제'))
    assert.deepEqual(view.calls, [['remove']])
    assert.equal(remove(), null)
    assert.equal(actions(), null)

    const css = read('src/styles/base.css')
    assert.match(css, /\.profile-photo__remove \{[^}]*min-height: 32px;[^}]*padding: 0;/)
    assert.match(css, /\.profile-photo__pick input \{[^}]*inset: -19px -8px auto;[^}]*height: 44px;/)
    assert.match(css, /\.profile-photo \.profile-photo__pick input\[type='file'\] \{\s*min-height: 0;/)
  })

  it('사진만 저장: M-3만 보내고 닫히며 카드에 새 사진, 저장 안내', async () => {
    const view = await editing()
    await view.pick()
    await view.submit()
    assert.deepEqual(view.calls, [['photo', 'synthetic.png']])
    assert.equal(view.one('form'), null)
    assert.equal(avatarSrc(view), NEW_URL)
    assert.ok(view.all('p').some((p) => p.props.role === 'status' && squash(p) === '내 정보를 저장했습니다.'))
    assert.equal(globalThis.document.activeElement, view.button('수정'))
    assert.equal(unloadAsks(), false)
  })

  it('사진과 글: 사진을 먼저 올리고 그다음 글을 저장한다', async () => {
    const view = await editing()
    await view.pick()
    await view.type('profile-nickname', '새농부')
    await view.submit()
    assert.deepEqual(view.calls, [['photo', 'synthetic.png'], ['patch', { nickname: '새농부' }]])
    assert.equal(view.one('form'), null)
    assert.equal(squash(view.one('.profile-summary').querySelector('h2')), '새농부')
    assert.equal(avatarSrc(view), NEW_URL)
  })

  it('진행 중에는 "저장 중…"이고 버튼·입력이 잠기며 다시 보내지 않는다 (두 단계 모두)', async () => {
    const photo = gate()
    const text = gate()
    const view = await editing({ replace: () => photo.promise, updateMe: () => text.promise })
    await view.pick()
    await view.type('profile-nickname', '새농부')
    const assertLocked = (step) => {
      assert.equal(view.button('저장 중…').props.disabled, true, step)
      assert.equal(view.button('취소').props.disabled, true, step)
      assert.equal(view.input().props.disabled, true, step)
      assert.equal(view.field('profile-nickname').props.readonly, true, step)
      assert.equal(view.field('profile-bio').props.readonly, true, step)
    }
    await view.submit()
    assertLocked('사진')
    assert.equal(view.button('선택 취소').props.disabled, true)
    await view.submit()
    photo.open()
    await settle()
    assertLocked('글')
    assert.equal(view.button('사진 지우기').props.disabled, true)
    await view.submit()
    text.open()
    await settle()
    assert.deepEqual(view.calls.map(([kind]) => kind), ['photo', 'patch'])
    assert.equal(view.one('form'), null)
  })

  it('사진 올리기 실패: 글은 보내지 않고 수정 상태·고른 사진·입력이 남는다', async () => {
    const view = await editing({ replace: failNetwork })
    await view.pick()
    await view.type('profile-nickname', '새농부')
    await view.submit()
    assert.deepEqual(view.calls.map(([kind]) => kind), ['photo'])
    assert.ok(view.one('form'))
    assert.notEqual(squash(view.one('p[id="profile-image-msg"]')), '')
    assert.ok(view.button('선택 취소'))
    assert.equal(view.field('profile-nickname').props.readonly, false)
    assert.equal(view.button('저장').props.disabled, false)
  })

  it('글 저장 실패: 사진은 바뀐 채 수정 상태가 남고, 다시 저장해도 사진은 또 올리지 않는다', async () => {
    const view = await editing({ updateMe: failDuplicated })
    await view.pick()
    await view.type('profile-nickname', '새농부')
    await view.submit()
    assert.ok(view.one('form'))
    assert.equal(avatarSrc(view), NEW_URL)
    assert.equal(view.button('선택 취소'), null)
    assert.match(squash(view.one('.profile-editor')), /프로필 이미지를 바꿨습니다\..*이미 사용 중인 닉네임입니다\./)
    assert.equal(globalThis.document.activeElement.props.id, 'profile-nickname')
    await view.submit()
    assert.deepEqual(view.calls.map(([kind]) => kind), ['photo', 'patch', 'patch'])
  })

  it('화면 검증 오류: 사진도 글도 보내지 않고 첫 오류 칸에 초점', async () => {
    const view = await editing()
    await view.pick()
    await view.type('profile-nickname', '가')
    await view.submit()
    assert.deepEqual(view.calls, [])
    assert.equal(globalThis.document.activeElement.props.id, 'profile-nickname')
    assert.ok(view.button('선택 취소'))
  })

  it('올리는 중에 "나가기"로 떠나면 글 저장 요청은 보내지 않는다', async () => {
    const photo = gate()
    const view = await editing({ replace: () => photo.promise })
    await view.pick()
    await view.type('profile-nickname', '새농부')
    await view.submit()
    await view.go('/profile/password')
    await view.click(view.button('나가기', view.dialog()))
    photo.open()
    await settle()
    assert.deepEqual(view.calls.map(([kind]) => kind), ['photo'])
  })
})

/** 새로고침·탭 닫기를 흉내 낸다. 반환: 브라우저의 기본 나가기 확인이 뜨는지(기본 동작을 막았는지) */
function unloadAsks() {
  const event = new Event('beforeunload', { cancelable: true })
  globalThis.window.dispatchEvent(event)
  return event.defaultPrevented
}

describe('프로필 수정의 이탈 확인 (D4)', () => {
  it('바뀐 것이 없으면 묻지 않고 나간다', async () => {
    const view = await myProfile()
    await view.go('/profile/password')
    assert.equal(view.dialog(), null)
    assert.equal(view.path(), '/profile/password')
  })

  it('바뀐 입력이 있으면 한 번 묻는다: "계속 수정"은 머물고, "나가기"는 가려던 곳으로 간다', async () => {
    const view = await myProfile()
    await view.click(view.button('수정'))
    await view.type('profile-bio', '바꾼 소개')
    await view.go('/profile/withdrawal')
    assert.equal(view.all('dialog').length, 1)
    assert.equal(squash(view.dialog().querySelector('h2')), '수정 중인 내용을 버릴까요?')
    await view.click(view.button('계속 수정', view.dialog()))
    assert.equal(view.dialog(), null)
    assert.equal(view.path(), '/profile')
    await view.go('/profile/withdrawal')
    await view.click(view.button('나가기', view.dialog()))
    assert.equal(view.path(), '/profile/withdrawal')
  })

  it('같은 화면의 탭 이동은 묻지 않고, 저장한 뒤에는 묻지 않는다', async () => {
    const view = await myProfile()
    await view.click(view.button('수정'))
    await view.type('profile-bio', '바꾼 소개')
    await view.go('/profile?tab=liked')
    assert.equal(view.dialog(), null)
    await view.fire(view.one('form'), 'onSubmit')
    assert.deepEqual(view.updates, [{ bio: '바꾼 소개' }])
    await view.go('/board')
    assert.equal(view.dialog(), null)
    assert.equal(view.path(), '/board')
  })

  it('세션이 끝난 뒤의 이동(로그인 화면)은 막지 않는다', async () => {
    const view = await myProfile()
    await view.click(view.button('수정'))
    await view.type('profile-bio', '바꾼 소개')
    globalThis.__profile.auth = 'anonymous'
    const { emit } = await vite.ssrLoadModule('\0stub:appSession')
    emit()
    await view.go('/login')
    assert.equal(view.dialog(), null)
    assert.equal(view.path(), '/login')
  })

  it('새로고침·탭 닫기(SCRUM-105): 바뀐 입력이 있을 때만 막고, 저장·"나가기"·세션 종료 뒤에는 막지 않는다', async () => {
    const saved = await myProfile()
    assert.equal(unloadAsks(), false)
    await saved.click(saved.button('수정'))
    await saved.type('profile-bio', '바꾼 소개')
    assert.equal(unloadAsks(), true)
    await saved.fire(saved.one('form'), 'onSubmit')
    assert.equal(unloadAsks(), false, '저장 뒤')

    const left = await myProfile()
    await left.click(left.button('수정'))
    await left.type('profile-bio', '바꾼 소개')
    await left.go('/profile/withdrawal')
    await left.click(left.button('나가기', left.dialog()))
    assert.equal(left.path(), '/profile/withdrawal')
    assert.equal(unloadAsks(), false, '"나가기"로 떠난 뒤')

    const ended = await myProfile()
    await ended.click(ended.button('수정'))
    await ended.type('profile-bio', '바꾼 소개')
    globalThis.__profile.auth = 'anonymous'
    const { emit } = await vite.ssrLoadModule('\0stub:appSession')
    emit()
    assert.equal(unloadAsks(), false, '세션이 끝난 뒤')
  })

  it('입력·사진·비밀번호를 브라우저 저장소에 두지 않는다', () => {
    for (const rel of ['src/components/profile/MyProfilePanel.vue', 'src/components/profile/ProfileEditForm.vue', 'src/views/profile/PasswordChangeView.vue']) {
      assert.doesNotMatch(read(rel), /(localStorage|sessionStorage)[.\[]/, rel)
    }
  })
})
