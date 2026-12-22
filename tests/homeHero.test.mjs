import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { launcher, openAi, returnAiFocus } from '../src/features/ai/aiLauncher.js'
import { HERO_HEADER_HEIGHT, hidesAiFab, homeHero, isOverHero, observeHero, observeHeroAsk, scrollToPrices } from '../src/features/home/homeHero.js'

/**
 * SCRUM-161: 홈 사진 머리. 헤더는 홈 사진 위에서만 투명하고, 버튼은 스위치를 따르며, 스크롤 단서는 오늘의 가격 카드로 간다.
 * 실제 브라우저의 모양(사진·덮개·글꼴)은 화면에서 따로 확인한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const css = read('src/styles/base.css')
const section = (start, end) => css.slice(css.indexOf(start), css.indexOf(end, css.indexOf(start)))

afterEach(() => {
  homeHero.active = false
  homeHero.over = true
})

describe('헤더가 사진 위에 있는지 (homeHero)', () => {
  const entry = (isIntersecting, top, rootTop = HERO_HEADER_HEIGHT) => ({ isIntersecting, boundingClientRect: { top }, rootBounds: { top: rootTop } })

  it('표지가 보이거나 아직 화면 아래에 있으면 사진 위, 헤더 선 위로 지나가면 벗어났다', () => {
    assert.equal(isOverHero(entry(true, 400)), true)
    assert.equal(isOverHero(entry(false, 1200)), true) // 아직 화면 아래
    assert.equal(isOverHero(entry(false, 10)), false) // 헤더 뒤로 지나감
    assert.equal(isOverHero({ isIntersecting: false, boundingClientRect: { top: 10 }, rootBounds: null }), false)
    assert.equal(isOverHero({ isIntersecting: false, boundingClientRect: { top: 900 }, rootBounds: null }), true)
  })

  it('IntersectionObserver로 헤더 높이만큼 위를 뺀 영역을 지켜보고, 멈추면 연결을 끊는다(스크롤 이벤트를 쓰지 않는다)', () => {
    const calls = []
    class FakeObserver {
      constructor(callback, options) {
        this.callback = callback
        calls.push(['new', options.rootMargin])
        FakeObserver.last = this
      }
      observe(el) { calls.push(['observe', el]) }
      disconnect() { calls.push(['disconnect']) }
    }
    const sentinel = {}
    const stop = observeHero(sentinel, FakeObserver)
    assert.deepEqual(calls.slice(0, 2), [['new', '-72px 0px 0px 0px'], ['observe', sentinel]])
    FakeObserver.last.callback([entry(false, 5)])
    assert.equal(homeHero.over, false)
    FakeObserver.last.callback([entry(true, 300)])
    assert.equal(homeHero.over, true)
    stop()
    assert.deepEqual(calls.at(-1), ['disconnect'])
    assert.doesNotMatch(read('src/features/home/homeHero.js'), /addEventListener\('scroll'/)
  })

  it('낮은 창에서 한 번에 이동해도 표지 구간의 교차가 바뀌어 헤더 상태가 실제 위치와 맞는다(가짜 Observer)', () => {
    // 표지는 사진 위 끝(0)부터 78% 지점까지의 구간이다. 높이 800 창: 구간은 0~약 810, 헤더 선 72.
    let cb
    class FakeObserver {
      constructor(callback) { cb = callback }
      observe() {}
      disconnect() {}
    }
    const stop = observeHero({}, FakeObserver)
    // 스크롤 0: 구간이 헤더 아래 영역과 겹친다 → 교차(처음 관찰 결과)
    cb([{ isIntersecting: true, boundingClientRect: { top: 0, bottom: 811 }, rootBounds: { top: 72 } }])
    assert.equal(homeHero.over, true)
    // 한 번에 맨 아래로(구간 전체가 헤더 선 위): 교차 아님, 구간 위 끝이 선 위 → 벗어남
    cb([{ isIntersecting: false, boundingClientRect: { top: -1500, bottom: -689 }, rootBounds: { top: 72 } }])
    assert.equal(homeHero.over, false)
    // 그 상태에서 한 번에 맨 위로: 다시 교차 → 사진 위
    cb([{ isIntersecting: true, boundingClientRect: { top: 0, bottom: 811 }, rootBounds: { top: 72 } }])
    assert.equal(homeHero.over, true)
    // 사진 위 끝이 헤더 선 아래에 있는 경우(구간이 아직 화면 아래)도 사진 위로 본다
    cb([{ isIntersecting: false, boundingClientRect: { top: 200, bottom: 1000 }, rootBounds: { top: 72 } }])
    assert.equal(homeHero.over, true)
    stop()
  })

  it('IntersectionObserver가 없으면 헤더를 기존 모양으로 둔다(투명한 채 남지 않는다)', () => {
    observeHero({}, undefined)
    assert.equal(homeHero.over, false)
  })

  it('헤더 투명 클래스는 홈이고 사진 머리가 그려져 있고 사진 위일 때만 붙는다', () => {
    const app = read('src/App.vue')
    assert.match(app, /const onHero = computed\(\(\) => isHome\.value && homeHero\.active && homeHero\.over\)/)
    assert.match(app, /'app-header--hero': onHero,/)
    const head = read('src/components/home/HomeHead.vue')
    assert.match(head, /onBeforeMount\(\(\) => \{\s*homeHero\.over = true\s*homeHero\.active = true/)
    assert.match(head, /onBeforeUnmount\(\(\) => \{\s*stop\(\)\s*homeHero\.active = false/)
  })
})

describe('떠 있는 AI 도우미 버튼 (사용자 결정 2026-12-22)', () => {
  it('768px 이상 홈에서 사진 위 AI 도우미 버튼이 보이는 동안만 숨긴다', () => {
    assert.equal(hidesAiFab({ routeName: 'home', wide: true, hero: { askVisible: true } }), true)
    assert.equal(hidesAiFab({ routeName: 'home', wide: true, hero: { askVisible: false } }), false) // 버튼이 화면 밖
    assert.equal(hidesAiFab({ routeName: 'prices', wide: true, hero: { askVisible: true } }), false) // 다른 경로
    assert.equal(hidesAiFab({ routeName: 'home', wide: false, hero: { askVisible: true } }), false) // 모바일은 기존 CSS 규칙 그대로
  })

  it('기본값은 공용 상태(homeHero)를 읽는다', () => {
    homeHero.askVisible = true
    assert.equal(hidesAiFab({ routeName: 'home', wide: true }), true)
    homeHero.askVisible = false
    assert.equal(hidesAiFab({ routeName: 'home', wide: true }), false)
  })

  it('버튼을 헤더 아래 영역에서 지켜보고, 관찰을 멈추면 보이지 않는 것으로 돌린다', () => {
    let seen
    class Observer {
      constructor(callback, options) {
        seen = { callback, options }
      }
      observe(target) {
        seen.target = target
      }
      disconnect() {
        seen.disconnected = true
      }
    }
    const button = {}
    const stop = observeHeroAsk(button, Observer)
    assert.equal(seen.target, button)
    assert.equal(seen.options.rootMargin, `-${HERO_HEADER_HEIGHT + 1}px 0px -1px 0px`)
    seen.callback([{ isIntersecting: true }])
    assert.equal(homeHero.askVisible, true)
    seen.callback([{ isIntersecting: true }, { isIntersecting: false }])
    assert.equal(homeHero.askVisible, false)
    seen.callback([{ isIntersecting: true }])
    stop()
    assert.equal(seen.disconnected, true)
    assert.equal(homeHero.askVisible, false)
  })

  it('버튼이 없거나 IntersectionObserver가 없으면 숨기지 않는다', () => {
    homeHero.askVisible = true
    observeHeroAsk({}, undefined)
    assert.equal(homeHero.askVisible, false)
    homeHero.askVisible = true
    observeHeroAsk(null, class {})
    assert.equal(homeHero.askVisible, false)
  })

  it('히어로 AI 버튼이 자기 자신을 지켜보게 한다', () => {
    const actions = read('src/components/home/HomeHeroActions.vue')
    assert.match(actions, /<a ref="ask" :href="AI_PATH" class="hero-button hero-button--ai"/)
    assert.match(actions, /onMounted\(\(\) => \(stop = observeHeroAsk\(ask\.value\)\)\)/)
    assert.match(actions, /onBeforeMount\(\(\) => \(homeHero\.askVisible = aiOn\)\)/)
  })

  it('AiEntry는 v-if 조건에 넣어 포커스 순서에서도 빠지고, 패널·경로 조건은 그대로다', () => {
    const entry = read('src/components/ai/AiEntry.vue')
    assert.match(entry, /const heroWide = useWide\(\)/)
    assert.match(entry, /\(route\.name === 'home' \|\| route\.name === 'prices'\) && !\(wide\.value && launcher\.panelOpen\) && !hidesAiFab\(\{ routeName: route\.name, wide: heroWide\.value \}\)/)
    assert.match(entry, /<button v-if="showButton"/)
    // 히어로 AI 버튼과 떠 있는 버튼은 같은 스위치를 따른다
    assert.match(read('src/components/home/HomeHeroActions.vue'), /const aiOn = env\.aiChat/)
    assert.match(read('src/App.vue'), /const AiEntry = env\.aiChat \?/)
  })
})

describe('AI 패널을 닫으면 패널을 연 요소로 포커스가 돌아간다', () => {
  const element = ({ connected = true, shown = true } = {}) => {
    const el = { focused: 0, isConnected: connected, focus() { this.focused += 1 }, getClientRects: () => (shown ? [{}] : []) }
    return el
  }
  const withWide = (activeElement, run) => {
    const saved = { window: globalThis.window, document: globalThis.document }
    globalThis.window = { matchMedia: () => ({ matches: true }) }
    globalThis.document = { activeElement, body: { tag: 'body' } }
    try {
      return run()
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete globalThis[key]
        else globalThis[key] = value
      }
      launcher.panelOpen = false
    }
  }
  const router = { push: () => assert.fail('1200px 이상은 패널을 연다') }

  it('히어로 버튼으로 열었으면 히어로 버튼, 떠 있는 버튼으로 열었으면 떠 있는 버튼', () => {
    const hero = element()
    const fab = element()
    withWide(hero, () => {
      openAi(router)
      assert.equal(launcher.panelOpen, true)
      assert.equal(returnAiFocus(null), hero) // 히어로 위에서는 떠 있는 버튼이 없다
    })
    assert.equal(hero.focused, 1)
    withWide(fab, () => {
      openAi(router)
      assert.equal(returnAiFocus(fab), fab)
    })
    assert.equal(fab.focused, 1)
  })

  it('연 요소가 문서에 없거나 숨겨졌거나 body이면 지금처럼 떠 있는 버튼(없으면 아무것도 하지 않음), 오류가 없다', () => {
    for (const gone of [element({ connected: false }), element({ shown: false })]) {
      const fab = element()
      withWide(gone, () => {
        openAi(router)
        assert.equal(returnAiFocus(fab), fab)
      })
      assert.equal(gone.focused, 0)
      assert.equal(fab.focused, 1)
    }
    withWide(undefined, () => {
      globalThis.document.activeElement = globalThis.document.body
      openAi(router)
      assert.equal(returnAiFocus(undefined), null)
    })
    // 한 번 돌려준 뒤에는 기억을 지운다
    assert.equal(returnAiFocus(null), null)
  })

  it('AiEntry의 닫기는 연 요소로 돌려주고, 패널을 여는 처리는 그대로다', () => {
    const entry = read('src/components/ai/AiEntry.vue')
    assert.match(entry, /launcher\.panelOpen = false\s*await nextTick\(\)\s*\/\/[^\n]*\n\s*returnAiFocus\(button\.value\)/)
    assert.doesNotMatch(entry, /button\.value\?\.focus\(\)/)
  })
})

describe('스크롤 단서', () => {
  const head = () => {
    const calls = []
    const target = { scrollIntoView: (options) => calls.push(options) }
    return { el: { nextElementSibling: target }, calls }
  }

  it('홈 머리 바로 다음(오늘의 가격 카드)으로 부드럽게 스크롤하고, 움직임 줄이기면 즉시 옮긴다', () => {
    const smooth = head()
    assert.equal(scrollToPrices(smooth.el, false), true)
    assert.deepEqual(smooth.calls, [{ behavior: 'smooth', block: 'start' }])
    const reduced = head()
    scrollToPrices(reduced.el, true)
    assert.deepEqual(reduced.calls, [{ behavior: 'auto', block: 'start' }])
    assert.equal(scrollToPrices({ nextElementSibling: null }, false), false)
    assert.equal(scrollToPrices(null, false), false)
  })

  it('PricePage에서 홈 머리 바로 다음은 가격 카드(불러오는 중·준비 중이면 그 자리 카드)다', () => {
    const page = read('src/components/price/PricePage.vue')
    assert.match(page, /<\/HomeHead>\s*<div v-else class="price-page__head">[\s\S]*?<\/div>\s*\n\s*<div v-if="status === 'loading'" class="panel home-first">/)
  })

  it('PC에만 보이는 반투명 어두운 칩이고, 첫 화면 아래쪽 가운데에 있다', () => {
    const pc = section('/* 768px 이상: 사진은 헤더 뒤(0)부터', '/* 지역 버튼:')
    assert.match(css, /\.home-head__cue \{\s*display: none;\s*\}/)
    assert.match(pc, /\.home-head__cue \{[^}]*top: calc\(var\(--home-first\) - var\(--header-height\) - 64px\);[^}]*left: 50%;[^}]*border-radius: 999px;\s*background: rgba\(11, 31, 21, 0\.45\);\s*color: var\(--color-primary-contrast\);/)
  })
})

describe('사진 머리 CSS (문서 4.3·5.2)', () => {
  const hero = section('/* ===== 홈 사진 머리 (SCRUM-161', '/* 지역 버튼:')

  it('초록 단색·그라데이션 바탕 없이 사진이고, 사진은 장식(CSS 배경·aria-hidden)이다', () => {
    assert.doesNotMatch(hero, /var\(--color-primary\) \d+%/)
    assert.match(hero, /url\('\.\.\/assets\/home\/home-hero-orchard-mobile\.webp'\) center \/ cover no-repeat/)
    assert.match(hero, /background-image: url\('\.\.\/assets\/home\/home-hero-orchard\.webp'\);\s*background-position: 27% center;/)
    assert.ok(existsSync(new URL('../src/assets/home/home-hero-orchard.webp', import.meta.url)))
    assert.ok(existsSync(new URL('../src/assets/home/home-hero-orchard-mobile.webp', import.meta.url)))
    assert.match(read('src/components/home/HomeHead.vue'), /<div class="home-head__photo" aria-hidden="true">/)
  })

  it('PC 덮개: 틴트 6%, 위쪽 검정 35%→0%(0–18%), 오른쪽 덮개 0%(40%)→42%(85%), 아래쪽은 사진 mask 불투명 1(78%)→0.4(90%)→0(100%)', () => {
    assert.match(hero, /linear-gradient\(to bottom, rgba\(0, 0, 0, 0\.35\) 0%, rgba\(0, 0, 0, 0\) 18%\),\s*linear-gradient\(to right, rgba\(11, 31, 21, 0\) 40%, rgba\(11, 31, 21, 0\.42\) 85%\),\s*rgba\(0, 0, 0, 0\.06\);/)
    const pcMask = 'linear-gradient\\(to bottom, black 78%, rgb\\(0 0 0 \\/ 0\\.4\\) 90%, transparent 100%\\);'
    assert.match(hero, new RegExp(`-webkit-mask-image: ${pcMask}\\s*mask-image: ${pcMask}`))
    assert.match(hero, /height: calc\(var\(--home-first\) \+ 240px\); \/\* 시안 1140 \*\//)
  })

  it('모바일 덮개: 틴트 8% 위에 위쪽 덮개(0.34 → 42% 0.26 → 66% 0), 아래쪽은 사진 mask 불투명 1(55%)→0.4(78%)→0(100%)', () => {
    assert.match(hero, /\.home-head__photo::before \{\s*background:\s*linear-gradient\(to bottom, rgba\(11, 31, 21, 0\.34\) 0%, rgba\(11, 31, 21, 0\.26\) 42%, rgba\(11, 31, 21, 0\) 66%\),\s*rgba\(11, 31, 21, 0\.08\);/)
    assert.match(hero, /\.home-head \.page-title,\s*\.home-head \.page-description \{[^}]*text-shadow: 0 1px 8px rgba\(5, 26, 15, 0\.35\);/)
    const mobileMask = 'linear-gradient\\(to bottom, black 55%, rgb\\(0 0 0 \\/ 0\\.4\\) 78%, transparent 100%\\);'
    assert.match(hero, new RegExp(`-webkit-mask-image: ${mobileMask}\\s*mask-image: ${mobileMask}`))
    assert.match(hero, /height: 420px;/)
  })

  it('아래쪽 흐림은 바탕색 덮개(::after)가 아니라 사진 요소 자체의 mask다(소수점 위치에서 맨 아래 사진 줄이 비치지 않는다)', () => {
    assert.doesNotMatch(hero, /\.home-head__photo::after/)
    assert.doesNotMatch(hero, /rgba\(244, 246, 245/)
    const photo = hero.match(/\n\.home-head__photo \{[^}]*\}/)[0]
    assert.match(photo, /-webkit-mask-image: linear-gradient\(/)
    assert.match(photo, /\n  mask-image: linear-gradient\(/)
  })

  it('사진 폭은 스크롤바를 뺀 #app 폭(cqi)이고 100vw를 쓰지 않는다(홈에서만 #app이 크기 기준)', () => {
    const photo = hero.match(/\n\.home-head__photo \{[^}]*\}/)[0]
    assert.doesNotMatch(photo, /100vw|50vw/)
    assert.match(photo, /left: 50%;[^}]*width: 100cqi;[^}]*margin-left: -50cqi;/)
    assert.match(hero, /#app:has\(\.price-page--home\) \{\s*container-type: inline-size;\s*\}/)
    assert.equal((css.match(/#app[^{}]*\{\s*container-type/g) ?? []).length, 1, '다른 화면의 #app은 그대로')
  })

  it('표지는 사진 위 끝부터 78%까지의 세로 구간이다(점이면 낮은 화면에서 한 번에 건너뛸 때 관찰 결과가 오지 않는다)', () => {
    const sentinel = hero.match(/\.home-head__sentinel \{[^}]*\}/)[0]
    assert.match(sentinel, /top: 0;/)
    assert.match(sentinel, /width: 1px;/)
    assert.match(sentinel, /height: 78%;/)
    // 표지가 사진 안에서 차지하는 구간의 끝(78%)은 사진 mask가 흐려지기 시작하는 높이(PC 78%)와 같다
    assert.match(hero, /black 78%, rgb\(0 0 0 \/ 0\.4\) 90%/)
  })

  it('표지는 잘리지 않는 가로 가운데에 있다(양끝 left: 0이면 잘려 교차가 바뀌지 않는다)', () => {
    const sentinel = hero.match(/\.home-head__sentinel \{[^}]*\}/)[0]
    assert.match(sentinel, /left: 50%;/)
    assert.doesNotMatch(sentinel, /left: 0;|right: 0;/)
  })

  it('제목·부제목: Gowun Dodum Regular, 오른쪽 정렬, 테두리 굵기(모바일 0.8/0.38, PC 1.6/0.6), 크기 모바일 32/15·PC 64/24, 간격 14·32', () => {
    assert.match(hero, /font-family: 'Gowun Dodum', /)
    assert.match(hero, /\.home-head \{[^}]*text-align: right;/)
    assert.match(hero, /font-size: 2rem;[^}]*-webkit-text-stroke: 0\.8px currentColor;/)
    assert.match(hero, /font-size: 0\.9375rem;[^}]*-webkit-text-stroke: 0\.38px currentColor;/)
    assert.match(hero, /text-shadow: 0 1px 8px rgba\(5, 26, 15, 0\.35\);/)
    assert.match(hero, /font-size: 4rem;[^}]*-webkit-text-stroke-width: 1\.6px;/)
    assert.match(hero, /margin-top: 14px;[^}]*font-size: 1\.5rem;[^}]*-webkit-text-stroke-width: 0\.6px;/)
    assert.match(hero, /\.home-head__actions \{[^}]*justify-content: flex-end;[^}]*margin: 32px 0 0;/)
  })

  it('글꼴은 저장소와 함께 배포하고(unicode-range 조각) 라이선스 파일이 있다', () => {
    assert.match(read('src/main.js'), /import '@fontsource\/gowun-dodum\/400\.css'/)
    assert.match(JSON.parse(read('package.json')).dependencies['@fontsource/gowun-dodum'] ?? '', /^\d+\.\d+\.\d+$/, '정확한 버전 고정')
    assert.match(read('public/licenses/GowunDodum-OFL.txt'), /Gowun Dodum Project Authors[\s\S]*SIL OPEN FONT LICENSE Version 1\.1/)
  })

  it('알약 고스트 버튼: 반경 999, 흰색 40% 테두리, 여백 왼 24·오 6·위아래 6, 40px 원(흰색 12%)', () => {
    assert.match(hero, /\.hero-button \{[^}]*padding: 6px 6px 6px 24px;\s*border: 1px solid rgba\(255, 255, 255, 0\.4\);\s*border-radius: 999px;/)
    assert.match(hero, /\.hero-button__arrow \{[^}]*width: 40px;\s*height: 40px;\s*border-radius: 50%;\s*background: rgba\(255, 255, 255, 0\.12\);/)
  })
})

describe('AI 패널을 연 홈의 사진 (SCRUM-165)', () => {
  it('패널이 본문을 왼쪽으로 밀어도 사진은 화면 왼쪽 끝부터 폭 그대로 깔려 투명한 헤더 뒤가 비지 않는다(1200px 이상)', () => {
    const panel = section('/* v5.1: 패널은 헤더 아래에 열리고', '/* v5.1(SCRUM-131)')
    assert.match(panel, /@media \(min-width: 1200px\) \{/)
    // 본문 왼쪽 여백과 같은 식이라야 사진 왼쪽 끝이 화면 왼쪽 끝에 닿는다
    const gap = 'max\\(24px, \\(100vw - var\\(--ai-panel-width\\) - var\\(--container-max\\)\\) \\/ 2\\)'
    assert.match(panel, new RegExp(`padding-left: ${gap};`))
    assert.match(panel, new RegExp(`\\.ai-panel-open \\.home-head__photo \\{\\s*left: calc\\(-1 \\* ${gap}\\);\\s*margin-left: 0;\\s*\\}`))
    // 사진 폭(100cqi)은 건드리지 않는다. 패널·헤더 규칙은 그대로다.
    assert.doesNotMatch(panel, /home-head__photo \{[^}]*[^-]width:/)
    assert.match(read('src/styles/ai.css'), /\.ai-panel \{\s*position: fixed;\s*top: var\(--header-height, 73px\);/)
  })
})

describe('헤더: 홈 사진 위에서만 투명 (CSS)', () => {
  const pc = section('/* 768px 이상의 홈 (SCRUM-155', '/* 767px 이하의 홈 (SCRUM-161')
  const mobile = section('/* 767px 이하의 홈 (SCRUM-161', '/* main / footer */')

  it('768px 이상: 홈 + 사진 위일 때만 바탕·아래 선이 없다', () => {
    assert.match(pc, /\.app-header--home\.app-header--hero,\s*\.app-header--home\.app-header--hero\.is-scrolled \{\s*border-bottom-color: transparent;\s*background: none;/)
    // 투명 바탕은 홈 클래스와 함께일 때만
    for (const m of css.matchAll(/([^{}]*)\{[^}]*background: none;[^}]*\}/g)) {
      if (m[1].includes('app-header--hero')) assert.match(m[1], /\.app-header--home\.app-header--hero/)
    }
  })

  it('768px 이상: 사진을 벗어난 홈 헤더(--hero 없음)는 다른 화면과 같은 기본 흰 헤더 규칙을 쓴다(사용자 요청 2026-12-18)', () => {
    // 768px 이상의 홈 규칙은 모두 사진 위(--hero)일 때만 걸린다. 홈만의 초록 바탕·흰 글자 규칙이 남아 있지 않다.
    const selectors = [...pc.matchAll(/\n  ([^{}\n@/][^{}]*?) \{/g)].map((m) => m[1])
    assert.ok(selectors.length >= 10)
    for (const selector of selectors) {
      // 선택자 목록은 줄마다 하나다(:is(...) 안의 쉼표는 나누지 않는다)
      for (const part of selector.split(/,\s*\n\s*/)) assert.match(part, /\.app-header--hero/, part)
    }
    assert.doesNotMatch(pc, /background: var\(--color-primary\)/)
    // 그 결과 쓰이는 기본 흰 헤더: 흰 바탕·아래 선, 겹치면 흰 베일, 현재 메뉴는 초록 굵은 글자 + 초록 막대
    assert.match(css, /\.app-header \{\s*background: var\(--color-surface\);\s*border-bottom: 1px solid var\(--color-border\);/)
    assert.match(css, /\.app-header\.is-scrolled \{\s*background: var\(--color-header-veil\);/)
    assert.match(css, /\.main-nav \.nav-link\.is-active \{\s*color: var\(--color-primary\);\s*font-weight: 700;/)
    assert.match(css, /\.main-nav \.nav-link\.is-active::after \{[^}]*background: var\(--color-primary\);/)
    // 헤더 클래스: 사진 위 표시는 홈·사진 머리·사진 위 세 조건이 모두 맞을 때만
    assert.match(read('src/App.vue'), /const onHero = computed\(\(\) => isHome\.value && homeHero\.active && homeHero\.over\)/)
  })

  it('767px 이하: 초록 바탕을 없애고 로고·아이콘·글자에 그림자, 프로필은 둥근 바탕이 아니라 안쪽 아이콘에만', () => {
    assert.match(mobile, /@media \(max-width: 767px\) \{\s*\.app-header--home\.app-header--hero \{\s*background: none;/)
    assert.match(mobile, /\.account-menu__icon, \.account-menu__image\) \{\s*filter: drop-shadow\(0 1px 6px rgba\(5, 26, 15, 0\.35\)\);/)
    assert.doesNotMatch(mobile, /account-menu__button::before[^{]*\{[^}]*shadow/)
  })
})

describe('히어로 버튼은 스위치를 따른다 (SSR)', () => {
  async function renderWith(values, file) {
    const saved = {}
    for (const [key, value] of Object.entries(values)) {
      saved[key] = process.env[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    const vite = await createServer({
      root,
      configFile: `${root}/vite.config.js`,
      logLevel: 'silent',
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, ws: false },
    })
    try {
      const [{ createSSRApp, h }, { renderToString }, { createRouter, createMemoryHistory }, { default: Component }] = await Promise.all([
        import('vue'),
        import('vue/server-renderer'),
        import('vue-router'),
        vite.ssrLoadModule(file),
      ])
      const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
      await router.push('/')
      const props = file.endsWith('HomeHead.vue') ? { title: '농산물 가격을 한눈에', description: '출하 전에 시세부터 확인하세요' } : {}
      return await renderToString(createSSRApp({ render: () => h(Component, props) }).use(router))
    } finally {
      await vite.close()
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  }
  const actions = '/src/components/home/HomeHeroActions.vue'

  it('둘 다 켜지면 출하 지켜보기(/watch)·AI 도우미(/ai) 순서이고 화살표는 읽지 않는다', async () => {
    const html = await renderWith({ VITE_SHIPMENT_WATCH: 'true', VITE_AI_CHAT: 'true' }, actions)
    const links = [...html.matchAll(/<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)]
    assert.deepEqual(links.map((m) => m[1]), ['/watch', '/ai'])
    assert.match(links[0][2], /출하 지켜보기/)
    assert.match(links[1][2], /AI 도우미/)
    assert.equal((html.match(/class="hero-button__arrow" aria-hidden="true"/g) ?? []).length, 2)
  })

  it('출하 지켜보기 스위치만 켜지면 그 버튼 하나, 둘 다 꺼지면(기본) 아무것도 그리지 않는다', async () => {
    const one = await renderWith({ VITE_SHIPMENT_WATCH: 'true', VITE_AI_CHAT: undefined }, actions)
    assert.match(one, /href="\/watch"/)
    assert.doesNotMatch(one, /href="\/ai"|AI 도우미/)
    const none = await renderWith({ VITE_SHIPMENT_WATCH: undefined, VITE_AI_CHAT: undefined }, actions)
    assert.doesNotMatch(none, /hero-button|<ul/)
  })

  it('홈 머리: h1 하나, 사진은 aria-hidden, 스크롤 단서는 버튼(화살표는 읽지 않음)', async () => {
    const html = await renderWith({}, '/src/components/home/HomeHead.vue')
    assert.equal((html.match(/<h1[\s>]/g) ?? []).length, 1)
    assert.match(html, /<div class="home-head__photo" aria-hidden="true"><span class="home-head__sentinel"><\/span><\/div>/)
    assert.match(html, /<button type="button" class="home-head__cue">오늘의 가격 보기<span aria-hidden="true"> ↓<\/span><\/button>/)
    assert.doesNotMatch(html, /<img/)
  })
})

describe('AI 패널 전환 (SCRUM-166)', () => {
  const panel = section('/* v5.1: 패널은 헤더 아래에 열리고', '/* v5.1(SCRUM-131)')
  it('본문·바닥글·홈 사진이 0.2초 ease로 움직이고, 닫힌 상태도 같은 속성(양옆 안쪽 여백)으로 적는다', () => {
    assert.match(panel, /\.app-main \{\s*width: auto;\s*max-width: none;\s*margin-inline: 0;\s*padding-inline: max\(16px, calc\(\(100% - var\(--container-max\)\) \/ 2 \+ 16px\)\);/)
    assert.match(panel, /\.app-main,\s*\.app-footer,\s*\.app-main \.home-head__photo \{\s*transition:\s*padding 0\.2s ease,\s*left 0\.2s ease;/)
  })
  it('홈 사진의 닫힌 상태 값은 본문 안쪽 여백과 같은 식이다(전환 도중에도 왼쪽 끝에 붙음)', () => {
    assert.match(panel, /\.app-main \.home-head__photo \{\s*left: calc\(-1 \* max\(16px, calc\(\(100cqi - var\(--container-max\)\) \/ 2 \+ 16px\)\)\);\s*margin-left: 0;/)
    // 열린 상태 규칙은 닫힌 상태 규칙보다 뒤에 있어 이긴다
    assert.ok(panel.indexOf('.app-main .home-head__photo {') < panel.indexOf('.ai-panel-open .home-head__photo {'))
  })
  it('움직임 줄이기에서는 본문 전환(전역 transition: none)과 패널 등장 모두 없다', () => {
    assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\*,\s*\*::before,\s*\*::after \{\s*scroll-behavior: auto !important;\s*transition: none !important;/)
    assert.match(read('src/styles/ai.css'), /animation: ai-panel-in 0\.2s ease;/)
    assert.match(read('src/styles/ai.css'), /prefers-reduced-motion: reduce\) \{\s*\.ai-panel \{\s*animation: none;/)
  })
})
