import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { NavigationFailureType, isNavigationFailure, onBeforeRouteLeave, useRouter } from 'vue-router'

/**
 * 저장하지 않은 입력이 있는 라우트 화면을 떠날 때(링크·브라우저 뒤로 가기·router 이동) 확인을 받는다 (SCRUM-100).
 * 화면은 asking일 때 확인 창을 그리고 stay()·leave()로 답한다.
 * 탭 닫기·새로고침·주소창 이동(SCRUM-105)은 화면이 떠 있는 동안 beforeunload로 브라우저의 기본 확인을 띄운다(문구는 브라우저가 정한다).
 * 같은 hasUnsaved를 그때그때 보므로 입력이 없거나 저장·가입이 끝난 뒤에는 뜨지 않고, "나가기"를 고른 이동 중에도 뜨지 않는다.
 * 입력은 어디에도 저장하지 않는다.
 * - 한 번 "나가기"를 고르면 그 이동이 가드 redirect(로그인 화면 등)로 이어져도 다시 묻지 않는다.
 * - 묻는 중에 또 이동이 오면(뒤로 가기 연타) 같은 답을 함께 기다린다. 창은 하나다.
 *
 * @param {() => boolean} hasUnsaved 지금 버려지면 안 되는 입력이 있는지
 */
export function useLeaveConfirm(hasUnsaved) {
  const asking = ref(false)
  let answer = null // { promise, resolve }
  let approved = false
  let focusBefore = null

  function settle(leaving) {
    if (!answer) return false
    const { resolve } = answer
    answer = null
    asking.value = false
    resolve(leaving)
    return true
  }

  onBeforeRouteLeave(() => {
    if (approved) return true
    if (!hasUnsaved()) {
      settle(true) // 묻는 사이에 저장이 끝난 경우: 창을 닫는다(앞의 이동은 새 이동에 밀려 취소된다)
      return true
    }
    if (!answer) {
      focusBefore = document.activeElement
      let resolve
      const promise = new Promise((done) => (resolve = done))
      answer = { promise, resolve }
      asking.value = true
    }
    return answer.promise
  })

  const removeAfterEach = useRouter().afterEach((_to, _from, failure) => {
    // 이동이 끝났는데 화면이 남아 있으면(실패) 다음 이동은 다시 묻는다. 밀려난 이동의 알림은 무시한다.
    if (!isNavigationFailure(failure, NavigationFailureType.cancelled)) approved = false
  })
  onBeforeUnmount(removeAfterEach)

  function onBeforeUnload(event) {
    if (approved || !hasUnsaved()) return
    event.preventDefault()
    event.returnValue = true // preventDefault만으로 확인을 띄우지 않는 옛 브라우저(Chrome·Edge 119 미만)용
  }
  let unloadTarget = null
  onMounted(() => {
    unloadTarget = globalThis.window
    unloadTarget?.addEventListener?.('beforeunload', onBeforeUnload)
  })
  onBeforeUnmount(() => unloadTarget?.removeEventListener?.('beforeunload', onBeforeUnload))

  async function stay() {
    if (!settle(false)) return
    await nextTick()
    if (focusBefore?.isConnected) focusBefore.focus()
  }
  function leave() {
    approved = true
    settle(true)
  }

  return { asking, stay, leave }
}
