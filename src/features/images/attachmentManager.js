/**
 * 게시글 작성·수정 폼의 이미지 첨부 수명주기 (SCRUM-35, BE P-3·P-9·미리보기·P-4/P-5 imageIds).
 *
 * - 순서: 선택한 순서대로 자리를 먼저 만들고 업로드는 동시에 진행한다. 늦게 끝난 업로드도 자기 자리를 지킨다.
 *   imageIds()는 화면 순서 그대로이며 BE가 position 1~5로 저장한다.
 * - 최대 5장: 실패하지 않은 항목(기존 첨부 + 업로드 중 + 업로드 완료)만 센다. 넘는 파일은 올리지 않고 안내한다.
 * - 사전 검사(크기 20,000,000바이트·선언 형식)는 안내용이며 최종 판단은 서버 응답(400·413)이다.
 * - 미리보기: 업로드 완료 뒤 Bearer가 필요한 /preview를 공통 클라이언트로 받아 Blob → object URL로 보여 준다.
 *   항목 제거·폼 종료 때 URL.revokeObjectURL로 해제한다. 기존 첨부(P-2 images[].url)는 공개 주소라 그대로 쓴다.
 * - 취소(P-9): 업로드 완료된 임시 이미지를 빼면 화면에서 바로 지우고 서버에 취소를 보낸다. 실패해도 첨부에는 들어가지 않고
 *   서버가 24시간 뒤 만료 처리하므로 막지 않고 안내만 남긴다. 기존 첨부를 빼는 것은 저장(P-5 imageIds) 때 반영된다.
 * - 저장(P-4/P-5) 중에 폼이 닫히면 임시 업로드 취소를 저장 결과까지 미룬다. 먼저 취소하면 진행 중인 저장이
 *   IMAGE_NOT_FOUND로 롤백될 수 있다. 저장에 실패한 경우에만 취소한다.
 * - 업로드 중에 빼면 요청을 취소한다. 서버가 이미 저장했다면 응답을 받을 수 없어 24시간 뒤 만료에 맡긴다.
 *
 * state는 Vue reactive 객체 또는 일반 객체({ items: [], notice: null }). 항상 state를 통해 바꾸므로 반응성이 유지된다.
 * Node 테스트에서 직접 import 하므로 vue·별칭(@/) 없이 상대 경로만 쓴다.
 */
import { isAbortError } from '../../api/ApiError.js'
import { IMAGE_MESSAGES, POST_IMAGE_MAX, describeImageError, precheckImageFile } from './imageContract.js'

let seq = 0
const nextKey = () => `att-${(seq += 1)}`

/**
 * @param {{
 *   api: { upload: Function, cancel: Function, preview: Function },
 *   state?: { items: any[], notice: string | null },
 *   max?: number,
 *   createObjectURL?: (blob: Blob) => string,
 *   revokeObjectURL?: (url: string) => void,
 * }} options
 */
export function createAttachmentManager(options) {
  const {
    api,
    state = { items: [], notice: null },
    max = POST_IMAGE_MAX,
    createObjectURL = (blob) => URL.createObjectURL(blob),
    revokeObjectURL = (url) => URL.revokeObjectURL(url),
  } = options
  /** key → { upload?: AbortController, preview?: AbortController, objectUrl?: string } (화면에 노출하지 않는 자원) */
  const resources = new Map()
  let disposed = false
  let saving = false
  /** 저장 중에 폼이 닫혀 취소를 미룬 임시 imageId */
  let deferred = []

  const find = (key) => state.items.find((i) => i.key === key) ?? null
  const counted = () => state.items.filter((i) => i.status !== 'failed').length
  const resOf = (key) => {
    if (!resources.has(key)) resources.set(key, {})
    return resources.get(key)
  }

  function release(key) {
    const res = resources.get(key)
    if (!res) return
    res.upload?.abort()
    res.preview?.abort()
    if (res.objectUrl) revokeObjectURL(res.objectUrl)
    resources.delete(key)
  }

  /** P-2 images[] → 기존 첨부 (수정 화면) */
  function setExisting(images) {
    for (const item of state.items) release(item.key)
    state.items.splice(
      0,
      state.items.length,
      ...images.map((img) => ({
        key: nextKey(),
        status: 'attached',
        imageId: img.imageId,
        name: `첨부 이미지 ${img.imageId}`,
        previewUrl: img.url ?? null,
        previewState: img.url ? 'ready' : 'unavailable',
        previewError: null,
        error: null,
        expiresAt: null,
      })),
    )
  }

  async function loadPreview(key, imageId) {
    const res = resOf(key)
    const controller = new AbortController()
    res.preview = controller
    const item = find(key)
    if (item) item.previewState = 'loading'
    try {
      const blob = await api.preview(imageId, { signal: controller.signal })
      if (controller.signal.aborted || disposed || !find(key)) return
      const url = createObjectURL(blob)
      res.objectUrl = url
      const current = find(key)
      current.previewUrl = url
      current.previewState = 'ready'
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return
      const current = find(key)
      if (current) {
        current.previewState = 'error'
        current.previewError = describeImageError(error)
      }
    } finally {
      if (res.preview === controller) res.preview = undefined
    }
  }

  async function upload(key, file) {
    const res = resOf(key)
    const controller = new AbortController()
    res.upload = controller
    try {
      const uploaded = await api.upload(file, { signal: controller.signal })
      if (disposed || controller.signal.aborted || !find(key)) {
        // 응답 도착 전에 빠졌거나 폼이 닫혔다: 남은 임시 업로드를 취소한다(실패해도 24시간 뒤 만료).
        api.cancel(uploaded.imageId).catch(() => {})
        return
      }
      const item = find(key)
      Object.assign(item, { status: 'uploaded', imageId: uploaded.imageId, expiresAt: uploaded.expiresAt, error: null })
      res.upload = undefined
      await loadPreview(key, uploaded.imageId)
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return
      const item = find(key)
      if (item) Object.assign(item, { status: 'failed', error: describeImageError(error) })
      res.upload = undefined
    }
  }

  /**
   * 파일을 선택 순서대로 추가하고 업로드를 시작한다.
   * @param {Iterable<File>} files
   * @returns {Promise<void>} 이번에 시작한 업로드(미리보기 포함)가 모두 끝나면 이행
   */
  function add(files) {
    if (disposed) return Promise.resolve()
    state.notice = null
    const started = []
    let skipped = 0
    for (const file of files) {
      if (counted() >= max) {
        skipped += 1
        continue
      }
      const key = nextKey()
      const problem = precheckImageFile(file)
      state.items.push({
        key,
        status: problem ? 'failed' : 'uploading',
        imageId: null,
        name: typeof file?.name === 'string' && file.name ? file.name : '이미지',
        previewUrl: null,
        previewState: 'none',
        previewError: null,
        error: problem,
        expiresAt: null,
      })
      if (!problem) started.push(upload(key, file))
    }
    if (skipped) state.notice = `${IMAGE_MESSAGES.limit} ${skipped}개 파일은 추가하지 않았습니다.`
    return Promise.all(started).then(() => {})
  }

  /**
   * 항목을 뺀다. 업로드 중이면 요청 취소, 업로드 완료(임시)면 P-9, 기존 첨부는 저장 때 반영.
   * @returns {Promise<void>}
   */
  async function remove(key) {
    const item = find(key)
    if (!item) return
    state.items.splice(state.items.indexOf(item), 1)
    release(key)
    state.notice = null
    if (item.status !== 'uploaded') return
    try {
      await api.cancel(item.imageId)
    } catch (error) {
      if (error?.status === 404) return // 이미 만료·취소됨: 결과는 같다
      if (!disposed) {
        state.notice = '서버의 임시 이미지를 바로 지우지 못했습니다. 이 글에는 첨부되지 않으며 24시간 뒤 자동으로 삭제됩니다.'
      }
    }
  }

  /** 순서 바꾸기: delta -1 = 앞으로, +1 = 뒤로 */
  function move(key, delta) {
    const from = state.items.findIndex((i) => i.key === key)
    const to = from + delta
    if (from === -1 || to < 0 || to >= state.items.length) return false
    const [item] = state.items.splice(from, 1)
    state.items.splice(to, 0, item)
    return true
  }

  /** 실패 항목 지우기 (서버 자원 없음) */
  function dismissFailed(key) {
    const item = find(key)
    if (item?.status === 'failed') {
      state.items.splice(state.items.indexOf(item), 1)
      release(key)
    }
  }

  /** P-4/P-5 imageIds (화면 순서) */
  function imageIds() {
    return state.items.filter((i) => i.status === 'attached' || i.status === 'uploaded').map((i) => i.imageId)
  }

  const isBusy = () => state.items.some((i) => i.status === 'uploading')
  const hasFailed = () => state.items.some((i) => i.status === 'failed')
  const remaining = () => Math.max(0, max - counted())

  /** 저장 성공 뒤: 업로드한 임시 이미지는 이제 첨부됐다(취소 대상 아님). */
  function markSaved() {
    for (const item of state.items) if (item.status === 'uploaded') item.status = 'attached'
  }

  const cancelQuietly = (ids) => {
    for (const id of ids) api.cancel(id).catch(() => {})
  }

  /**
   * 저장 요청 시작. 돌려준 함수를 결과가 나오면 한 번 부른다(true = 저장 성공).
   * @returns {(saved: boolean) => void}
   */
  function beginSave() {
    saving = true
    return (saved) => {
      saving = false
      if (saved) markSaved()
      else cancelQuietly(deferred)
      deferred = []
    }
  }

  /**
   * 폼 종료: 진행 중 요청 취소, object URL 해제. cancelTemporaries면 저장하지 않은 임시 업로드를 P-9로 취소(최선 노력).
   * 저장 중이면 취소는 beginSave()의 결과 처리로 미룬다.
   */
  function dispose({ cancelTemporaries = true } = {}) {
    if (disposed) return
    disposed = true
    const temporaries = state.items.filter((i) => i.status === 'uploaded').map((i) => i.imageId)
    for (const key of [...resources.keys()]) release(key)
    if (!cancelTemporaries) return
    if (saving) deferred = temporaries
    else cancelQuietly(temporaries)
  }

  return { state, add, remove, move, dismissFailed, setExisting, imageIds, isBusy, hasFailed, remaining, markSaved, beginSave, dispose }
}

/** 두 imageIds 배열이 같은 순서·같은 값인지 */
export function sameImageIds(a, b) {
  return a.length === b.length && a.every((id, i) => id === b[i])
}
