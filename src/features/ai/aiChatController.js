/**
 * AI 농사 도우미의 대화 상태. 메모리에만 둔다(브라우저 저장소를 쓰지 않으며 새로고침하면 사라진다).
 * 화면(전체 화면·PC 패널)이 같은 인스턴스를 비춘다. 요청은 한 번에 하나만 보낸다.
 *
 * entries
 * - chat : { id, type: 'chat', question, status: 'loading'|'done'|'error'|'cancelled', result, failure }
 * - photo: { id, type: 'photo', previewUrl, status: 'loading'|'candidates'|'coached'|'not-crop'|'error'|'cancelled',
 *            stage: 'photo'|'confirm', result, candidates, confirmToken, notice, regionCode, crop, failure }
 * - file : { id, type: 'file' } 보내기 전에 거른 사진
 * failure는 AI_STATES의 키다.
 */
import { reactive } from 'vue'
import { isAbortError } from '../../api/ApiError.js'
import { AI_STATES, aiErrorState, asRegionCode, buildChatMessages, checkCropName, checkPhotoFile, clipText, CHAT_LIMITS, usageBlock } from './aiContract.js'

export function createAiChatController({ api, createObjectURL, revokeObjectURL }) {
  const state = reactive({
    entries: [],
    busy: false,
    usage: { status: 'idle', data: null }, // idle | loading | ready | error
    announcement: '',
  })
  let nextId = 1
  let generation = 0 // reset 이후에 도착한 응답은 버린다
  let controller = null
  let usageRequest = 0
  let lastPhoto = null // { entryId, file } 사진 단계 다시 보내기용. 응답을 받으면 버린다.

  const find = (id) => state.entries.find((e) => e.id === id) ?? null
  const add = (entry) => {
    state.entries.push({ id: nextId++, failure: null, result: null, ...entry })
    return state.entries[state.entries.length - 1]
  }
  const remove = (id) => {
    const index = state.entries.findIndex((e) => e.id === id)
    if (index !== -1) state.entries.splice(index, 1)
  }
  const announce = (text) => {
    state.announcement = text
  }
  const announceFailure = (key) => announce(`${AI_STATES[key].title}. ${AI_STATES[key].message}`)

  async function refreshUsage() {
    const mine = ++usageRequest
    const gen = generation
    if (!state.usage.data) state.usage.status = 'loading'
    try {
      const data = await api.usage()
      if (mine !== usageRequest || gen !== generation) return
      state.usage.data = data
      state.usage.status = 'ready'
    } catch {
      if (mine !== usageRequest || gen !== generation) return
      state.usage.data = null
      state.usage.status = 'error'
    }
  }

  /** 요청 하나를 보낸다. 결과는 reset 전의 것만 반영한다. */
  async function run(send, { onSuccess, onFailure, onCancel }) {
    const gen = generation
    state.busy = true
    controller = new AbortController()
    const { signal } = controller
    try {
      const result = await send(signal)
      if (gen !== generation) return
      if (signal.aborted) onCancel()
      else onSuccess(result)
    } catch (error) {
      if (gen !== generation) return
      if (signal.aborted || isAbortError(error)) onCancel()
      else onFailure(aiErrorState(error))
    } finally {
      if (gen === generation) {
        state.busy = false
        controller = null
        refreshUsage()
      }
    }
  }

  function ask(text) {
    const question = clipText(String(text ?? '').trim(), CHAT_LIMITS.user)
    if (!question || state.busy || usageBlock(state.usage.data?.chat)) return false
    const history = state.entries.filter((e) => e.type === 'chat' && e.status === 'done').map((e) => ({ question: e.question, answer: e.result.answer }))
    const entry = add({ type: 'chat', question, status: 'loading' })
    const { id } = entry
    announce('답을 만들고 있어요.')
    run((signal) => api.chat(buildChatMessages(history, question), { signal }), {
      onSuccess(result) {
        Object.assign(find(id), { status: 'done', result })
        announce(`답변이 도착했어요. ${result.answer}`)
      },
      onFailure(failure) {
        Object.assign(find(id), { status: 'error', failure })
        announceFailure(failure)
      },
      onCancel() {
        find(id).status = 'cancelled'
        announce('질문을 취소했어요.')
      },
    })
    return true
  }

  function retryQuestion(id) {
    const entry = find(id)
    if (!entry || state.busy || usageBlock(state.usage.data?.chat)) return false
    remove(id)
    return ask(entry.question)
  }

  /** 새 사진을 올리면 미리보기는 하나만 남기고, 끝나지 않은 이전 사진 카드는 치운다. */
  function releasePhotos() {
    for (const entry of [...state.entries]) {
      if (entry.type === 'file') remove(entry.id)
      if (entry.type !== 'photo') continue
      if (entry.previewUrl) revokeObjectURL(entry.previewUrl)
      entry.previewUrl = null
      if (entry.status !== 'coached') remove(entry.id)
    }
    lastPhoto = null
  }

  function applyCoaching(id, result) {
    const entry = find(id)
    entry.failure = null
    entry.notice = result.notice
    if (result.status === 'NEEDS_CONFIRMATION') {
      Object.assign(entry, { status: 'candidates', candidates: result.candidates, confirmToken: result.confirmToken })
      announce(`작물 확인이 필요해요. ${result.notice}`)
      return
    }
    Object.assign(entry, { status: result.status === 'COACHED' ? 'coached' : 'not-crop', result, confirmToken: null })
    announce(result.status === 'COACHED' ? `${result.crop} 출하 준비 안내가 도착했어요. ${result.notice}` : result.notice)
  }

  function sendPhoto(file, regionCode) {
    const { id } = add({
      type: 'photo',
      previewUrl: createObjectURL(file),
      status: 'loading',
      stage: 'photo',
      candidates: [],
      confirmToken: null,
      notice: '',
      regionCode,
      crop: null,
    })
    lastPhoto = { entryId: id, file }
    announce('사진을 확인하고 있어요.')
    run((signal) => api.coachPhoto(file, { regionCode, signal }), {
      onSuccess(result) {
        lastPhoto = null
        applyCoaching(id, result)
      },
      onFailure(failure) {
        Object.assign(find(id), { status: 'error', failure })
        announceFailure(failure)
      },
      onCancel() {
        find(id).status = 'cancelled'
        announce('사진 확인을 취소했어요.')
      },
    })
  }

  function uploadPhoto(file, { regionCode = null } = {}) {
    if (!file || state.busy || usageBlock(state.usage.data?.photo)) return false
    releasePhotos()
    if (checkPhotoFile(file)) {
      add({ type: 'file' })
      announceFailure('photo-file')
      return false
    }
    sendPhoto(file, asRegionCode(regionCode))
    return true
  }

  function retryPhoto(id) {
    if (state.busy || lastPhoto?.entryId !== id || usageBlock(state.usage.data?.photo)) return false
    const { file } = lastPhoto
    const { regionCode } = find(id)
    releasePhotos()
    sendPhoto(file, regionCode)
    return true
  }

  /** AI-2 확인 단계. 횟수를 쓰지 않으므로 남은 사진이 0이어도 보낼 수 있다. 일시 장애면 후보를 남겨 다시 누를 수 있게 한다. */
  function confirmCrop(id, name) {
    const entry = find(id)
    const crop = String(name ?? '').trim()
    if (!entry?.confirmToken || state.busy || checkCropName(crop)) return false
    Object.assign(entry, { status: 'loading', stage: 'confirm', crop, failure: null })
    announce(`${crop} 출하 준비 안내를 만들고 있어요.`)
    const { confirmToken, regionCode } = entry
    run((signal) => api.confirmCrop({ confirmToken, crop, regionCode }, { signal }), {
      onSuccess: (result) => applyCoaching(id, result),
      onFailure(failure) {
        const again = ['timeout', 'unavailable', 'input'].includes(failure)
        Object.assign(find(id), { status: again ? 'candidates' : 'error', failure, ...(again ? {} : { confirmToken: null }) })
        announceFailure(failure)
      },
      onCancel() {
        find(id).status = 'candidates'
        announce('요청을 취소했어요.')
      },
    })
    return true
  }

  function cancel() {
    controller?.abort()
  }

  /** 로그인이 끝나거나 계정이 바뀌면 대화·사진을 모두 버린다. */
  function reset() {
    generation += 1
    controller?.abort()
    controller = null
    releasePhotos()
    state.entries.splice(0)
    state.busy = false
    state.usage = { status: 'idle', data: null }
    state.announcement = ''
  }

  return { state, refreshUsage, ask, retryQuestion, uploadPhoto, retryPhoto, confirmCrop, cancel, reset }
}
