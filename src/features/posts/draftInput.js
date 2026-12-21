import { buildPatchBody } from './postContract.js'

/**
 * 글쓰기·글 수정 화면에 버려지면 안 되는 입력이 남아 있는지 (SCRUM-90). 라우터 가드가 세션 종료 때 이동할지 정하는 데 쓴다.
 * - 저장이 끝난 뒤(saved)만 "입력 없음"이다. 저장 요청이 진행 중이어도(submitting) 입력은 아직 서버에 없으므로 지킨다:
 *   만료가 드러나는 가장 흔한 순간이 제출이라, 요청이 거절되기 전에 세션 종료가 먼저 알려져도 쓴 글이 사라지면 안 된다.
 * - 새 글: 제목·본문·카테고리·품목·첨부 중 하나라도 있음. 수정: 원문과 다르거나 사진을 올리는 중.
 * - presetItemId: 주소의 itemId로 미리 골라 둔 품목. 사용자가 고른 입력이 아니므로 그대로면 입력으로 세지 않는다 (SCRUM-166).
 * @param {{ saved: boolean, isEdit: boolean, original: object | null, form: object, attachments: { imageIds: Function, isBusy: Function, hasFailed: Function } | null, presetItemId?: number | null }} input
 */
export function hasUnsavedPostInput({ saved, isEdit, original, form, attachments, presetItemId = null }) {
  if (saved) return false
  if (isEdit) {
    if (!original) return false
    if (attachments?.isBusy?.()) return true // 올리는 중인 사진은 imageIds()에 아직 없다
    return Object.keys(buildPatchBody(original, form, attachments ? attachments.imageIds() : null)).length > 0
  }
  return Boolean(
    form.title.trim() ||
      form.content.trim() ||
      form.category ||
      (form.itemId && form.itemId !== presetItemId) ||
      (attachments && (attachments.imageIds().length > 0 || attachments.isBusy() || attachments.hasFailed())),
  )
}
