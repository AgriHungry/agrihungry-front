import { watch } from 'vue'

/**
 * 첫 로딩의 공통 재발급(A-5)이 끝날 때까지 기다린다. 새로고침 직후 상세를 비회원으로 먼저 받아
 * 본인 글의 수정·삭제 버튼이 빠지거나, 작성 화면이 잠깐 '로그인 필요'로 보이는 것을 막는다.
 * @param {import('vue').Ref<{ status: string }>} authState useAuthState() 결과
 */
export function waitForAuthSettled(authState) {
  if (authState.value.status !== 'initializing') return Promise.resolve()
  return new Promise((resolve) => {
    const stop = watch(
      () => authState.value.status,
      (status) => {
        if (status === 'initializing') return
        stop()
        resolve()
      },
    )
  })
}
