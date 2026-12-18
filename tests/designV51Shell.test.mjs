import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it, mock } from 'node:test'
import { fileURLToPath } from 'node:url'
import { effectScope, nextTick, reactive } from 'vue'
import { createServer } from 'vite'
import { mainNavItems } from '../src/features/account/mainNav.js'
import { hasContent, useHeldView } from '../src/features/ui/heldView.js'
import { SKELETON_DELAY_MS, startSkeletonDelay } from '../src/features/ui/skeletonDelay.js'
import { scrollPosition } from '../src/router/scrollBehavior.js'

/**
 * SCRUM-128: v5.1 공통 틀과 "이전 내용 유지"·스켈레톤 규칙.
 * 화면에서의 유지(DOM 그대로·실패·늦은 응답)는 mobilePriceHome.test.mjs가 실제 컴포넌트로 확인한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

describe('이전 내용 유지 규칙 (heldView)', () => {
  const setup = () => {
    const section = reactive({ status: 'loading', data: null })
    const scope = effectScope()
    const held = scope.run(() =>
      useHeldView(() => ({ status: section.status, data: section.data }), {
        pending: (v) => v.status === 'loading',
        drawable: (v) => hasContent(v.status),
      }),
    )
    const set = async (status, data = section.data) => {
      section.status = status
      section.data = data
      await nextTick()
      return [held.view.value.status, held.view.value.data, held.held.value]
    }
    return { held, set, scope }
  }

  it('그릴 내용이 한 번도 없으면 불러오는 중을 그대로 보이고, 있으면 다시 불러오는 동안 이전 내용을 둔다', async () => {
    const { held, set, scope } = setup()
    assert.equal(held.view.value.status, 'loading')
    assert.deepEqual(await set('success', '가'), ['success', '가', false])
    assert.deepEqual(await set('loading'), ['success', '가', true])
    assert.deepEqual(await set('success', '나'), ['success', '나', false])
    // 빈 상태도 한 번 그린 내용이다
    assert.deepEqual(await set('empty', '다'), ['empty', '다', false])
    assert.deepEqual(await set('loading'), ['empty', '다', true])
    scope.stop()
  })

  it('다시 불러오기가 실패하면 이전 내용을 남기지 않고, 그 뒤의 다시 시도는 불러오는 중부터다', async () => {
    const { set, scope } = setup()
    await set('success', '가')
    await set('loading')
    assert.deepEqual(await set('error', null), ['error', null, false])
    assert.deepEqual(await set('loading'), ['loading', null, false])
    scope.stop()
  })
})

describe('스켈레톤 지연', () => {
  it('150ms 전에는 아무것도 하지 않고, 그 안에 취소되면(응답이 옴) 끝까지 부르지 않는다', () => {
    assert.equal(SKELETON_DELAY_MS, 150)
    mock.timers.enable({ apis: ['setTimeout'] })
    try {
      let shown = 0
      startSkeletonDelay(() => (shown += 1))
      mock.timers.tick(149)
      assert.equal(shown, 0)
      mock.timers.tick(1)
      assert.equal(shown, 1)
      const cancel = startSkeletonDelay(() => (shown += 1))
      mock.timers.tick(100)
      cancel()
      mock.timers.tick(1000)
      assert.equal(shown, 1)
    } finally {
      mock.timers.reset()
    }
  })

  it('SkeletonBlock은 처음에 빈 자리(is-waiting)이고, 막대는 읽지 않으며 숨김 문구만 읽힌다', () => {
    const sfc = read('src/components/common/SkeletonBlock.vue')
    assert.match(sfc, /'is-waiting': !elapsed/)
    assert.match(sfc, /cancel = startSkeletonDelay\(\(\) => \(elapsed\.value = true\)\)/)
    assert.match(sfc, /onBeforeUnmount\(\(\) => cancel\?\.\(\)\)/)
    assert.match(sfc, /aria-busy="true"/)
    assert.match(sfc, /<span class="visually-hidden">\{\{ props\.label \}\}<\/span>/)
    assert.match(sfc, /class="skeleton-block__shape" aria-hidden="true"/)
    const css = read('src/styles/base.css')
    assert.match(css, /\.skeleton-block\.is-waiting \.skeleton-block__shape \{\s*visibility: hidden;/)
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^@]*\.sk-bar \{\s*animation: none;/)
  })

  it('흐림 표시는 0.15초 이내이고 움직임 줄이기 설정에서는 불투명도를 바꾸지 않는다', () => {
    const css = read('src/styles/base.css')
    const motion = css.match(/@media \(prefers-reduced-motion: no-preference\) \{\s*\.held > \* \{[\s\S]*?\n\}/)[0]
    assert.match(motion, /transition: opacity 0\.15s/)
    assert.match(motion, /\.held\.is-refreshing > \* \{\s*opacity: 0\.6;/)
    assert.doesNotMatch(css.replace(motion, ''), /\.is-refreshing[^{]*\{[^}]*opacity/)
  })
})

describe('하단 탭·PC 메뉴 (같은 목록)', () => {
  it('순서는 홈·가격·게시판·챌린지·프로필이고, 챌린지 스위치가 꺼지면 그 항목만 빠진다', () => {
    assert.deepEqual(mainNavItems(true).map((i) => i.to), ['/', '/prices', '/board', '/challenges', '/profile'])
    assert.deepEqual(mainNavItems(false).map((i) => i.to), ['/', '/prices', '/board', '/profile'])
    assert.match(read('src/App.vue'), /const navItems = mainNavItems\(env\.challenge\)/)
  })
})

describe('주소를 맞출 때의 스크롤 (깜빡임 원인)', () => {
  it('같은 화면에서 선택만 주소에 쓴 이동은 스크롤을 그대로 두고, 그 밖에는 맨 위다', () => {
    const at = (path) => ({ path })
    assert.equal(scrollPosition(at('/'), at('/'), { keepScroll: true }), false)
    assert.equal(scrollPosition(at('/prices'), at('/prices'), { keepScroll: true }), false)
    assert.deepEqual(scrollPosition(at('/prices'), at('/'), { keepScroll: true }), { top: 0 })
    assert.deepEqual(scrollPosition(at('/prices'), at('/prices'), {}), { top: 0 })
    assert.deepEqual(scrollPosition(at('/board'), at('/board'), null), { top: 0 })
    assert.match(read('src/components/price/PricePage.vue'), /router\.replace\(\{ query, state: \{ keepScroll: true \} \}\)/)
  })
})

describe('스위치를 켠 홈 바로가기와 푸터', () => {
  let vite
  const saved = {}
  before(async () => {
    for (const key of ['VITE_SHIPMENT_WATCH', 'VITE_AI_CHAT']) {
      saved[key] = process.env[key]
      process.env[key] = 'true'
    }
    vite = await createServer({
      root,
      configFile: `${root}/vite.config.js`,
      logLevel: 'silent',
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, ws: false },
    })
  })
  after(async () => {
    await vite?.close()
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  const render = async (file) => {
    const [{ createSSRApp }, { renderToString }, { createRouter, createMemoryHistory }, { default: Component }] = await Promise.all([
      import('vue'),
      import('vue/server-renderer'),
      import('vue-router'),
      vite.ssrLoadModule(file),
    ])
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
    await router.push('/')
    return renderToString(createSSRApp(Component).use(router))
  }

  it('출하 지켜보기·AI 도우미가 순서대로 있고 아이콘은 읽지 않는다', async () => {
    const html = await render('/src/components/home/HomeShortcuts.vue')
    const links = [...html.matchAll(/<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)]
    assert.deepEqual(links.map((m) => m[1]), ['/watch', '/ai'])
    assert.match(links[0][2], /출하 지켜보기/)
    assert.match(links[1][2], /AI 도우미/)
    assert.equal((html.match(/class="home-shortcut__icon" aria-hidden="true"/g) ?? []).length, 2)
  })

  it('푸터에는 출처 문구(한 번)와 가입 문서 경로의 약관 링크가 있다', async () => {
    const html = await render('/src/components/common/SiteFooter.vue')
    assert.match(html, /출처: KAMIS 일별 소매가격 · 단위: 원\(KRW\)/)
    assert.equal((html.match(/출처/g) ?? []).length, 1)
    assert.match(html, /<a href="\/legal\/v1\/terms"[^>]*>이용약관<\/a>/)
    assert.match(html, /<a href="\/legal\/v1\/privacy"[^>]*>개인정보처리방침<\/a>/)
  })
})
