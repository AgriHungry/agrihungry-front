import { watch } from 'vue'

/**
 * 헤더 프로필 이미지를 위한 M-1 읽기(SCRUM-113). 사용자 저장소(src/stores/user.js)를 그대로 쓴다:
 * - 계정 데이터를 보여 줄 수 있는 세션이 되면 ensureLoaded()를 한 번 부른다. 이미 받았거나 받는 중이면 요청을 새로 만들지 않는다(프로필 화면과 같은 요청을 공유).
 * - 프로필 화면의 이미지 변경·삭제는 같은 저장소의 patch로 반영되므로 헤더가 따라 바뀐다.
 * - 로그아웃·세션 종료·계정 교체는 connectStores가 저장소를 비운다(헤더 값도 함께 비워진다).
 * - 읽기 실패는 저장소의 error에만 남고 여기서는 아무것도 띄우지 않는다(기본 아이콘으로 둔다).
 * @returns {() => void} 해제
 */
export function watchHeaderProfile(auth, user) {
  return watch(
    () => auth.hasAccountSession,
    (ok) => {
      if (ok) void user.ensureLoaded()
    },
    { immediate: true },
  )
}
