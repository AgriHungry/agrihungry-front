import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

export const CATALOG_STALE_MS = 5 * 60 * 1000

/**
 * 가격 기준 데이터 저장소 (SCRUM-90): 지역 목록(I-0)과 지역별 품목 목록(I-1).
 * 홈과 가격 화면이 같은 기준 데이터를 각자 요청하지 않도록 한 번 받은 값을 나눠 쓴다.
 *
 * 정책
 * - 신선도: 받은 지 CATALOG_STALE_MS(5분) 안이면 요청 없이 돌려준다. 지나면 다시 받는다(오래된 값을 보여 주지 않는다).
 * - 중복 요청: 같은 키(소스 + 지역)의 요청이 진행 중이면 하나를 공유한다.
 * - 실패: 저장하지 않는다. 같은 호출을 다시 하면(재시도) 새로 요청한다. 빈 목록·배열이 아닌 응답도 저장하지 않는다(재시도가 막히지 않게).
 * - 중단: 호출자마다 자기 signal을 가진다. 한 호출자가 중단해도(화면 이동·빠른 지역 전환) 같은 요청을 기다리는 다른 호출자는 영향이 없고,
 *   기다리는 호출자가 모두 중단하면 실제 요청도 취소한다. 중단된 호출자의 Promise는 AbortError로 끝난다.
 * - 소스 구분: kind와 scenario가 키에 들어간다. 개발 mock 시나리오를 바꾸면 다른 데이터로 본다(운영은 'live:' 하나).
 * - 로그인과 무관한 공개 데이터라 로그아웃·계정 전환에서 비우지 않는다.
 *
 * 가격 시계열(I-3)·예측(I-4)·최신 개요(I-2)·관련 글은 옮기지 않는다: 지역·품목·기간 조건마다 달라 공유할 단위가 없고, 최신 개요는 자주 바뀐다.
 *
 * @param {string} id
 * @param {{ now?: () => number, staleMs?: number }} [options]
 */
export function definePriceCatalogStore(id, { now = Date.now, staleMs = CATALOG_STALE_MS } = {}) {
  return defineStore(id, () => {
    /** { [sourceKey]: { at: number, list: object[] } } / { [`${sourceKey}|${region}`]: { at, list } } (바뀔 때마다 새 객체로 교체) */
    const regions = shallowRef({})
    const items = shallowRef({})
    /** key → { promise, waiters, controller } */
    const inflight = new Map()

    const fresh = (entry) => entry && now() - entry.at < staleMs

    function abortError() {
      return new DOMException('The operation was aborted.', 'AbortError')
    }

    /** 호출자의 signal이 중단되면 이 호출자만 AbortError로 끝나고, 마지막 호출자가 떠나면 공유 요청을 취소한다. */
    function join(entry, signal, onAbandoned) {
      if (signal?.aborted) return Promise.reject(abortError())
      entry.waiters += 1
      return new Promise((resolve, reject) => {
        let left = false
        const leave = () => {
          if (left) return false
          left = true
          signal?.removeEventListener('abort', onAbort)
          entry.waiters -= 1
          return true
        }
        const onAbort = () => {
          if (leave()) {
            reject(abortError())
            if (entry.waiters === 0) {
              // 거절이 전파되기를 기다리지 않고 지금 진행 중 목록에서 뺀다: 같은 틱에 같은 키를 다시 요청한 호출자가 취소된 요청에 합류하지 않게 한다.
              onAbandoned()
              entry.controller.abort()
            }
          }
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        entry.promise.then(
          (value) => leave() && resolve(value),
          (error) => leave() && reject(error),
        )
      })
    }

    function cached(table, key) {
      const entry = table.value[key]
      return fresh(entry) ? entry.list : null
    }

    function request({ key, table, load, signal }) {
      // 이미 중단된 호출은 요청을 시작하지 않는다.
      if (signal?.aborted) return Promise.reject(abortError())
      const hit = cached(table, key)
      if (hit) return Promise.resolve(hit)
      let entry = inflight.get(key)
      const forget = () => {
        if (inflight.get(key) === entry) inflight.delete(key)
      }
      if (!entry) {
        const controller = new AbortController()
        entry = { waiters: 0, controller, promise: null }
        const promise = (async () => {
          const list = await load(controller.signal)
          // 빈 목록·잘못된 모양은 저장하지 않는다: 같은 호출을 다시 하면 새로 요청한다.
          if (Array.isArray(list) && list.length > 0) table.value = { ...table.value, [key]: { at: now(), list } }
          return list
        })()
        entry.promise = promise
        inflight.set(key, entry)
        promise.then(forget, forget)
      }
      return join(entry, signal, forget)
    }

    const sourceKey = (source) => `${source?.kind ?? 'unknown'}:${source?.scenario ?? ''}`

    /** I-0 */
    function getRegions(source, { signal } = {}) {
      const key = sourceKey(source)
      return request({ key, table: regions, load: (s) => source.api.getRegions({ signal: s }), signal })
    }

    /** I-1 */
    function getItems(source, { region, signal } = {}) {
      const key = `${sourceKey(source)}|${region}`
      return request({ key, table: items, load: (s) => source.api.getItems({ region, signal: s }), signal })
    }

    /** 가격 화면용: 소스 API 중 I-0·I-1만 저장소를 거치게 한 같은 모양의 API. 나머지는 그대로 넘긴다. */
    function apiFor(source) {
      return {
        ...source.api,
        getRegions: (params) => getRegions(source, params),
        getItems: (params) => getItems(source, params),
      }
    }

    /** 받아 둔 기준 데이터를 버린다 (다음 호출에서 다시 요청). 진행 중인 요청은 그대로 둔다. */
    function invalidate() {
      regions.value = {}
      items.value = {}
    }

    return { regions, items, getRegions, getItems, apiFor, invalidate }
  })
}

export const usePriceCatalogStore = definePriceCatalogStore('priceCatalog')
