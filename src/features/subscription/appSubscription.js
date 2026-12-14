/* global __AGRIHUNGRY_DEV_SERVER__ */
import { apiClient } from '@/api/client'
import { authSession } from '@/auth/appSession'
import { browserSessionStorage } from '@/auth/socialLogin'
import { env } from '@/config/env'
import { registrationMethod, startCardRegistration } from './cardRegistration'
import { createCardReturnController } from './cardReturn'
import { createSubscriptionApi } from './subscriptionApi'
import { CARD_FAIL_PATH, CARD_SUCCESS_PATH } from './subscriptionContract'
import { loadTossPayments } from './tossSdk'

/** 구독 화면이 함께 쓰는 앱 전역 연결. 구독 화면을 처음 불러올 때 만들어진다. */
export const subscriptionApi = createSubscriptionApi(apiClient)

// 키가 없을 때의 가짜 카드 등록은 개발 서버에만 있다. 빌드에서는 경로 문자열까지 빠진다.
const fakePath = __AGRIHUNGRY_DEV_SERVER__ ? '/dev/subscription/fake-card' : null
export const cardMethod = registrationMethod({ clientKey: env.tossClientKey, fakePath })

/** @param {{ flow: 'start'|'change', termsVersion?: string, router: import('vue-router').Router }} options */
export function registerCard({ flow, termsVersion, router }) {
  const absolute = (path) => new URL(router.resolve(path).href, window.location.origin).href
  return startCardRegistration({
    flow,
    termsVersion,
    method: cardMethod,
    clientKey: env.tossClientKey,
    api: subscriptionApi,
    storage: browserSessionStorage(),
    successUrl: absolute(CARD_SUCCESS_PATH),
    failUrl: absolute(CARD_FAIL_PATH),
    loadToss: () => loadTossPayments(),
    // 실제 등록창처럼 화면을 새로 불러온다.
    goFake: () => window.location.assign(router.resolve(fakePath).href),
  })
}

export const cardReturn = createCardReturnController({ api: subscriptionApi, storage: browserSessionStorage })

let previous = authSession.getState().status
authSession.subscribe((next) => {
  if (previous === 'authenticated' && next.status !== 'authenticated') cardReturn.reset()
  previous = next.status
})
