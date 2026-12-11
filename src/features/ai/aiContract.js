/**
 * AI 농사 도우미 계약 (SCRUM-109 FE, BE origin/dev docs/ai/chat-api.md·crop-coaching-api.md).
 * AI-1 POST /ai/chat, AI-2 POST /ai/crop-coaching(multipart, 사진 단계·확인 단계), AI-3 GET /ai/usage.
 * 화면과 Node 테스트가 함께 쓰므로 Vue·DOM·별칭(@/) 없이 순수 함수로 둔다.
 */
import { ApiError, isApiError } from '../../api/ApiError.js'

export const CHAT_LIMITS = Object.freeze({ messages: 20, user: 500, assistant: 2000, total: 8000 })
export const PHOTO_MAX_BYTES = 10_000_000
export const PHOTO_ACCEPT = 'image/jpeg,image/png'
/** BE가 정한 안내 문구 (crop-coaching-api.md §5). 사전 검사와 INVALID_IMAGE·IMAGE_TOO_LARGE에 같이 쓴다. */
export const PHOTO_MESSAGE = 'JPEG, PNG 사진만 올릴 수 있어요. 10MB 이하로 올려 주세요.'
export const CROP_MAX = 30
export const DAILY_LIMITS = Object.freeze({ chat: 30, photo: 10 })

/** 계약의 글자 수는 코드 포인트 기준이다. */
export const textLength = (text) => [...String(text ?? '')].length
export const clipText = (text, max) => [...String(text ?? '')].slice(0, max).join('')

/**
 * AI-1 messages. history는 답을 받은 지난 대화({ question, answer })만 담는다(실패·취소한 질문과 사진 코칭은 넣지 않는다).
 * 개수·길이 규칙을 넘으면 오래된 것부터 빼고, 맨 앞에 짝 잃은 assistant가 남으면 함께 뺀다. 마지막은 항상 이번 질문이다.
 */
export function buildChatMessages(history, question) {
  const all = []
  for (const turn of history) {
    if (!turn?.question?.trim() || !turn?.answer?.trim()) continue
    all.push({ role: 'user', content: clipText(turn.question, CHAT_LIMITS.user) })
    all.push({ role: 'assistant', content: clipText(turn.answer, CHAT_LIMITS.assistant) })
  }
  all.push({ role: 'user', content: clipText(question, CHAT_LIMITS.user) })
  let start = 0
  let total = all.reduce((sum, m) => sum + textLength(m.content), 0)
  while (start < all.length - 1 && (all.length - start > CHAT_LIMITS.messages || total > CHAT_LIMITS.total)) {
    total -= textLength(all[start].content)
    start += 1
  }
  while (start < all.length - 1 && all[start].role === 'assistant') start += 1
  return all.slice(start)
}

/** 사진 사전 검사. 통과하면 null, 아니면 안내 문구. 최종 판단은 서버(파일 내용)가 한다. */
export function checkPhotoFile(file) {
  if (!file || typeof file.size !== 'number' || file.size === 0 || file.size > PHOTO_MAX_BYTES) return PHOTO_MESSAGE
  const type = String(file.type ?? '').toLowerCase()
  if (type) return PHOTO_ACCEPT.split(',').includes(type) ? null : PHOTO_MESSAGE
  return /\.(jpe?g|png)$/i.test(String(file.name ?? '')) ? null : PHOTO_MESSAGE
}

/** 직접 입력한 작물 이름: 앞뒤 공백 제거 뒤 1~30자, 글자·숫자·공백·( ) · - 만, 글자 하나 이상. */
export function checkCropName(value) {
  const name = String(value ?? '').trim()
  if (!name) return '작물 이름을 적어 주세요.'
  if (textLength(name) > CROP_MAX) return `작물 이름은 ${CROP_MAX}자까지 적을 수 있어요.`
  if (!/^[\p{L}\p{M}\p{N} ()·-]+$/u.test(name) || !/\p{L}/u.test(name)) return '글자와 숫자, ( ) · - 만 쓸 수 있어요.'
  return null
}

/** AI-2 regionCode: 숫자 1~10자리만 보낸다. */
export const asRegionCode = (value) => (typeof value === 'string' && /^\d{1,10}$/.test(value) ? value : null)

/**
 * 시험용 자료 판단. 계약의 source는 KAMIS 또는 SYNTHETIC이며, KAMIS라고 확인되지 않으면 모두 시험용으로 표시한다
 * (실제 가격처럼 보이는 쪽으로 틀리지 않게).
 */
export const isTestData = (evidence) => evidence?.source !== 'KAMIS'
export const TEST_DATA_LABEL = '시험용 자료 · 실제 가격 아님'

/** links[].route는 FE 가격 화면만 받는다(그 밖의 주소는 링크로 만들지 않는다). */
export const isPriceRoute = (route) => typeof route === 'string' && /^\/prices(\?[A-Za-z0-9_=&%-]*)?$/.test(route)

export const CHECKLIST_CATEGORIES = Object.freeze([
  { id: 'STORAGE', label: '보관' },
  { id: 'SORTING', label: '선별' },
  { id: 'PACKING', label: '포장' },
])
export function groupChecklist(checklist) {
  return CHECKLIST_CATEGORIES.map((c) => ({ ...c, items: checklist.filter((x) => x.category === c.id).map((x) => x.text) })).filter(
    (c) => c.items.length,
  )
}

/**
 * 가격 화면에서 왔으면 보고 있던 지역·품목의 질문.
 * 아니면 예시 하나(춘천 양파)와, 특정 품목만 된다고 읽히지 않게 제공 품목을 묻는 질문 (품목 목록은 API가 정한다, SCRUM-123).
 */
export function exampleQuestions(context) {
  if (!context?.regionName || !context?.itemName) return ['춘천 양파 소매가 알려줘', '어떤 품목의 소매가를 알려 줄 수 있어?']
  const target = `${context.regionName} ${context.itemName}`
  return [`${target} 소매가 알려줘`, `${target}값 지난주보다 올랐어?`, `${target}값 다른 지역보다 비싸?`]
}

/* ---------- 응답 검사 ---------- */

function invalid(message) {
  return new ApiError({ kind: 'parse', status: 200, cause: new TypeError(message) })
}
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isText = (v) => typeof v === 'string'
const isCount = (v) => Number.isInteger(v) && v >= 0
const isEvidence = (e) => isObject(e) && isText(e.regionName) && isText(e.itemName) && (e.price === null || Number.isFinite(e.price))
const isLink = (l) => isObject(l) && isText(l.label) && isText(l.route)

function assertBasis(raw) {
  if (!Array.isArray(raw.evidence) || !raw.evidence.every(isEvidence) || !Array.isArray(raw.links) || !raw.links.every(isLink)) {
    throw invalid('evidence·links 형식이 올바르지 않습니다.')
  }
}

export function assertChatResponse(raw) {
  if (!isObject(raw) || !isText(raw.answer)) throw invalid('AI-1 응답 형식이 올바르지 않습니다.')
  assertBasis(raw)
  return raw
}

export function assertCoachingResponse(raw) {
  const ok =
    isObject(raw) &&
    ['COACHED', 'NEEDS_CONFIRMATION', 'NOT_A_CROP'].includes(raw.status) &&
    isText(raw.notice) &&
    Array.isArray(raw.candidates) &&
    raw.candidates.every((c) => isObject(c) && isText(c.name)) &&
    Array.isArray(raw.checklist) &&
    raw.checklist.every((c) => isObject(c) && isText(c.category) && isText(c.text))
  if (!ok) throw invalid('AI-2 응답 형식이 올바르지 않습니다.')
  if (raw.status === 'NEEDS_CONFIRMATION' && !(isText(raw.confirmToken) && raw.confirmToken)) throw invalid('confirmToken이 없습니다.')
  if (raw.status === 'COACHED' && !isText(raw.crop)) throw invalid('crop이 없습니다.')
  if (raw.marketNote !== null && raw.marketNote !== undefined) {
    if (!isObject(raw.marketNote) || !isText(raw.marketNote.text)) throw invalid('marketNote 형식이 올바르지 않습니다.')
    assertBasis(raw.marketNote)
  }
  return raw
}

/** AI-3 → { chat, photo } (설정에 없는 용도는 null) */
export function assertUsage(raw) {
  if (!isObject(raw) || !isObject(raw.profiles)) throw invalid('AI-3 응답 형식이 올바르지 않습니다.')
  const pick = (name) => {
    const p = raw.profiles[name]
    if (p === undefined) return null
    if (!isObject(p) || typeof p.available !== 'boolean' || !isCount(p.dailyLimit) || !isCount(p.remaining)) {
      throw invalid(`AI-3 ${name} 형식이 올바르지 않습니다.`)
    }
    return { available: p.available, dailyLimit: p.dailyLimit, remaining: p.remaining }
  }
  return { chat: pick('price-chat'), photo: pick('crop-coaching') }
}

/** 용도별 입력을 막아야 하는 이유: null(막지 않음) | 'unavailable' | 'quota'. 값을 모르면 막지 않고 서버가 판단한다. */
export function usageBlock(profile) {
  if (!profile) return null
  if (!profile.available) return 'unavailable'
  return profile.remaining <= 0 ? 'quota' : null
}

/* ---------- 오류 → 화면 상태 (시안 AI-M8) ---------- */

/** 서버의 detail 원문은 쓰지 않는다. 횟수 반환 여부는 오류 코드만으로 알 수 없어(README §6) 단정하지 않는다. */
export const AI_STATES = Object.freeze({
  login: {
    badge: '비회원 접근',
    icon: 'lock',
    tone: 'primary',
    title: '로그인이 필요해요',
    message: `AI 농사 도우미는 회원만 쓸 수 있어요. 로그인하면 하루 질문 ${DAILY_LIMITS.chat}회, 사진 ${DAILY_LIMITS.photo}회까지 이용할 수 있어요.`,
  },
  quota: {
    badge: '오늘 한도',
    icon: 'clock',
    tone: 'accent',
    title: '오늘 사용 횟수를 다 썼어요',
    message: '밤 12시(자정)가 지나면 다시 쓸 수 있어요.',
  },
  unavailable: {
    badge: '일시 장애',
    icon: 'warning',
    tone: 'error',
    title: '지금은 잠시 쓸 수 없어요',
    message: '점검 중이거나 일시 장애예요. 잠시 뒤에 다시 시도해 주세요.',
  },
  timeout: {
    badge: '시간 초과',
    icon: 'clock',
    tone: 'accent',
    title: '답이 늦어져 멈췄어요',
    message: '연결이 늦거나 끊겨 답을 끝내지 못했어요. 남은 횟수를 확인한 뒤 다시 보내 주세요.',
  },
  'photo-file': {
    badge: '사진 형식·크기',
    icon: 'camera',
    tone: 'error',
    title: '사진 형식이나 크기를 확인해 주세요',
    message: PHOTO_MESSAGE,
  },
  'photo-retake': {
    badge: '사진 확인 만료',
    icon: 'camera',
    tone: 'accent',
    title: '사진을 다시 올려 주세요',
    message: '작물을 확인할 수 있는 시간이 지났거나 이미 사용했어요.',
  },
  input: {
    badge: '입력 확인',
    icon: 'info',
    tone: 'accent',
    title: '입력한 내용을 확인해 주세요',
    message: '보낸 내용을 처리하지 못했어요. 짧게 다시 적어 주세요.',
  },
})

/** 오류 → AI_STATES의 키 */
export function aiErrorState(error) {
  if (!isApiError(error)) return 'unavailable'
  if (error.kind === 'network') return 'timeout' // 연결 끊김과 FE 시간 초과
  if (error.kind === 'parse') return 'unavailable'
  switch (error.code) {
    case 'AI_QUOTA_EXCEEDED':
      return 'quota'
    case 'AI_TIMEOUT':
      return 'timeout'
    case 'AI_UNAVAILABLE':
      return 'unavailable'
    case 'AI_CONFIRM_TOKEN_INVALID':
      return 'photo-retake'
    case 'INVALID_IMAGE':
    case 'IMAGE_TOO_LARGE':
      return 'photo-file'
    case 'INVALID_INPUT':
      return 'input'
    default:
  }
  if (error.status === 401) return 'login'
  if (error.status === 413) return 'photo-file' // problem 없는 413(앞단)
  if (error.status === 504) return 'timeout'
  return 'unavailable'
}
