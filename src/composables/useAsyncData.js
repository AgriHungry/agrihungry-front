import { readonly, ref, shallowRef } from 'vue'

/**
 * 비동기 데이터 로딩 상태를 관리한다.
 * status: 'idle' | 'loading' | 'success' | 'empty' | 'error'
 *
 * @param {() => Promise<any>} fetcher 데이터를 가져오는 함수
 * @param {{ immediate?: boolean, isEmpty?: (data: any) => boolean }} [options]
 */
export function useAsyncData(fetcher, options = {}) {
  const { immediate = true, isEmpty = defaultIsEmpty } = options

  const status = ref('idle')
  const data = shallowRef(null)
  const error = shallowRef(null)
  let requestId = 0

  async function run() {
    const current = ++requestId
    status.value = 'loading'
    error.value = null
    try {
      const result = await fetcher()
      if (current !== requestId) return // 늦게 도착한 이전 요청 결과는 무시
      data.value = result
      status.value = isEmpty(result) ? 'empty' : 'success'
    } catch (err) {
      if (current !== requestId) return
      data.value = null
      error.value = err
      status.value = 'error'
    }
  }

  if (immediate) run()

  return {
    status: readonly(status),
    data: readonly(data),
    error: readonly(error),
    run,
    retry: run,
  }
}

function defaultIsEmpty(value) {
  if (value == null) return true
  if (Array.isArray(value)) return value.length === 0
  return false
}
