import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'
import { MOCK_ACCOUNT } from '../mock-server/authMock.js'
import { createBrowser, createChannelHub, createLockManager, createTab, flushChannelDeliveries, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-89 탈퇴 화면의 렌더링·배선 확인. 실제 WithdrawalView·WithdrawalPanel을 Vite SSR로 렌더링하고,
 * 세션 자리에는 실제 session.js 탭을 개발용 인증 mock에 연결해 꽂는다(loginUnconfirmedRender.test.mjs와 같은 방식).
 * SSR은 onMounted를 실행하지 않으므로 M-1 조회 뒤의 상태(폼·소셜 계정 안내)는 순수 모듈 테스트(authWithdrawal.test.mjs)가 고정하고,
 * 여기서는 로그인 필요 처리와 폼의 구조(레이블·aria·버튼 순서)를 확인한다. 소스 문자열 검사는 배선 확인에만 쓴다.
 * 실제 브라우저 확인(초점 이동·Esc·측정)은 별도 개발 서버 실행으로 했고 이 테스트는 그것을 대신하지 않는다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const stubPath = fileURLToPath(new URL('./helpers/testAppSession.js', import.meta.url)).replaceAll('\\', '/')
const credentials = { email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password }

let server
let vite
let stub
let renderPath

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
  // 대역을 먼저 불러온다(SCRUM-105). 이 대역을 import하는 모듈과 동시에 불러오면 대역이 두 번 평가돼, 테스트가 쥔 대역과 화면·저장소가 쓰는 대역이 달라진다.
  stub = await vite.ssrLoadModule(stubPath)
  const [View, Panel, { createSSRApp, h }, { renderToString }, { createRouter, createMemoryHistory, RouterView }] =
    await Promise.all([
      vite.ssrLoadModule('/src/views/profile/WithdrawalView.vue'),
      vite.ssrLoadModule('/src/components/profile/WithdrawalPanel.vue'),
      import('vue'),
      import('vue/server-renderer'),
      import('vue-router'),
    ])
  const empty = { render: () => null }
  const PanelHost = { render: () => h(Panel.default, { withdraw: async () => ({ ok: false, outcome: 'uncertain' }) }) }
  renderPath = async (path) => {
    const memory = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: empty },
        { path: '/login', name: 'login', component: empty },
        { path: '/profile', name: 'profile', component: empty },
        { path: '/profile/withdrawal', name: 'profile-withdrawal', component: View.default },
        { path: '/panel', name: 'panel', component: PanelHost },
      ],
    })
    memory.push(path)
    await memory.isReady()
    const app = createSSRApp({ render: () => h(RouterView) })
    // SCRUM-90: 화면이 Pinia 저장소를 쓰므로 렌더링마다 새 pinia를 꽂고, 끝나면 해제한다.
    const pinia = createPinia()
    app.use(pinia).use(memory)
    try {
      return await renderToString(app)
    } finally {
      disposePinia(pinia)
    }
  }
})
after(async () => {
  await vite?.close()
  await server?.close()
})
beforeEach(() => server.control('reset'))
afterEach(() => settleAuthHarness())

function connect(tab) {
  stub.useTestSession(tab.session)
  return tab
}
const newTab = () => createTab(createBrowser(server.origin), { hub: createChannelHub(), locks: createLockManager() })

describe('라우트와 보호', () => {
  it('/profile/withdrawal 라우트가 있고 프로필 그룹(D)이며 제목이 있다 (라우터는 브라우저 history가 필요해 소스로 확인)', () => {
    const source = readFileSync(new URL('../src/router/index.js', import.meta.url), 'utf8')
    const block = source.slice(source.indexOf("path: '/profile/withdrawal'"))
    assert.match(block.slice(0, 300), /name: 'profile-withdrawal'/)
    assert.match(block.slice(0, 300), /component: \(\) => import\('@\/views\/profile\/WithdrawalView\.vue'\)/)
    assert.match(block.slice(0, 300), /meta: \{ title: '회원 탈퇴', group: 'D', requiresAuth: true, focused: true \}/)
  })

  it('비로그인(탈퇴·로그아웃 뒤, 뒤로 가기 포함): 폼과 입력 대신 로그인 필요 안내만 보이고 API를 부르지 않는다', async () => {
    const tab = connect(newTab())
    await tab.session.initialize()
    const before = server.counters()
    const html = await renderPath('/profile/withdrawal')
    assert.ok(html.includes('data-state="empty"'))
    assert.ok(html.includes('로그인이 필요합니다'))
    assert.ok(html.includes('로그인으로 이동'))
    assert.ok(!html.includes('withdrawal-password'))
    assert.ok(!html.includes('탈퇴하기'))
    assert.deepEqual(server.counters(), before)
  })

  it('탈퇴 직후(같은 탭): 세션이 끝나면 폼은 로그인 필요로 바뀌고 비밀번호 칸이 없다', async () => {
    const tab = connect(newTab())
    await tab.session.login(credentials)
    await tab.session.withdraw({ password: MOCK_ACCOUNT.password })
    await flushChannelDeliveries()
    const html = await renderPath('/profile/withdrawal')
    assert.ok(html.includes('data-state="empty"'))
    assert.ok(!html.includes('withdrawal-password'))
    assert.ok(html.includes('탈퇴가 완료되었습니다') === false, '이 화면은 완료 안내를 직접 그리지 않는다(세션 안내 영역이 알림)')
  })

  it('로그인 상태 확인 중에는 로딩만 보이고 폼을 보이지 않는다', async () => {
    connect(newTab())
    const html = await renderPath('/profile/withdrawal')
    assert.ok(html.includes('로그인 상태를 확인하는 중입니다'))
    assert.ok(!html.includes('withdrawal-password'))
  })

  it('로그인 상태: M-1(hasPassword)을 확인하기 전에는 폼을 보이지 않는다', async () => {
    const tab = connect(newTab())
    await tab.session.login(credentials)
    const html = await renderPath('/profile/withdrawal')
    assert.ok(html.includes('내 정보를 불러오는 중입니다'))
    assert.ok(!html.includes('withdrawal-password'))
  })
})

describe('폼 구조 (WithdrawalPanel)', () => {
  it('안내 → 현재 비밀번호 → 동의 → 탈퇴하기·취소 순서(v5.1), 레이블과 aria 연결', async () => {
    const html = await renderPath('/panel')
    const order = ['탈퇴하기 전에 확인해 주세요', '>현재 비밀번호<', '위 내용을 확인했고 탈퇴에 동의합니다', '>탈퇴하기<', '>취소<']
    let at = -1
    for (const needle of order) {
      const next = html.indexOf(needle)
      assert.ok(next > at, `${needle} 위치`)
      at = next
    }
    assert.match(html, /<label for="withdrawal-password">현재 비밀번호<\/label>/)
    assert.match(html, /id="withdrawal-password"[^>]*type="password"|type="password"[^>]*id="withdrawal-password"/)
    assert.match(html, /autocomplete="current-password"/)
    assert.match(html, /aria-describedby="withdrawal-password-hint withdrawal-password-msg"/)
    assert.match(html, /id="withdrawal-password-msg"[^>]*role="status"/)
    assert.match(html, /aria-describedby="withdrawal-agree-msg"/)
    assert.match(html, /id="withdrawal-agree-msg"/)
    assert.match(html, /type="checkbox"/)
    assert.match(html, /<button type="submit" class="button button--danger-solid">탈퇴하기<\/button>/)
    assert.ok(!html.includes('withdrawal-confirm'), '확인 단계는 "탈퇴하기"를 누른 뒤에만 보인다')
    assert.ok(!html.includes('role="alert"'), '처음에는 오류가 없다')
  })

  it('안내문: 서버가 하는 일만, 브라우저 confirm 없음', async () => {
    const html = await renderPath('/panel')
    for (const text of ['‘탈퇴한 회원’으로 보입니다', '좋아요와 팔로우 관계는 지워집니다', '같은 이메일로 바로 다시 가입할 수 있지만']) {
      assert.ok(html.includes(text), text)
    }
    assert.ok(!/1년|보관/.test(html))
    const source = readFileSync(new URL('../src/components/profile/WithdrawalPanel.vue', import.meta.url), 'utf8')
    assert.ok(!/\bconfirm\s*\(|window\.confirm|\balert\s*\(/.test(source))
  })
})

describe('배선 (소스 확인)', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

  it('프로필 화면에서 탈퇴 화면으로 가는 링크가 있고 비밀번호 변경 링크와 달리 강조하지 않는다', () => {
    const panel = read('src/components/profile/MyProfilePanel.vue')
    assert.match(panel, /name: 'profile-withdrawal'/)
    assert.match(panel, /class="profile-withdrawal-link profile-withdrawal-link--(side|bottom)"/)
  })
  it('화면은 hasPassword로 폼을 가르고, 완료 규칙(createWithdrawalCompletion, 실행 테스트는 withdrawalReview.test.mjs)에 세션을 꽂아 홈으로 보낸다', () => {
    const view = read('src/views/profile/WithdrawalView.vue')
    assert.match(view, /withdrawalAvailability\(profile\) === 'unsupported'/)
    assert.match(view, /createWithdrawalCompletion\(\{\s*session: authSession/)
    assert.match(view, /router\.replace\(\{ name: 'home' \}\)/)
    // SCRUM-90: 요청 호출은 createGuardedWithdraw(결과 뒤 이동·요청 중 표시)가 감싸고, 안쪽에서 completion.withdraw(input)을 그대로 부른다.
    assert.match(view, /createGuardedWithdraw\(\{ completion, router,/)
    assert.match(read('src/auth/resultFlow.js'), /completion\.withdraw\(input\)/)
    assert.match(view, /onBeforeUnmount\(\(\) => \{\s*unregisterPendingResult\(\)\s*completion\.dispose\(\)/)
  })
  it('패널: 확인 단계는 Esc로 취소, 초점 이동, 오류는 role=alert', () => {
    const panel = read('src/components/profile/WithdrawalPanel.vue')
    assert.match(panel, /@keydown\.esc/)
    assert.match(panel, /role="alertdialog"/)
    assert.match(panel, /focusOn\(/)
    assert.match(panel, /role="alert"/)
    assert.ok(!/localStorage|sessionStorage|console\./.test(panel), '비밀번호를 저장소·로그에 쓰지 않는다')
  })
  it('패널 접근성: 확인 구역은 기존 post-confirm과 같은 비모달 방식(tabindex -1·초점 이동·aria-modal 없음), 제출 중에는 disabled 대신 aria-disabled', () => {
    const panel = read('src/components/profile/WithdrawalPanel.vue')
    const confirm = panel.slice(panel.indexOf('data-testid="withdrawal-confirm"') - 400, panel.indexOf('</section>', panel.indexOf('withdrawal-confirm')))
    assert.match(confirm, /ref="confirmRef"/)
    assert.match(confirm, /tabindex="-1"/)
    assert.ok(!/aria-modal/.test(panel), '비모달 구역에 모달 표시를 하지 않는다')
    assert.ok(!/:disabled="state\.submitting"/.test(confirm), '초점을 가진 확인 버튼이 제출 중 disabled가 되어 초점을 잃지 않는다')
    assert.equal((confirm.match(/:aria-disabled="state\.submitting \? 'true' : undefined"/g) ?? []).length, 2)
    assert.ok(!/!state\.done/.test(panel), '적용되지 않던 완료 보호 코드를 두지 않는다')
    // SCRUM-100: 글 삭제 확인은 모달 창으로 바뀌었다. 같은 비모달 방식의 본보기는 댓글 수정 버리기 확인이다.
    const post = read('src/components/board/PostComments.vue')
    assert.match(post, /class="post-confirm"\s+role="alertdialog"/, '본보기(댓글 수정 버리기 확인)도 같은 role·방식을 쓴다')
  })
  it('세션 모듈은 비밀번호를 로그·저장소·탭 알림에 쓰지 않고 withdraw가 서버 로그아웃을 보내지 않는다', () => {
    const session = read('src/auth/session.js')
    const start = session.indexOf('async function performWithdrawal')
    const end = session.indexOf('function withdraw(')
    const body = session.slice(start, end)
    assert.ok(!/console\.|setItem|\/auth\/logout/.test(body))
  })
})
