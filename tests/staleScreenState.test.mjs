import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'

/**
 * SCRUM-175: 화면이 재사용될 때(query·id만 바뀜) 앞의 안내·확인 창이 남지 않는지. 값은 전부 합성이다.
 * 실제 SFC를 DOM 없는 렌더러에 그린다(tests/boardMobile.test.mjs와 같은 방식).
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

const source = (kind, loader) => `
  export const ${loader} = async () => globalThis.__stale.source
  export const set${kind}Flash = (message) => (globalThis.__stale.pending = message)
  export const take${kind}Flash = () => {
    const message = globalThis.__stale.pending
    globalThis.__stale.pending = null
    return message
  }
`
const STUBS = {
  challengeSource: source('Challenge', 'loadChallengeSource'),
  watchSource: source('Watch', 'loadWatchSource'),
  watchCatalog: 'export const loadWatchCatalogSource = async () => null',
  appSession: `
    export const authSession = {
      getState: () => ({ status: globalThis.__stale.auth, busy: null, notice: null }),
      subscribe: () => () => {},
    }
  `,
}

/* ---- 기록용 DOM ---- */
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
    isConnected: true,
    addEventListener() {},
    removeEventListener() {},
    focus: () => (globalThis.document.activeElement = node),
    showModal() {},
    close() {},
    contains: (other) => findAll(node, (n) => n === other).length > 0,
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
        name: 'test-stale-stubs',
        enforce: 'pre',
        resolveId: (id) => {
          const name = id.replaceAll('\\', '/').match(/\/(challengeSource|watchSource|watchCatalog|appSession)(\.js)?$/)?.[1]
          return name ? `\0stub:${name}` : null
        },
        load: (id) => (id.startsWith('\0stub:') ? STUBS[id.slice('\0stub:'.length)] : null),
      },
    ],
  })
  Vue = await import('vue')
  const files = {
    AsyncContent: 'src/components/common/AsyncContent.vue',
    ConfirmDialog: 'src/components/common/ConfirmDialog.vue',
    EmptyState: 'src/components/common/EmptyState.vue',
    ErrorState: 'src/components/common/ErrorState.vue',
    LoadingState: 'src/components/common/LoadingState.vue',
    SkeletonBlock: 'src/components/common/SkeletonBlock.vue',
    UiIcon: 'src/components/common/UiIcon.vue',
    FormSheet: 'src/components/common/FormSheet.vue',
    PageBar: 'src/components/common/PageBar.vue',
    ChallengeDetailView: 'src/views/challenges/ChallengeDetailView.vue',
    ChallengesView: 'src/views/challenges/ChallengesView.vue',
    WatchGroupDetailView: 'src/views/watch/WatchGroupDetailView.vue',
    WatchGroupManageSheet: 'src/components/watch/WatchGroupManageSheet.vue',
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
  delete globalThis.__stale
})

async function settle() {
  for (let i = 0; i < 8; i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
    await Vue.nextTick()
  }
}

async function mount(name, { url, api, pending = null, auth = 'authenticated' }) {
  const { createRouter, createMemoryHistory } = await import('vue-router')
  const host = element('root')
  const body = element('body')
  globalThis.document = { activeElement: body, body, documentElement: { style: { overflow: '' } } }
  globalThis.window = Object.assign(new EventTarget(), { history: { state: null } })
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  globalThis.__stale = { auth, pending, source: { kind: 'mock', notice: null, api } }
  const blank = { render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/challenges', name: 'challenges', component: blank },
      { path: '/challenges/new', name: 'challenge-new', component: blank },
      { path: '/challenges/:challengeId', name: 'challenge-detail', component: blank },
      { path: '/watch', name: 'watch-groups', component: blank },
      { path: '/watch/:groupId', name: 'watch-group', component: blank },
      { path: '/login', name: 'login', component: blank },
      { path: '/', name: 'home', component: blank },
    ],
  })
  await router.push(url)
  const app = Vue.createRenderer(nodeOps).createApp({ render: () => Vue.h(components[name]) })
  const pinia = createPinia()
  app.use(pinia).use(router)
  for (const [key, component] of Object.entries(components)) app.component(key, component)
  app.directive('seg-slider', {})
  app.provide(Symbol.for('v-scx'), {})
  const errors = []
  app.config.errorHandler = (error) => errors.push(error)
  app.config.warnHandler = () => {}
  app.mount(host)
  cleanup.push(() => {
    app.unmount()
    disposePinia(pinia)
  })
  await settle()
  assert.deepEqual(errors, [])

  const all = (tag) => findAll(host, (n) => n.tag === tag)
  const byClass = (name) => findAll(host, (n) => String(n.props.class ?? '').split(' ').includes(name))[0] ?? null
  const button = (label) => all('button').find((n) => squash(n) === label) ?? null
  const click = async (node) => {
    node.focus()
    const event = { button: 0, target: node, currentTarget: node, preventDefault() {}, stopPropagation() {} }
    for (const fn of [node.props.onClick].flat()) fn(event)
    await settle()
  }
  const go = async (to) => {
    await router.push(to)
    await settle()
  }
  const dialogTitles = () => all('dialog').map((d) => squash(findAll(d, (n) => n.tag === 'h2')[0]))
  return { all, byClass, button, click, go, dialogTitles }
}

/* ---- 챌린지 상세 ---- */
const challenge = (challengeId) => ({
  challengeId,
  title: `합성 챌린지 ${challengeId}`,
  description: '합성 설명',
  imageUrl: null,
  startDate: '2026-01-01',
  endDate: '2099-12-31',
  goalCount: 3,
  status: 'ONGOING',
  participantCount: 1,
  deleted: false,
  canDelete: true,
  my: { status: 'JOINED', checkinCount: 0, checkedInToday: false },
})

describe('챌린지 상세: 확인 창은 연 챌린지에만 남는다', () => {
  for (const [option, confirm, title] of [
    ['챌린지 그만두기', '그만두기', '챌린지를 그만둘까요?'],
    ['챌린지 삭제하기', '삭제하기', '이 챌린지를 삭제할까요?'],
  ]) {
    it(`"${title}"를 연 채 다른 챌린지로 가면 닫히고 요청이 나가지 않는다`, async () => {
      const requests = []
      const view = await mount('ChallengeDetailView', {
        url: '/challenges/7',
        api: {
          get: async (id) => challenge(id),
          listCheckins: async () => [],
          quit: async (id) => requests.push(['quit', id]),
          remove: async (id) => requests.push(['remove', id]),
        },
      })
      await view.go('/challenges/9')
      await view.click(view.button('관리'))
      await view.click(view.button(option))
      assert.deepEqual(view.dialogTitles(), [title])
      await view.go('/challenges/7')
      assert.deepEqual(view.dialogTitles(), [])
      assert.ok(view.button(confirm) === null)
      assert.deepEqual(requests, [])
    })
  }
})

/* ---- 챌린지 목록 ---- */
describe('챌린지 목록: 삭제 안내는 도착한 첫 목록에만 보인다', () => {
  const page = { content: [], page: 1, size: 20, totalElements: 0, totalPages: 0 }
  const api = { list: async () => page, listMine: async () => page }
  for (const [label, to] of [
    ['상태를', '/challenges?status=ONGOING'],
    ['탭을', '/challenges?tab=mine'],
    ['쪽을', '/challenges?page=2'],
  ]) {
    it(`${label} 바꾸면 사라진다`, async () => {
      const view = await mount('ChallengesView', { url: '/challenges', api, pending: '챌린지를 삭제했어요.', auth: 'anonymous' })
      assert.equal(squash(view.byClass('notice--result')), '챌린지를 삭제했어요.')
      await view.go(to)
      assert.ok(view.byClass('notice--result') === null, '안내가 남아 있다')
      await view.go('/challenges')
      assert.ok(view.byClass('notice--result') === null, '안내가 남아 있다')
    })
  }
})

/* ---- 관찰 그룹 상세 ---- */
describe('관찰 그룹 상세: 다음 그룹을 읽기 전에는 앞 그룹 이름으로 관리할 수 없다', () => {
  it('읽는 동안 "그룹 관리"를 눌러도 시트가 열리지 않는다', async () => {
    const removed = []
    const view = await mount('WatchGroupDetailView', {
      url: '/watch/1',
      api: {
        getGroup: (id) =>
          id === 1 ? Promise.resolve({ groupId: 1, name: '첫 그룹', items: [], currency: 'KRW' }) : new Promise(() => {}),
        removeGroup: async (id) => removed.push(id),
      },
    })
    await view.go('/watch/2')
    const manage = view.button('그룹 관리')
    if (manage) await view.click(manage)
    assert.deepEqual(view.dialogTitles(), [])
    assert.deepEqual(removed, [])
  })
})
