/**
 * 홈 히어로(SCRUM-161) 상태: 헤더가 지금 과수원 사진 위에 있는지.
 * 홈 머리(HomeHead)가 사진 안의 표지(sentinel)를 IntersectionObserver로 지켜보고 값을 바꾸며, App.vue의 헤더가 이 값으로 투명 모양을 정한다.
 * 스크롤 이벤트를 쓰지 않으므로 스크롤마다 계산하지 않는다.
 */
import { reactive } from 'vue'

/** 768px 이상의 고정 헤더 높이(base.css --header-height). 표지가 이 선을 넘어 위로 가면 헤더가 사진을 벗어난 것이다. */
export const HERO_HEADER_HEIGHT = 72

/**
 * active: 홈 머리가 화면에 있다(다른 경로·홈 머리가 그려지기 전에는 false라 헤더가 기존 모양이다).
 * over: 헤더가 사진 위에 있다. 처음에는 맨 위에서 시작한다고 보고 true, 관찰 결과가 오면 바뀐다.
 * askVisible: 사진 위 "AI 도우미" 버튼이 화면에 보인다(HomeHeroActions가 켜고 끈다). 버튼이 없으면 false다.
 */
export const homeHero = reactive({ active: false, over: true, askVisible: false })

/**
 * 관찰 결과 하나로 헤더가 사진 위에 있는지 정한다.
 * 표지는 사진 위 끝부터 78% 지점까지의 세로 구간이다(base.css .home-head__sentinel). 그 구간이 헤더 아래 보이는 영역과 겹치면(교차) 사진 위다.
 * 겹치지 않고 구간 위 끝이 헤더 선 아래에 있으면(사진이 아직 화면 아래) 역시 사진 위, 구간이 헤더 선 위로 올라가 보이지 않으면 벗어났다.
 * 구간은 스크롤 0에서 이미 교차 상태라, 한 번에 맨 아래·맨 위로 건너뛰어도 교차가 바뀌어 관찰 결과가 온다.
 * @param {{ isIntersecting: boolean, boundingClientRect: { top: number }, rootBounds?: { top: number } | null }} entry
 */
export function isOverHero(entry) {
  if (entry.isIntersecting) return true
  const line = entry.rootBounds?.top ?? HERO_HEADER_HEIGHT
  return entry.boundingClientRect.top >= line
}

/**
 * 표지를 지켜보기 시작한다. IntersectionObserver가 없으면 헤더를 기존 모양(over=false)으로 둔다: 스크롤해도 투명한 채 남지 않게.
 * @returns {() => void} 관찰을 멈추는 함수
 */
export function observeHero(sentinel, Observer = globalThis.IntersectionObserver) {
  if (!sentinel || typeof Observer !== 'function') {
    homeHero.over = false
    return () => {}
  }
  const observer = new Observer(
    (entries) => {
      const last = entries[entries.length - 1]
      if (last) homeHero.over = isOverHero(last)
    },
    { rootMargin: `-${HERO_HEADER_HEIGHT}px 0px 0px 0px` },
  )
  observer.observe(sentinel)
  return () => observer.disconnect()
}

/**
 * 사진 위 "AI 도우미" 버튼이 고정 헤더 아래 화면에 1px이라도 보이는지 지켜본다(SCRUM-171).
 * 위 여백을 헤더 높이보다 1px 크게 잡아, 헤더 선에 닿기만 한 상태는 보이지 않는 것으로 친다.
 * IntersectionObserver가 없으면 보이지 않는 것으로 둔다: 떠 있는 버튼이 늘 있게.
 * @returns {() => void} 관찰을 멈추는 함수
 */
export function observeHeroAsk(button, Observer = globalThis.IntersectionObserver) {
  if (!button || typeof Observer !== 'function') {
    homeHero.askVisible = false
    return () => {}
  }
  const observer = new Observer(
    (entries) => {
      const last = entries[entries.length - 1]
      if (last) homeHero.askVisible = last.isIntersecting
    },
    { rootMargin: `-${HERO_HEADER_HEIGHT + 1}px 0px -1px 0px` },
  )
  observer.observe(button)
  return () => {
    observer.disconnect()
    homeHero.askVisible = false
  }
}

/**
 * 떠 있는 AI 도우미 버튼을 숨기는지 (사용자 결정 2026-12-22, 12-18 결정을 바꿈): 768px 이상 홈에서 사진 위 "AI 도우미" 버튼이 보이는 동안만.
 * 두 버튼은 같은 스위치(env.aiChat)를 따르므로 스위치가 꺼지면 둘 다 없다. 다른 경로·767px 이하에서는 원래 규칙 그대로다.
 * @param {{ routeName: unknown, wide: boolean, hero?: { askVisible: boolean } }} state
 */
export function hidesAiFab({ routeName, wide, hero = homeHero }) {
  return routeName === 'home' && wide === true && hero.askVisible === true
}

/**
 * 스크롤 단서: 홈 머리 바로 다음 요소(오늘의 가격 카드. 불러오는 중·준비 중 상태에서는 그 자리의 카드)로 스크롤한다.
 * 움직임 줄이기 설정이면 즉시 옮긴다. 고정 헤더 높이는 html의 scroll-padding-top이 맡는다.
 * @returns {boolean} 스크롤할 대상이 있었는지
 */
export function scrollToPrices(head, reducedMotion = prefersReducedMotion()) {
  const target = head?.nextElementSibling
  if (!target?.scrollIntoView) return false
  target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' })
  return true
}

function prefersReducedMotion() {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}
