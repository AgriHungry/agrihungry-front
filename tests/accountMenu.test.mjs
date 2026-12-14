import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { createServer } from 'vite'
import { MOCK_ACCOUNT } from '../mock-server/authMock.js'
import { createBrowser, createChannelHub, createLockManager, createTab, flushChannelDeliveries, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-113: 헤더 프로필 메뉴의 규칙(배지 문구·버튼 이름·항목 순서와 링크·키보드 이동·프로필 이미지)과 챌린지 스위치.
 * 열고 닫는 동작(클릭·Esc·바깥 클릭·이동)의 DOM 이벤트는 브라우저로 확인했다(.claude/screenshots/scrum113/REPORT.md). 여기서는 같은 규칙을
 * 만드는 순수 함수·저장소 연결·컴포넌트 원문을 검사한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const stubPath = fileURLToPath(new URL('./helpers/testAppSession.js', import.meta.url)).replaceAll('\\', '/')
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const A = { email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password }

let server
let vite
let stub
let mods
before(async () => {
  server = await startMockServer()
  vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [
      {
        name: 'test-app-session',
        enforce: 'pre',
        resolveId(source, importer) {
          if (importer && importer.replaceAll('\\', '/') === stubPath) return null
          const normalized = source.replaceAll('\\', '/')
          if (normalized === '@/auth/appSession' || /\/src\/auth\/appSession(\.js)?$/.test(normalized)) return stubPath
          return null
        },
      },
    ],
  })
  stub = await vite.ssrLoadModule(stubPath)
  const [account, headerProfile, mainNav, auth, user, connect, model] = await Promise.all([
    vite.ssrLoadModule('/src/features/account/accountMenu.js'),
    vite.ssrLoadModule('/src/features/account/headerProfile.js'),
    vite.ssrLoadModule('/src/features/account/mainNav.js'),
    vite.ssrLoadModule('/src/stores/auth.js'),
    vite.ssrLoadModule('/src/stores/user.js'),
    vite.ssrLoadModule('/src/stores/connect.js'),
    vite.ssrLoadModule('/src/features/notifications/notificationModel.js'),
  ])
  mods = { account, headerProfile, mainNav, auth, user, connect, model }
})
after(async () => {
  await vite?.close()
  await server?.close()
})
const pinias = []
beforeEach(() => server.control('reset'))
afterEach(async () => {
  for (const pinia of pinias.splice(0)) disposePinia(pinia)
  await settleAuthHarness()
})

describe('배지 문구와 버튼 이름', () => {
  it('배지: 0·확인 전·오류면 없고, 3은 "3", 99는 "99", 100은 "99+"', () => {
    const { badgeText } = mods.model
    assert.equal(badgeText(0), null)
    assert.equal(badgeText(null), null)
    assert.equal(badgeText(undefined), null)
    assert.equal(badgeText(-1), null)
    assert.equal(badgeText(3), '3')
    assert.equal(badgeText(99), '99')
    assert.equal(badgeText(100), '99+')
  })
  it('버튼 이름은 "내 메뉴"와 읽지 않은 알림 수를 함께 전한다', () => {
    const { accountButtonLabel } = mods.account
    assert.equal(accountButtonLabel(0), '내 메뉴')
    assert.equal(accountButtonLabel(null), '내 메뉴')
    assert.equal(accountButtonLabel(3), '내 메뉴, 읽지 않은 알림 3개')
    assert.equal(accountButtonLabel(99), '내 메뉴, 읽지 않은 알림 99개')
    assert.equal(accountButtonLabel(100), '내 메뉴, 읽지 않은 알림 99개 이상')
  })
})

describe('메뉴 항목', () => {
  it('내 프로필 → 알림 → 로그아웃 순서이고 링크가 맞다', () => {
    const items = mods.account.accountMenuItems({ unread: 0 })
    assert.deepEqual(items.map((i) => i.label), ['내 프로필', '알림', '로그아웃'])
    assert.deepEqual(items.map((i) => i.to ?? null), ['/profile', '/notifications', null])
    assert.deepEqual(items.map((i) => i.hint), [null, null, null])
  })
  it('알림에는 읽지 않은 수가 있을 때만 "읽지 않음 N"이 붙는다(99 초과는 99+)', () => {
    const hint = (unread) => mods.account.accountMenuItems({ unread })[1].hint
    assert.equal(hint(0), null)
    assert.equal(hint(3), '읽지 않음 3')
    assert.equal(hint(100), '읽지 않음 99+')
  })
  it('로그아웃 중에는 "로그아웃 중…"이고 비활성이다', () => {
    const logout = mods.account.accountMenuItems({ loggingOut: true })[2]
    assert.equal(logout.label, '로그아웃 중…')
    assert.equal(logout.disabled, true)
    assert.ok(!mods.account.accountMenuItems({})[2].disabled)
  })
})

describe('키보드 이동 (WAI-ARIA 메뉴 버튼 패턴)', () => {
  it('위·아래 화살표는 끝에서 반대쪽으로 돌아가고 Home·End는 처음·끝이다', () => {
    const { nextMenuIndex } = mods.account
    assert.equal(nextMenuIndex('ArrowDown', 0, 3), 1)
    assert.equal(nextMenuIndex('ArrowDown', 2, 3), 0)
    assert.equal(nextMenuIndex('ArrowUp', 1, 3), 0)
    assert.equal(nextMenuIndex('ArrowUp', 0, 3), 2)
    assert.equal(nextMenuIndex('ArrowDown', -1, 3), 0, '항목 밖에 포커스가 있으면 첫 항목')
    assert.equal(nextMenuIndex('Home', 2, 3), 0)
    assert.equal(nextMenuIndex('End', 0, 3), 2)
    assert.equal(nextMenuIndex('a', 0, 3), null)
    assert.equal(nextMenuIndex('Tab', 0, 3), null, 'Tab은 가로채지 않는다')
    assert.equal(nextMenuIndex('ArrowDown', 0, 0), null)
  })
})

describe('컴포넌트 원문: 접근성 속성과 열고 닫는 규칙', () => {
  const menu = read('src/components/account/AccountMenu.vue')
  it('버튼은 aria-haspopup·aria-expanded를 달고, 목록은 role="menu"·항목은 menuitem이다', () => {
    assert.match(menu, /aria-haspopup="menu"/)
    assert.match(menu, /:aria-expanded="open \? 'true' : 'false'"/)
    assert.match(menu, /role="menu"/)
    assert.equal((menu.slice(menu.indexOf('<template>')).match(/role="menuitem"/g) ?? []).length, 2, '링크 항목과 로그아웃 단추의 두 모양')
    assert.match(menu, /role="none"/)
  })
  it('Esc는 닫고 버튼으로 포커스를 돌리며, 바깥 클릭·화면 이동·Tab으로 벗어남·항목 선택이 닫는다', () => {
    assert.match(menu, /event\.key === 'Escape'[\s\S]*?closeMenu\(\{ restoreFocus: true \}\)/)
    assert.match(menu, /addEventListener\('pointerdown'/)
    assert.match(menu, /watch\(\(\) => route\.fullPath, \(\) => closeMenu\(\)\)/)
    assert.match(menu, /@focusout="onFocusOut"/)
    assert.match(menu, /function onSelect\(\) \{\s*closeMenu\(\{ restoreFocus: true \}\)/)
  })
  it('열면 첫 항목에 포커스가 간다', () => {
    assert.match(menu, /async function openMenu\(\) \{[\s\S]*?await nextTick\(\)\s*entries\(\)\[0\]\?\.focus\(\)/)
  })
  it('로그아웃 항목은 직접 로그아웃하지 않고 App.vue의 onLogout을 부른다', () => {
    assert.match(menu, /emit\('logout'\)/)
    assert.match(read('src/App.vue'), /<AccountMenu @logout="onLogout" \/>/)
    assert.match(read('src/App.vue'), /async function onLogout\(\) \{[\s\S]*?auth\.logout\(\)/)
  })
  it('이미지를 못 읽으면 기본 아이콘으로 돌아간다 (@error)', () => {
    assert.match(menu, /@error="failedUrl = imageUrl"/)
    assert.match(menu, /<svg v-else class="account-menu__icon"/)
  })
  it('새 애니메이션이 없고 크기는 공통 변수를 쓴다', () => {
    const css = read('src/styles/base.css')
    const block = css.slice(css.indexOf('/* 헤더 프로필 버튼·펼침 메뉴'), css.indexOf('/* C 게시판'))
    assert.ok(!/animation|transition|@keyframes/.test(block))
    assert.match(block, /\.account-menu__button \{[^}]*width: var\(--touch-min\)[^}]*height: var\(--touch-min\)/s)
    assert.match(block, /\.account-menu__item \{[^}]*min-height: var\(--touch-min\)[^}]*font-size: var\(--font-size-base\)/s)
    assert.ok(!/NotificationBell|bell-/.test(css))
  })
})

describe('프로필 이미지', () => {
  it('avatarSrc: 문자열 주소만 쓰고 없거나 비어 있으면 null(기본 아이콘)', () => {
    const { avatarSrc } = mods.account
    assert.equal(avatarSrc({ profileImageUrl: 'https://img.example/a.png' }), 'https://img.example/a.png')
    for (const bad of [null, undefined, {}, { profileImageUrl: null }, { profileImageUrl: '' }, { profileImageUrl: '  ' }, { profileImageUrl: 3 }]) {
      assert.equal(mods.account.avatarSrc(bad), null)
    }
  })

  async function setup(fetchMe) {
    const pinia = createPinia()
    setActivePinia(pinia)
    pinias.push(pinia)
    const tab = createTab(createBrowser(server.origin), { hub: createChannelHub(), locks: createLockManager() })
    stub.useTestSession(tab.session)
    await tab.session.login(A)
    await flushChannelDeliveries()
    const useUser = mods.user.defineUserStore(`user-header-${pinias.length}`, { fetchMe })
    const user = useUser(pinia)
    mods.connect.connectStores(pinia, { user })
    const auth = mods.auth.useAuthStore(pinia)
    return { pinia, tab, auth, user }
  }
  const settle = async () => {
    for (let i = 0; i < 5; i++) await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }

  it('로그인 상태가 되면 M-1을 한 번 읽고, 그 이미지 주소가 보인다 (이미 있으면 다시 읽지 않는다)', async () => {
    let calls = 0
    const { auth, user } = await setup(async () => {
      calls += 1
      return { memberId: 1, nickname: '별명', profileImageUrl: 'https://img.example/me.png' }
    })
    const stop = mods.headerProfile.watchHeaderProfile(auth, user)
    await settle()
    assert.equal(calls, 1)
    assert.equal(mods.account.avatarSrc(user.profile), 'https://img.example/me.png')
    await user.ensureLoaded() // 프로필 화면이 같은 값을 쓰려 해도 요청을 늘리지 않는다
    assert.equal(calls, 1)
    stop()
  })

  it('이미지가 없으면 null(기본 아이콘), 읽기 실패도 조용히 null이고 오류를 던지지 않는다', async () => {
    const none = await setup(async () => ({ memberId: 1, nickname: '별명', profileImageUrl: null }))
    mods.headerProfile.watchHeaderProfile(none.auth, none.user)
    await settle()
    assert.equal(mods.account.avatarSrc(none.user.profile), null)

    const failed = await setup(async () => {
      throw Object.assign(new Error('boom'), { status: 500 })
    })
    mods.headerProfile.watchHeaderProfile(failed.auth, failed.user)
    await settle()
    assert.equal(failed.user.status, 'error')
    assert.equal(mods.account.avatarSrc(failed.user.profile), null)
  })

  it('프로필 화면의 이미지 변경·삭제(user.patch)가 헤더 값에 반영된다', async () => {
    const { auth, user } = await setup(async () => ({ memberId: 1, nickname: '별명', profileImageUrl: null }))
    mods.headerProfile.watchHeaderProfile(auth, user)
    await settle()
    user.patch({ profileImageUrl: 'https://img.example/new.png' })
    assert.equal(mods.account.avatarSrc(user.profile), 'https://img.example/new.png')
    user.patch({ profileImageUrl: null })
    assert.equal(mods.account.avatarSrc(user.profile), null)
  })

  it('로그아웃하면 비워진다 (이전 계정의 이미지가 남지 않는다)', async () => {
    const { auth, user, tab } = await setup(async () => ({ memberId: 1, nickname: '별명', profileImageUrl: 'https://img.example/me.png' }))
    mods.headerProfile.watchHeaderProfile(auth, user)
    await settle()
    assert.equal(mods.account.avatarSrc(user.profile), 'https://img.example/me.png')
    await tab.session.logout()
    await flushChannelDeliveries()
    await settle()
    assert.equal(user.status, 'idle')
    assert.equal(mods.account.avatarSrc(user.profile), null)
  })

  it('비로그인에서는 읽지 않는다', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    pinias.push(pinia)
    const tab = createTab(createBrowser(server.origin), { hub: createChannelHub(), locks: createLockManager() })
    await tab.session.initialize()
    stub.useTestSession(tab.session)
    let calls = 0
    const user = mods.user.defineUserStore('user-header-guest', { fetchMe: async () => ((calls += 1), {}) })(pinia)
    mods.headerProfile.watchHeaderProfile(mods.auth.useAuthStore(pinia), user)
    await settle()
    assert.equal(calls, 0)
  })
})

describe('챌린지 스위치 VITE_CHALLENGE', () => {
  it('꺼짐이면 4개, 켜짐이면 게시판 다음이 챌린지(/challenges, 깃발 아이콘)이고 알림은 어느 쪽에도 없다', () => {
    const off = mods.mainNav.mainNavItems(false)
    const on = mods.mainNav.mainNavItems(true)
    assert.deepEqual(off.map((i) => i.label), ['홈', '가격', '게시판', '프로필'])
    assert.deepEqual(on.map((i) => i.label), ['홈', '가격', '게시판', '챌린지', '프로필'])
    assert.equal(on[3].to, '/challenges')
    assert.ok(on[3].icon)
    assert.ok(![...off, ...on].some((i) => /알림|notifications/.test(`${i.label}${i.to}`)))
  })

  const withSwitch = async (value, run) => {
    if (value === undefined) delete process.env.VITE_CHALLENGE
    else process.env.VITE_CHALLENGE = value
    const v = await createServer({
      root,
      configFile: `${root}/vite.config.js`,
      logLevel: 'silent',
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [
        {
          name: 'test-ch-session',
          enforce: 'pre',
          resolveId: (source) => (/(^@|\/src)\/auth\/appSession(\.js)?$/.test(source.replaceAll('\\', '/')) ? '\0test-ch-session' : null),
          load: (id) => (id === '\0test-ch-session' ? "export const authSession = { getState: () => ({ status: 'anonymous' }), subscribe: () => () => {} }" : null),
        },
      ],
    })
    const saved = Object.fromEntries(['window', 'document', 'location', 'history'].map((k) => [k, globalThis[k]]))
    const location = { pathname: '/', search: '', hash: '', protocol: 'http:', host: 'localhost', origin: 'http://localhost' }
    const history = { state: null, length: 1, replaceState(state) { this.state = state }, pushState(state) { this.state = state }, go() {} }
    const window = Object.assign(new EventTarget(), { location, history, scrollX: 0, scrollY: 0 })
    const document = Object.assign(new EventTarget(), { querySelector: () => null, createElement: () => ({}), createElementNS: () => ({}), title: '' })
    Object.assign(globalThis, { window, document, location, history })
    try {
      await run(v)
    } finally {
      for (const [k, val] of Object.entries(saved)) {
        if (val === undefined) delete globalThis[k]
        else globalThis[k] = val
      }
      await v.close()
      delete process.env.VITE_CHALLENGE
    }
  }
  for (const [value, enabled] of [
    [undefined, false],
    ['', false],
    ['1', false],
    ['false', false],
    [' TRUE ', true],
  ]) {
    it(`${JSON.stringify(value)} → ${enabled ? '켜짐(/challenges 등록)' : '꺼짐(/challenges는 404)'}`, () =>
      withSwitch(value, async (v) => {
        const { env } = await v.ssrLoadModule('/src/config/env.js')
        assert.equal(env.challenge, enabled)
        const { default: router } = await v.ssrLoadModule('/src/router/index.js')
        assert.equal(router.resolve('/challenges').name, enabled ? 'challenges' : 'not-found')
        assert.equal(router.resolve('/notifications').name, 'notifications', '알림 경로는 스위치와 무관하게 그대로다')
      }))
  }

  it('문서: README·.env.example이 스위치와 기본 꺼짐을 적는다', () => {
    assert.match(read('README.md'), /\| `VITE_CHALLENGE` \| 비어 있음\(꺼짐\)/)
    assert.match(read('.env.example'), /# VITE_CHALLENGE=true/)
  })
})
