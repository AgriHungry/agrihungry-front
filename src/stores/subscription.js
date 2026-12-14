import { defineStore } from 'pinia'
import { ref, shallowRef, watch } from 'vue'
import { apiClient } from '@/api/client'
import { createSubscriptionApi } from '@/features/subscription/subscriptionApi'
import { useAuthStore } from './auth'

/**
 * 요금제(공개)와 내 구독(회원). 스위치(VITE_SUBSCRIPTION)가 켜진 화면만 이 저장소를 만든다.
 * planStatus·mineStatus: idle | loading | ready | unavailable(503 SUBSCRIPTION_UNAVAILABLE) | error
 * 로그인 상태가 끝나거나 계정이 바뀌면 내 구독을 즉시 비운다. 다시 받는 동안에는 이전 값을 보인다.
 */
export function defineSubscriptionStore(id, { api = createSubscriptionApi(apiClient) } = {}) {
  return defineStore(id, () => {
    const auth = useAuthStore()

    function resource(fetch) {
      const data = shallowRef(null)
      const status = ref('idle')
      const error = shallowRef(null)
      let version = 0
      let inflight = null
      function load() {
        if (inflight) return inflight
        const mine = ++version
        if (!data.value) status.value = 'loading'
        error.value = null
        inflight = fetch()
          .then(
            (value) => {
              if (mine !== version) return
              data.value = value
              status.value = 'ready'
            },
            (failure) => {
              if (mine !== version) return
              data.value = null
              error.value = failure
              status.value = failure?.code === 'SUBSCRIPTION_UNAVAILABLE' ? 'unavailable' : 'error'
            },
          )
          .finally(() => {
            if (mine === version) inflight = null
          })
        return inflight
      }
      function set(value) {
        version += 1
        inflight = null
        data.value = value
        error.value = null
        status.value = value ? 'ready' : 'idle'
      }
      return { data, status, error, load, set }
    }

    const plan = resource(() => api.plan())
    const mine = resource(() => api.mine())
    watch(() => auth.hasAccountSession, () => mine.set(null), { flush: 'sync' })

    return {
      plan: plan.data,
      planStatus: plan.status,
      planError: plan.error,
      loadPlan: plan.load,
      ensurePlan: () => (plan.status.value === 'ready' ? Promise.resolve() : plan.load()),
      mine: mine.data,
      mineStatus: mine.status,
      mineError: mine.error,
      loadMine: () => (auth.hasAccountSession ? mine.load() : Promise.resolve()),
      /** 서버가 돌려준 최신 값. null이면 다음 loadMine이 새로 받는다. */
      setMine: (value) => mine.set(value),
    }
  })
}

export const useSubscriptionStore = defineSubscriptionStore('subscription')
