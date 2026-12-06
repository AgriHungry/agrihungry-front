import { defineStore } from 'pinia'
import { onScopeDispose } from 'vue'
import { useProfile } from '@/composables/useProfile'
import { loadProfileSource } from '@/features/profile/profileSource'
import { useAuthStore } from './auth'

/**
 * 내 정보(M-1 GET /members/me) 저장소 (SCRUM-90).
 *
 * - 필요할 때 불러온다(ensureLoaded). 로그인만으로 M-1을 부르지 않는다: 화면이 쓰기 전에는 요청이 없다.
 * - 세션이 끝나거나 다른 계정으로 바뀌면 connectStores가 reset()을 부른다. 진행 중 요청은 취소되고 늦게 온 응답은 버려진다.
 * - 비로그인 상태에서는 요청하지 않는다.
 * - 불러오는 중·실패는 status·error로 화면이 그대로 보여 줄 수 있다 (useProfile과 같은 값·같은 규칙).
 *
 * @param {string} id
 * @param {{ fetchMe?: (params: { signal: AbortSignal }) => Promise<object> }} [deps] fetchMe: 테스트용 주입. 기본은 프로필 소스(개발 mock 또는 실제 BE)의 M-1.
 */
export function defineUserStore(id, { fetchMe = defaultFetchMe } = {}) {
  return defineStore(id, () => {
    const auth = useAuthStore()
    const me = useProfile(fetchMe)
    let inflight = null

    function track(promise) {
      const mine = promise.finally(() => {
        if (inflight === mine) inflight = null
      })
      inflight = mine
      return mine
    }

    /** 화면을 비우고 새로 받는다 (재시도 버튼 등). 로그인 상태가 아니면 아무것도 하지 않는다. */
    function load() {
      if (!auth.hasAccountSession) return Promise.resolve()
      return track(me.load())
    }

    /** 보이는 값은 둔 채 다시 받는다. 값이 없으면 load와 같다. */
    function refresh() {
      if (!auth.hasAccountSession) return Promise.resolve()
      return track(me.refresh())
    }

    /** 이미 불러왔으면 그대로, 진행 중이면 그 요청을 기다리고, 아니면(idle·실패) 불러온다. */
    function ensureLoaded() {
      if (!auth.hasAccountSession) return Promise.resolve()
      if (me.status.value === 'success') return Promise.resolve()
      if (inflight) return inflight
      return load()
    }

    /** 서버가 돌려준 최신 값(M-2 응답)으로 바꾼다. */
    function replace(next) {
      if (!auth.hasAccountSession) return
      inflight = null
      me.replace(next)
    }

    /** 서버 응답으로 확인된 일부 필드만 바꾼다 (이미지 교체·삭제의 M-3·M-4 결과). 값이 없으면 하지 않는다. */
    function patch(fields) {
      const current = me.profile.value
      if (!current || !auth.hasAccountSession) return
      me.replace({ ...current, ...fields })
    }

    /** 세션 경계: 값·오류·진행 중 요청을 모두 비운다. */
    function reset() {
      inflight = null
      me.reset()
    }

    onScopeDispose(reset)

    return {
      status: me.status,
      profile: me.profile,
      error: me.error,
      refreshError: me.refreshError,
      load,
      refresh,
      ensureLoaded,
      replace,
      patch,
      reset,
    }
  })
}

async function defaultFetchMe(params) {
  const source = await loadProfileSource()
  return source.api.getMe(params)
}

export const useUserStore = defineUserStore('user')
