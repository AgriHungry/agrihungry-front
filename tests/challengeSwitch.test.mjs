import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'

/**
 * SCRUM-114: 챌린지 스위치(VITE_CHALLENGE)가 꺼지면 경로·홈 카드가 없고, 켜지면 화면이 새 구성(목록·상세·등록)으로 그려진다.
 * 라우터·컴포넌트는 Vite SSR로 불러온다. 서버 렌더링에서는 onMounted가 실행되지 않으므로, 데이터를 받은 뒤의 화면(홈 카드 선별·상세의 각 상태)은
 * 모델 테스트(challengeModel)와 브라우저 확인(.claude/screenshots/scrum114/REPORT.md)이 맡는다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// 실제 세션 모듈은 BroadcastChannel을 열어 테스트 프로세스가 끝나지 않으므로 비로그인 대역을 쓴다.
const STUB = '\0test-challenge-session'
const stubPlugin = {
  name: 'test-challenge-session',
  enforce: 'pre',
  resolveId: (source) => (/(^@|\/src)\/auth\/appSession(\.js)?$/.test(source.replaceAll('\\', '/')) ? STUB : null),
  load: (id) =>
    id === STUB
      ? "export const authSession = { getState: () => ({ status: 'anonymous', busy: null, notice: null }), subscribe: () => () => {} }; export const authInterceptors = () => {}"
      : null,
}

function stubBrowser() {
  const location = { pathname: '/', search: '', hash: '', protocol: 'http:', host: 'localhost', origin: 'http://localhost' }
  const history = { state: null, length: 1, replaceState(state) { this.state = state }, pushState(state) { this.state = state }, go() {} }
  const window = Object.assign(new EventTarget(), { location, history, scrollX: 0, scrollY: 0 })
  const document = Object.assign(new EventTarget(), { querySelector: () => null, createElement: () => ({}), createElementNS: () => ({}), title: '' })
  Object.assign(globalThis, { window, document, location, history })
  return () => {
    for (const key of ['window', 'document', 'location', 'history']) delete globalThis[key]
  }
}

async function withVite(value, run) {
  if (value === undefined) delete process.env.VITE_CHALLENGE
  else process.env.VITE_CHALLENGE = value
  const vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [stubPlugin],
  })
  try {
    await run(vite)
  } finally {
    await vite.close()
    delete process.env.VITE_CHALLENGE
  }
}

async function render(vite, componentPath, { props = {}, path = '/', routes } = {}) {
  const [{ default: component }, { createSSRApp }, { renderToString }, { createRouter, createMemoryHistory }] = await Promise.all([
    vite.ssrLoadModule(componentPath),
    import('vue'),
    import('vue/server-renderer'),
    import('vue-router'),
  ])
  const router = createRouter({
    history: createMemoryHistory(),
    routes: routes ?? [
      { path: '/challenges', name: 'challenges', component: { render: () => null } },
      { path: '/challenges/new', name: 'challenge-new', component: { render: () => null } },
      { path: '/challenges/:challengeId', name: 'challenge-detail', component: { render: () => null } },
      { path: '/:p(.*)*', component: { render: () => null } },
    ],
  })
  await router.push(path)
  const pinia = createPinia()
  try {
    return await renderToString(createSSRApp(component, props).use(pinia).use(router))
  } finally {
    disposePinia(pinia)
  }
}

const challenge = {
  challengeId: 1,
  type: 'CHECKIN',
  title: '겨울 하우스 점검 8회',
  imageUrl: 'https://cdn.example/c.png',
  startDate: '2026-12-01',
  endDate: '2026-12-28',
  goalCount: 8,
  status: 'ONGOING',
  participantCount: 48,
  deleted: false,
  my: { status: 'JOINED', checkinCount: 3, checkedInToday: false, joinedAt: '2026-12-01T09:00:00+09:00' },
}
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u

describe('VITE_CHALLENGE 스위치와 경로', () => {
  let restore
  before(() => (restore = stubBrowser()))
  after(() => restore())

  for (const [value, enabled] of [
    [undefined, false],
    ['', false],
    ['1', false],
    ['false', false],
    [' TRUE ', true],
  ]) {
    it(`${JSON.stringify(value)} → ${enabled ? '켜짐(목록·등록·상세 등록)' : '꺼짐(세 경로 모두 404)'}`, () =>
      withVite(value, async (vite) => {
        const { env } = await vite.ssrLoadModule('/src/config/env.js')
        assert.equal(env.challenge, enabled)
        const { default: router } = await vite.ssrLoadModule('/src/router/index.js')
        const name = (path) => router.resolve(path).name
        assert.equal(name('/challenges'), enabled ? 'challenges' : 'not-found')
        assert.equal(name('/challenges/new'), enabled ? 'challenge-new' : 'not-found')
        assert.equal(name('/challenges/12'), enabled ? 'challenge-detail' : 'not-found')
        assert.equal(router.resolve('/challenges/12').params.challengeId, enabled ? '12' : undefined)
      }))
  }

  it('켜짐: 번호가 아닌 주소(0·글자·하위 경로)는 404이고, 등록은 로그인이 필요한 경로다', () =>
    withVite('true', async (vite) => {
      const { default: router } = await vite.ssrLoadModule('/src/router/index.js')
      for (const path of ['/challenges/0', '/challenges/abc', '/challenges/new/x', '/challenges/12/extra', '/challenges/1234567890123456']) {
        assert.equal(router.resolve(path).name, 'not-found', path)
      }
      assert.equal(router.resolve('/challenges/new').meta.requiresAuth, true)
      assert.notEqual(router.resolve('/challenges').meta.requiresAuth, true, '목록·상세는 누구나 본다')
      assert.notEqual(router.resolve('/challenges/3').meta.requiresAuth, true)
    }))

  it('홈 카드는 env.challenge일 때만 만든다(꺼짐에서는 컴포넌트도 요청도 없다)', () => {
    const home = read('src/views/home/HomeView.vue')
    assert.match(home, /const HomeChallengeCard = env\.challenge \? defineAsyncComponent/)
    assert.match(home, /<component :is="HomeChallengeCard" v-if="HomeChallengeCard" \/>/)
  })

  for (const [value, enabled] of [[undefined, false], ['true', true]]) {
    it(`홈 화면 렌더링(${enabled ? '켜짐' : '꺼짐'}, 비로그인): 챌린지 카드가 없다`, () =>
      withVite(value, async (vite) => {
        const html = await render(vite, '/src/views/home/HomeView.vue')
        assert.doesNotMatch(html, /home-challenges|진행 중인 내 챌린지|ch-home/)
        assert.match(html, /농산물 가격을 한눈에/, '홈의 다른 내용은 그대로다')
      }))
  }
})

describe('화면 렌더링 (켜짐)', () => {
  let restore
  before(() => (restore = stubBrowser()))
  after(() => restore())

  it('목록: "준비 중" 안내가 아니라 제목·탭(전체·내 챌린지)이 있고, 비로그인에는 등록 버튼이 없다', () =>
    withVite('true', async (vite) => {
      const html = await render(vite, '/src/views/challenges/ChallengesView.vue', { path: '/challenges' })
      assert.doesNotMatch(html, /준비하고 있어요|준비 중/)
      assert.match(html, /<h1 id="page-title" class="page-title">챌린지<\/h1>/) // v5.1(SCRUM-133): 화면 제목 "영농 챌린지" → "챌린지"
      assert.match(html, /<nav class="ch-tabs" aria-label="챌린지 목록 종류">/)
      assert.match(html, /aria-current="page"[^>]*>\s*전체 챌린지/)
      assert.match(html, />\s*내 챌린지/)
      assert.doesNotMatch(html, /챌린지 등록/, '관리자에게만 보인다')
      assert.match(html, /aria-label="상태로 걸러 보기"/)
      for (const label of ['전체', '진행 중', '예정', '종료']) assert.ok(html.includes(`>\n          ${label}`) || html.includes(label), label)
      assert.match(html, /aria-pressed="true"[^>]*>\s*전체\s*<\/button>/)
    }))

  it('내 챌린지 탭은 비로그인에게 로그인 안내를 보인다는 규칙이 화면에 있다', () => {
    const view = read('src/views/challenges/ChallengesView.vue')
    assert.match(view, /const needLogin = computed\(\(\) => view\.value\.tab === 'mine' && !signedIn\.value/)
    assert.match(view, /title="로그인이 필요해요"/)
  })

  it('달성도: 숫자 "3 / 8회"와 progressbar(역할·값·텍스트), 목표를 넘으면 100%에서 멈춘다', () =>
    withVite('true', async (vite) => {
      const html = (await render(vite, '/src/components/challenges/ChallengeProgress.vue', { props: { goal: 8, count: 3 } })).replace(/<!--[^>]*-->/g, '')
      assert.match(html, />3 \/ 8회</)
      assert.match(html, /role="progressbar"/)
      assert.match(html, /aria-valuemin="0"/)
      assert.match(html, /aria-valuemax="8"/)
      assert.match(html, /aria-valuenow="3"/)
      assert.match(html, /aria-valuetext="목표 8회 중 3회 인증, 37%"/)
      assert.match(html, /aria-labelledby="[^"]+"/)
      assert.match(html, /style="width:37%;?"/)
      // v5.1(SCRUM-133): 목록·상세는 막대 아래에 "N회 인증 · 목표까지 M회"를 보인다(홈 카드는 위의 기본 모양 그대로).
      const part = (await render(vite, '/src/components/challenges/ChallengeProgress.vue', { props: { goal: 8, count: 3, variant: 'summary' } })).replace(/<!--[^>]*-->/g, '')
      assert.match(part, />3회 인증</)
      assert.match(part, />목표까지 5회</)
      const over = (await render(vite, '/src/components/challenges/ChallengeProgress.vue', { props: { goal: 8, count: 11, variant: 'summary', tone: 'done' } })).replace(/<!--[^>]*-->/g, '')
      assert.match(over, />8회 인증</)
      assert.match(over, />목표 달성</)
      assert.match(over, /aria-valuenow="8"/)
      assert.match(over, /style="width:100%;?"/)
      assert.doesNotMatch(over, /11/)
    }))

  it('카드: 진행 중 + 참여 중이면 배지 글자·기간·목표·참여자·달성도, 제목 하나만 링크', () =>
    withVite('true', async (vite) => {
      const html = await render(vite, '/src/components/challenges/ChallengeCard.vue', { props: { challenge, today: '2026-12-10' } })
      assert.match(html, /data-testid="status-badge">진행 중</)
      assert.match(html, /data-testid="my-badge">참여 중</)
      // v5.1(SCRUM-133): 올해 기간은 연도를 빼고, 참여자 수는 다음 줄이며, 달성도는 "N회 인증"이다.
      // SCRUM-157: 기간 줄의 구분은 모바일 쉼표, PC " · "
      assert.match(html, />12\.01 ~ 12\.28<span class="only-narrow">, <\/span><span class="only-wide"> · <\/span>목표 8회</)
      assert.match(html, />참여자 48명</)
      assert.match(html, />3회 인증</)
      assert.equal((html.match(/<a /g) ?? []).length, 1)
      assert.match(html, /href="\/challenges\/1"/)
      assert.match(html, /<img src="https:\/\/cdn\.example\/c\.png" alt=""/)
      assert.doesNotMatch(html, EMOJI)
    }))

  it('카드: 대표 이미지가 없으면 기본 표지, 예정이면 "예정"과 시작일, 참여 전이면 달성도가 없다', () =>
    withVite('true', async (vite) => {
      const html = await render(vite, '/src/components/challenges/ChallengeCard.vue', {
        props: { challenge: { ...challenge, imageUrl: null, status: 'UPCOMING', startDate: '2026-12-15', my: null } },
      })
      assert.match(html, /대표 이미지 없음/)
      // 꼬리표는 시안처럼 "예정"만, 시작일은 기간 줄이 말한다 (SCRUM-138)
      assert.match(html, /data-testid="status-badge"[^>]*>예정<\/span>/)
      assert.match(html, /12\.15 ~/)
      assert.doesNotMatch(html, /progressbar|data-testid="my-badge"/)
    }))

  it('카드: 삭제된 챌린지는 링크 없이 "삭제된 챌린지"로 표시하고 달성도·기록이 남는다', () =>
    withVite('true', async (vite) => {
      const deleted = { ...challenge, deleted: true, status: 'ENDED', imageUrl: null, my: { status: 'FAILED', checkinCount: 4, checkedInToday: false, joinedAt: 'x' } }
      const html = await render(vite, '/src/components/challenges/ChallengeCard.vue', { props: { challenge: deleted } })
      assert.doesNotMatch(html, /<a |href=/)
      assert.match(html, /data-testid="my-badge">삭제된 챌린지</)
      assert.match(html, />4회 인증</)
      assert.match(html, /내 인증 기록은 남아 있어요/)
    }))

  it('내 참여 상태 네 가지가 글자로 구분된다', () =>
    withVite('true', async (vite) => {
      const labels = []
      for (const status of ['JOINED', 'COMPLETED', 'FAILED', 'QUIT']) {
        const html = await render(vite, '/src/components/challenges/ChallengeCard.vue', { props: { challenge: { ...challenge, my: { ...challenge.my, status } } } })
        labels.push(html.match(/data-testid="my-badge">([^<]+)</)[1])
      }
      assert.deepEqual(labels, ['참여 중', '달성', '미달성', '그만둠'])
    }))
})

describe('화면 원문 규칙과 문서', () => {
  it('"준비 중" 안내를 새 화면이 대체했다', () => {
    assert.doesNotMatch(read('src/views/challenges/ChallengesView.vue'), /준비하고 있어요|조금만 기다려/)
  })
  it('화면 문구에 이모지가 없다', () => {
    for (const file of ['ChallengesView', 'ChallengeDetailView', 'ChallengeFormView']) assert.doesNotMatch(read(`src/views/challenges/${file}.vue`), EMOJI, file)
    for (const file of ['ChallengeCard', 'ChallengeProgress', 'CheckinEditPanel', 'CheckinPhoto', 'HomeChallengeCard']) assert.doesNotMatch(read(`src/components/challenges/${file}.vue`), EMOJI, file)
  })
  it('인증 사진은 <img src>에 서버 주소를 넣지 않고 인증된 요청의 blob 주소로 보이며 화면을 떠날 때 해제한다', () => {
    const photo = read('src/components/challenges/CheckinPhoto.vue')
    assert.match(photo, /URL\.createObjectURL\(blob\)/)
    assert.match(photo, /URL\.revokeObjectURL/)
    assert.match(photo, /onBeforeUnmount/)
    assert.doesNotMatch(photo, /:src="[^"]*imageUrl/)
    assert.match(read('src/features/challenges/challengeApi.js'), /responseType: 'blob'/)
  })
  it('인증 사진·메모 수정에는 작성 중 이탈 보호가 있다', () => {
    const detail = read('src/views/challenges/ChallengeDetailView.vue')
    assert.match(detail, /registerUnsavedInput\(/)
    assert.match(detail, /useLeaveConfirm\(/)
    assert.match(read('src/views/challenges/ChallengeFormView.vue'), /registerUnsavedInput\(/)
  })
  it('누르는 영역: 탭·상태 칩·수정 버튼은 44px 이상', () => {
    const css = read('src/styles/challenge.css')
    for (const selector of ['\\.ch-tab', '\\.ch-chip', '\\.ch-record__edit']) assert.match(css, new RegExp(`${selector} \\{[^}]*min-height: (4[4-9]|[5-9]\\d)px`), selector)
  })
  it('문서: README의 환경 변수 표·화면 표와 .env.example이 새 화면과 기본 꺼짐을 적는다', () => {
    const readme = read('README.md')
    assert.match(readme, /\| `VITE_CHALLENGE` \| 비어 있음\(꺼짐\)/)
    for (const path of ['/challenges/new', '/challenges/:challengeId']) assert.ok(readme.includes(path), path)
    assert.match(readme, /진행 중인 내 챌린지/)
    assert.doesNotMatch(readme, /챌린지\(준비 중 안내\)|지금은 준비 중 안내/)
    const env = read('.env.example')
    assert.match(env, /# VITE_CHALLENGE=true/)
    assert.doesNotMatch(env, /지금은 "준비하고 있어요" 안내뿐/)
    assert.match(env, /\/challenges\/new/)
  })
})

describe('SCRUM-114 수정 1: 인증 기록 표기·그만둔 회원의 기록·홈 카드 간격', () => {
  it('"N회차"는 한 덩어리(nowrap)로 두고 날짜와의 사이에서만 줄이 바뀐다', () => {
    const view = read('src/views/challenges/ChallengeDetailView.vue')
    assert.match(view, /<span class="ch-record__round">\{\{ k\.round \}\}회차<\/span>/)
    assert.match(read('src/styles/challenge.css'), /\.ch-record__round \{[^}]*white-space: nowrap/)
  })
  it('그만둔 회원도 기록을 보고(읽기 전용), "보이지 않아요" 문구는 없다', () => {
    const view = read('src/views/challenges/ChallengeDetailView.vue')
    assert.doesNotMatch(view, /인증 기록이 보이지 않아요/)
    assert.match(view, /그만둔 챌린지라 기록은 볼 수만 있어요/)
    assert.doesNotMatch(read('src/styles/challenge.css'), /ch-quit-note/)
  })
  it('홈 카드는 위의 영역과 16px 띄운다(다른 영역 사이 간격과 같다)', () => {
    assert.match(read('src/styles/challenge.css'), /\.ch-home \{[^}]*margin: 16px 0;/)
  })
})
