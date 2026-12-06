import { shallowRef } from 'vue'

/** 가드가 보호 주소 첫 진입에서 세션 복원을 기다리는 중인지 (SCRUM-90). App.vue가 '로그인 상태를 확인하는 중' 표시를 그린다. */
export const guardWaiting = shallowRef(false)
let waits = 0

/** installAuthGuard의 onWaitChange에 넣는다. 겹친 이동이 있어도 하나라도 기다리면 true. */
export function setGuardWaiting(waiting) {
  waits = Math.max(0, waits + (waiting ? 1 : -1))
  guardWaiting.value = waits > 0
}
