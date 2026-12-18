/**
 * AI 도우미 진입: 보고 있던 지역·품목(예시 질문·regionCode)과 PC 패널의 열림 상태. 메모리에만 둔다.
 * PC(1200px 이상)는 지금 화면 오른쪽에 패널을 열고, 그보다 좁으면 /ai 화면으로 간다.
 */
import { reactive } from 'vue'
import { asRegionCode } from './aiContract.js'

export const AI_PATH = '/ai'
export const AI_WIDE_QUERY = '(min-width: 1200px)'

export const launcher = reactive({ context: null, regionCode: null, panelOpen: false })

const isWide = () => typeof window !== 'undefined' && window.matchMedia?.(AI_WIDE_QUERY).matches === true

/**
 * @param {import('vue-router').Router} router
 * @param {{ context?: { regionCode: string, regionName: string, itemName: string } | null, regionCode?: string | null }} [options]
 *   context: 가격 화면의 "이 시세 물어보기"일 때만. 없으면 기본 예시 질문을 보인다.
 */
export function openAi(router, { context = null, regionCode = null } = {}) {
  launcher.context = context
  launcher.regionCode = asRegionCode(context?.regionCode) ?? asRegionCode(regionCode)
  if (isWide()) {
    opener = globalThis.document?.activeElement ?? null
    launcher.panelOpen = true
  } else router.push(AI_PATH)
}

// 패널을 연 요소(SCRUM-161). DOM 요소라 반응형 상태(launcher)에 넣지 않는다.
let opener = null

/**
 * 패널이 닫힐 때 포커스를 패널을 연 요소로 돌려준다(떠 있는 버튼·홈 히어로 버튼·"이 시세 물어보기" 등).
 * 연 요소가 문서에 없거나 숨겨졌거나 본문(body)이면 지금까지처럼 fallback(떠 있는 버튼, 없으면 null)에 준다.
 * @returns {Element | null} 포커스를 준 요소
 */
export function returnAiFocus(fallback) {
  const target = opener
  opener = null
  const usable =
    target && target !== globalThis.document?.body && target.isConnected === true && typeof target.focus === 'function' && target.getClientRects?.().length > 0
  const next = usable ? target : (fallback ?? null)
  next?.focus?.()
  return next
}
