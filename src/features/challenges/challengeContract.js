/**
 * 챌린지 계약과 화면 규칙 (SCRUM-114 FE, BE SCRUM-112 / Notion 35 API 명세 6-2 CH-1~CH-11).
 * 화면과 Node 테스트가 함께 쓰므로 Vue·DOM·별칭(@/) 없이 순수 함수로 둔다.
 */
import { ApiError } from '../../api/ApiError.js'
import { describeApiError } from '../../api/errorPresentation.js'

export const LIMITS = Object.freeze({ title: 50, description: 1000, memo: 200, periodMaxDays: 366 })
export const IMAGE_MAX_BYTES = 20_000_000
/** 대표 이미지: JPEG·PNG·WebP. 인증 사진: JPEG·PNG (WebP는 서버가 INVALID_IMAGE로 거절한다). */
export const COVER_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp'])
export const CHECKIN_PHOTO_TYPES = Object.freeze(['image/jpeg', 'image/png'])
export const COVER_ACCEPT = COVER_TYPES.join(',')
export const CHECKIN_PHOTO_ACCEPT = CHECKIN_PHOTO_TYPES.join(',')

export const LIST_SIZE = 10
/** 홈 카드: 내 챌린지 첫 쪽에서 고른다. 진행 중인 것이 아주 많아도 이 안에서만 찾는다. */
export const HOME_FETCH_SIZE = 50
export const HOME_CARD_MAX = 2

export const STATUS_LABELS = Object.freeze({ UPCOMING: '예정', ONGOING: '진행 중', ENDED: '종료' })
export const MY_STATUS_LABELS = Object.freeze({ JOINED: '참여 중', COMPLETED: '달성', FAILED: '미달성', QUIT: '그만둠' })
export const STATUS_FILTERS = Object.freeze([
  { value: '', label: '전체' },
  { value: 'ONGOING', label: '진행 중' },
  { value: 'UPCOMING', label: '예정' },
  { value: 'ENDED', label: '종료' },
])
export const TABS = Object.freeze({ all: '전체 챌린지', mine: '내 챌린지' })

function invalid(message) {
  return new ApiError({ kind: 'parse', status: 200, cause: new TypeError(message) })
}
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isCount = (v) => Number.isSafeInteger(v) && v >= 0
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

// ---------------------------------------------------------------- 날짜 (KST, yyyy-MM-dd)

/** 실제 달력에 있는 yyyy-MM-dd인지 */
export function isValidDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
}
const dayNumber = (value) => {
  const [y, m, d] = value.split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000)
}
/** 두 날짜 사이의 날 수 (to - from) */
export const daysBetween = (from, to) => dayNumber(to) - dayNumber(from)
/** 양끝을 포함한 기간의 날 수 */
export const periodDays = (start, end) => daysBetween(start, end) + 1

/** 한국 표준시 기준 오늘 yyyy-MM-dd. now는 테스트용 주입. */
export function todayKst(now = new Date()) {
  const kst = new Date(now.getTime() + 9 * 3_600_000)
  return kst.toISOString().slice(0, 10)
}
export function addDays(date, days) {
  const t = new Date((dayNumber(date) + days) * 86_400_000)
  return t.toISOString().slice(0, 10)
}

/** 2026-12-01 -> 2026.12.01 */
export const formatDate = (date) => (isValidDate(date) ? date.replaceAll('-', '.') : '')
/** 기간 표기: 같은 해면 뒤쪽 연도를 줄인다. 2026.12.01 ~ 12.28 */
export function formatPeriod(start, end) {
  if (!isValidDate(start) || !isValidDate(end)) return ''
  const sameYear = start.slice(0, 4) === end.slice(0, 4)
  return `${formatDate(start)} ~ ${sameYear ? formatDate(end).slice(5) : formatDate(end)}`
}
/** 카드·상세의 좁은 칸에 쓰는 기간: 올해 안이면 연도를 뺀다(12.08 ~ 12.21). 해가 다르거나 올해가 아니면 formatPeriod 그대로다. */
export function formatPeriodShort(start, end, today = todayKst()) {
  if (!isValidDate(start) || !isValidDate(end)) return ''
  const year = today.slice(0, 4)
  if (start.slice(0, 4) !== year || end.slice(0, 4) !== year) return formatPeriod(start, end)
  return `${formatDate(start).slice(5)} ~ ${formatDate(end).slice(5)}`
}
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']
/** 인증 기록의 날짜: 12.13 (일). 올해가 아니면 연도를 붙인다. */
export function formatDayLabel(date, today = todayKst()) {
  if (!isValidDate(date)) return ''
  const [y, m, d] = date.split('-').map(Number)
  const text = date.slice(0, 4) === today.slice(0, 4) ? formatDate(date).slice(5) : formatDate(date)
  return `${text} (${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`
}
/** 12월 9일 */
export function formatMonthDay(date) {
  if (!isValidDate(date)) return ''
  const [, m, d] = date.split('-').map(Number)
  return `${m}월 ${d}일`
}

// ---------------------------------------------------------------- 응답 검사

const CHALLENGE_STATUSES = ['UPCOMING', 'ONGOING', 'ENDED']
const MY_STATUSES = ['JOINED', 'COMPLETED', 'FAILED', 'QUIT']

function assertMy(raw) {
  if (raw === null) return raw
  if (
    !isObject(raw) ||
    !MY_STATUSES.includes(raw.status) ||
    !isCount(raw.checkinCount) ||
    typeof raw.checkedInToday !== 'boolean'
  ) {
    throw invalid('내 참여(my) 형식이 올바르지 않습니다.')
  }
  return raw
}

/** CH-2·CH-7 항목. CH-1·CH-3·CH-5 상세는 assertChallengeDetail. */
export function assertChallenge(raw) {
  if (
    !isObject(raw) ||
    !Number.isSafeInteger(raw.challengeId) ||
    raw.challengeId < 1 ||
    typeof raw.title !== 'string' ||
    !(raw.imageUrl === null || typeof raw.imageUrl === 'string') ||
    !isValidDate(raw.startDate) ||
    !isValidDate(raw.endDate) ||
    !Number.isSafeInteger(raw.goalCount) ||
    raw.goalCount < 1 ||
    !CHALLENGE_STATUSES.includes(raw.status) ||
    !isCount(raw.participantCount) ||
    typeof raw.deleted !== 'boolean'
  ) {
    throw invalid('챌린지 형식이 올바르지 않습니다.')
  }
  assertMy(raw.my ?? null)
  return { ...raw, my: raw.my ?? null }
}

export function assertChallengeDetail(raw) {
  const base = assertChallenge(raw)
  if (typeof raw.description !== 'string' || typeof raw.canDelete !== 'boolean') {
    throw invalid('챌린지 상세 형식이 올바르지 않습니다.')
  }
  return base
}

export function assertCheckin(raw) {
  if (
    !isObject(raw) ||
    !Number.isSafeInteger(raw.checkinId) ||
    raw.checkinId < 1 ||
    !isValidDate(raw.date) ||
    !(raw.memo === null || typeof raw.memo === 'string') ||
    !(raw.imageUrl === null || typeof raw.imageUrl === 'string')
  ) {
    throw invalid('인증 기록 형식이 올바르지 않습니다.')
  }
  return raw
}

// ---------------------------------------------------------------- 달성도·상태

/**
 * 달성도 = min(인증 수, 목표) / 목표. 막대는 100%에서 멈추고, 숫자(count)는 목표를 넘어도 그대로 둔다.
 * shown은 큰 숫자에 쓰는 값("3 / 8회"): 목표를 넘으면 목표까지만 보인다.
 */
export function progressOf(goalCount, checkinCount) {
  const goal = Math.max(1, Number(goalCount) || 1)
  const count = Math.max(0, Number(checkinCount) || 0)
  const shown = Math.min(count, goal)
  const percent = Math.min(100, Math.floor((shown / goal) * 100))
  return { goal, count, shown, percent, remaining: Math.max(0, goal - count), reached: count >= goal }
}

/**
 * 상세 화면이 보여 줄 상태 하나. my가 서버 값이므로 화면은 이 판정을 따른다.
 * guest(비로그인, 종료 전) · closed(종료됐고 참여한 적 없음) · join(참여 전) ·
 * joined-open(참여 중, 오늘 인증 전) · joined-done(참여 중, 오늘 인증함) · upcoming(참여 중, 시작 전) ·
 * completed(달성) · failed(종료·미달성) · quit(그만둠)
 */
export function detailState(challenge, { authenticated }) {
  const { my, status } = challenge
  if (my === null) {
    if (status === 'ENDED') return 'closed'
    return authenticated ? 'join' : 'guest'
  }
  if (my.status === 'QUIT') return 'quit'
  if (my.status === 'FAILED') return 'failed'
  if (my.status === 'COMPLETED') return 'completed'
  if (status === 'UPCOMING') return 'upcoming'
  return my.checkedInToday ? 'joined-done' : 'joined-open'
}

/** 참여 중인 회원(그만두지 않음)이 오늘 인증을 남길 수 있는 때: 진행 중일 때만. */
export const canCheckIn = (challenge) =>
  challenge.my !== null && challenge.my.status !== 'QUIT' && challenge.status === 'ONGOING' && !challenge.deleted
/** 인증 기록 수정·삭제는 진행 중이고 참여 중일 때만 (CH-10·CH-11). */
export const canEditCheckins = canCheckIn
/** 인증 기록을 읽을 수 있는 때: 참여한 적 있음. 그만둔 회원도 읽는다(CH-8·사진은 참여한 적이 없을 때만 404). 수정·삭제·인증은 canCheckIn이 따로 막는다. */
export const canReadCheckins = (challenge) => challenge.my !== null
/** 참여하기·다시 참여하기는 종료 전까지 (CH-5). */
export const canJoin = (challenge) => challenge.status !== 'ENDED' && !challenge.deleted && (challenge.my === null || challenge.my.status === 'QUIT')
/** 그만두기는 참여 중이고 종료 전 (CH-6). */
export const canQuit = (challenge) => challenge.my !== null && challenge.my.status !== 'QUIT' && challenge.status !== 'ENDED' && !challenge.deleted

/** 목록 카드의 내 참여 표시. 색만이 아니라 글자를 함께 쓴다. */
export function myBadge(challenge) {
  if (challenge.deleted) return { key: 'deleted', label: '삭제된 챌린지' }
  if (!challenge.my) return null
  return { key: challenge.my.status.toLowerCase(), label: MY_STATUS_LABELS[challenge.my.status] }
}

/** 상태 배지: 예정은 시작일을 함께 적는다. */
export function statusBadge(challenge) {
  if (challenge.status === 'UPCOMING') return { key: 'upcoming', label: `예정 · ${formatMonthDay(challenge.startDate)} 시작` }
  return { key: challenge.status.toLowerCase(), label: STATUS_LABELS[challenge.status] }
}

// ---------------------------------------------------------------- 인증 기록 N회차

/**
 * 인증 기록에 "N회차"를 붙인다. 저장 값이 아니라 날짜 오름차순으로 세므로 중간 인증을 지우면 번호가 당겨진다.
 * 입력 순서와 무관하게 화면용 순서(날짜 내림차순)로 돌려준다.
 */
export function withRounds(checkins) {
  const ascending = [...checkins].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.checkinId - b.checkinId))
  return ascending.map((checkin, index) => ({ ...checkin, round: index + 1 })).reverse()
}

// ---------------------------------------------------------------- 탭·목록 주소

export function parseListQuery(query = {}) {
  const first = (v) => (Array.isArray(v) ? v[0] : v)
  const tab = first(query.tab) === 'mine' ? 'mine' : 'all'
  const rawStatus = String(first(query.status) ?? '')
  const status = tab === 'all' && CHALLENGE_STATUSES.includes(rawStatus) ? rawStatus : ''
  const rawPage = String(first(query.page) ?? '')
  const page = /^[1-9]\d{0,8}$/.test(rawPage) ? Number(rawPage) : 1
  return { tab, status, page }
}
export function toListQuery({ tab = 'all', status = '', page = 1 } = {}) {
  const query = {}
  if (tab === 'mine') query.tab = 'mine'
  if (tab === 'all' && status) query.status = status
  if (page > 1) query.page = String(page)
  return query
}

/** 탭 이름: "전체 (6)". 개수를 모르면 이름만. */
export const tabLabel = (tab, total) => (Number.isSafeInteger(total) && total >= 0 ? `${TABS[tab]} (${total})` : TABS[tab])

/** 내 챌린지 중 홈에 보일 것: 진행 중이고 참여 중이며 삭제되지 않은 것, 최대 2개. 오늘 인증 전인 것에 "인증하러 가기"가 붙는다. */
export function homeCards(items, max = HOME_CARD_MAX) {
  return items
    .filter((c) => c.status === 'ONGOING' && c.my?.status === 'JOINED' && !c.deleted)
    .slice(0, max)
    .map((c) => ({ challenge: c, progress: progressOf(c.goalCount, c.my.checkinCount), needsCheckin: !c.my.checkedInToday }))
}

// ---------------------------------------------------------------- 입력 검사

/** 계약의 글자 수는 코드 포인트 기준 (CR·CRLF는 LF 하나로 센다). */
export const textLength = (text) => [...String(text ?? '').replace(/\r\n?/g, '\n')].length

export const IMAGE_MESSAGES = Object.freeze({
  cover: 'JPEG, PNG, WebP 이미지만 올릴 수 있어요. 한 장은 20MB(20,000,000바이트) 이하로 올려 주세요.',
  photo: 'JPEG, PNG 사진만 올릴 수 있어요. 한 장은 20MB(20,000,000바이트) 이하로 올려 주세요.',
  empty: '빈 파일은 올릴 수 없어요. 다른 사진을 골라 주세요.',
  tooLarge: '사진이 너무 커요. 20MB(20,000,000바이트) 이하로 올려 주세요.',
  type: (kind) => (kind === 'cover' ? '이 형식은 올릴 수 없어요. JPEG, PNG, WebP 이미지를 골라 주세요.' : '이 형식은 올릴 수 없어요. JPEG, PNG 사진을 골라 주세요.'),
})

/**
 * 올리기 전 안내용 검사. kind: 'cover'(대표 이미지) | 'photo'(인증 사진). 통과하면 null, 아니면 안내 문구.
 * 최종 판단은 서버(파일 내용)가 한다: 선언 형식이 비어 있으면 서버에 맡기고, 비어 있지 않은데 허용 형식이 아니면 미리 막는다.
 */
export function checkImageFile(file, kind) {
  if (!file || typeof file.size !== 'number') return IMAGE_MESSAGES[kind]
  if (file.size === 0) return IMAGE_MESSAGES.empty
  if (file.size > IMAGE_MAX_BYTES) return IMAGE_MESSAGES.tooLarge
  const allowed = kind === 'cover' ? COVER_TYPES : CHECKIN_PHOTO_TYPES
  const type = typeof file.type === 'string' ? file.type.toLowerCase() : ''
  if (type && !allowed.includes(type)) return IMAGE_MESSAGES.type(kind)
  return null
}

/** 메모: 선택, 200자. 통과하면 null. */
export function checkMemo(memo) {
  return textLength(memo) > LIMITS.memo ? `메모는 ${LIMITS.memo}자까지 적을 수 있어요.` : null
}

/**
 * CH-1 입력 검사 (서버 규칙과 같다). 필드별 첫 오류만 돌려준다: { title, description, startDate, endDate, goalCount, image }
 * 날짜는 yyyy-MM-dd 문자열, goalCount는 입력 문자열. today는 yyyy-MM-dd(KST).
 */
export function validateChallengeForm(form, today) {
  const errors = {}
  const title = String(form.title ?? '')
  const description = String(form.description ?? '')
  if (!title.trim()) errors.title = '제목을 적어 주세요.'
  else if (textLength(title) > LIMITS.title) errors.title = `제목은 ${LIMITS.title}자까지 적을 수 있어요.`
  if (!description.trim()) errors.description = '설명을 적어 주세요.'
  else if (textLength(description) > LIMITS.description) errors.description = `설명은 ${LIMITS.description}자까지 적을 수 있어요.`

  const startOk = isValidDate(form.startDate)
  const endOk = isValidDate(form.endDate)
  if (!form.startDate) errors.startDate = '시작일을 골라 주세요.'
  else if (!startOk) errors.startDate = '시작일을 2026-12-20처럼 날짜로 적어 주세요.'
  else if (form.startDate < today) errors.startDate = `시작일은 오늘(${today}) 이후로 골라 주세요.`
  if (!form.endDate) errors.endDate = '종료일을 골라 주세요.'
  else if (!endOk) errors.endDate = '종료일을 2026-12-28처럼 날짜로 적어 주세요.'
  let days = null
  if (startOk && endOk) {
    if (form.endDate < form.startDate) {
      if (!errors.endDate) errors.endDate = `종료일이 시작일(${form.startDate})보다 빨라요. 시작일 이후 날짜로 골라 주세요.`
    } else {
      days = periodDays(form.startDate, form.endDate)
      if (days > LIMITS.periodMaxDays && !errors.endDate) errors.endDate = `기간은 최대 ${LIMITS.periodMaxDays}일까지예요. 종료일을 앞당겨 주세요.`
    }
  }
  const goalText = String(form.goalCount ?? '').trim()
  if (!goalText) errors.goalCount = '목표 인증 횟수를 적어 주세요.'
  else if (!/^\d{1,9}$/.test(goalText) || Number(goalText) < 1) errors.goalCount = '목표 횟수는 1 이상의 숫자로 적어 주세요.'
  else if (days !== null && days <= LIMITS.periodMaxDays && Number(goalText) > days) {
    errors.goalCount = `기간(${days}일)보다 목표 횟수가 많을 수 없어요. 횟수를 줄이거나 종료일을 늦춰 주세요.`
  }
  if (form.image) {
    const imageError = checkImageFile(form.image, 'cover')
    if (imageError) errors.image = imageError
  }
  return errors
}

/** 서버 fieldErrors(필드·메시지)를 화면 필드 이름에 맞춘다. 화면에 없는 필드는 form 하나로 모은다. */
const SERVER_FIELDS = ['title', 'description', 'startDate', 'endDate', 'goalCount', 'image']
export function mapServerFieldErrors(error) {
  const mapped = {}
  const other = []
  for (const item of describeApiError(error).fieldErrors) {
    const field = SERVER_FIELDS.includes(item.field) ? item.field : null
    // 서버 원문은 영어 계약 문구일 수 있으므로 필드별 한국어 안내를 쓴다.
    if (field) mapped[field] ??= SERVER_FIELD_MESSAGES[field]
    else other.push(item.field)
  }
  return { fields: mapped, other }
}
const SERVER_FIELD_MESSAGES = Object.freeze({
  title: `제목을 확인해 주세요. 1~${LIMITS.title}자로 적어 주세요.`,
  description: `설명을 확인해 주세요. 1~${LIMITS.description}자로 적어 주세요.`,
  startDate: '시작일을 확인해 주세요. 오늘 이후 날짜여야 해요.',
  endDate: `종료일을 확인해 주세요. 시작일 이후이고 기간은 ${LIMITS.periodMaxDays}일 이하여야 해요.`,
  goalCount: '목표 횟수를 확인해 주세요. 1 이상이고 기간의 날 수 이하여야 해요.',
  image: '대표 이미지를 확인해 주세요.',
})

// ---------------------------------------------------------------- 요청 본문 (multipart)

/** CH-1 multipart. type은 보내지 않는다(1단계는 CHECKIN뿐이고 서버 기본값). */
export function buildChallengeForm(form) {
  const body = new FormData()
  body.append('title', form.title)
  body.append('description', form.description)
  body.append('startDate', form.startDate)
  body.append('endDate', form.endDate)
  body.append('goalCount', String(form.goalCount).trim())
  if (form.image) body.append('image', form.image)
  return body
}

/** CH-9 multipart. 메모·사진 없이 보내면 본문이 비어 있다(한 번 눌러 바로 인증). */
export function buildCheckinForm({ memo = '', image = null } = {}) {
  const body = new FormData()
  if (memo.trim()) body.append('memo', memo)
  if (image) body.append('image', image)
  return body
}

/**
 * CH-10 multipart. 바뀐 것만 보낸다: 메모는 보내면 바꾸고(빈 값이면 지운다), 사진은 새 파일(image)이나 빼기(removeImage=true).
 * 바뀐 것이 없으면 null.
 */
export function buildCheckinPatch({ original, memo, image = null, removeImage = false }) {
  const body = new FormData()
  let changed = false
  if ((original.memo ?? '') !== memo) {
    body.append('memo', memo)
    changed = true
  }
  if (image) {
    body.append('image', image)
    changed = true
  } else if (removeImage && original.imageUrl) {
    body.append('removeImage', 'true')
    changed = true
  }
  return changed ? body : null
}

// ---------------------------------------------------------------- 오류 안내

/**
 * 계약의 오류 코드별 한국어(해요체) 안내. 서버의 detail·title 원문은 쓰지 않는다.
 * refresh: 화면 상태를 서버 값으로 다시 맞춘다. list: 목록으로 가는 안내를 붙인다. retry: 다시 시도할 수 있다.
 */
const CODE_MESSAGES = Object.freeze({
  ALREADY_CHECKED_IN: { title: '오늘은 이미 인증했어요', message: '하루에 한 번만 인증할 수 있어요. 내일 다시 눌러 주세요.', refresh: true },
  CHALLENGE_ENDED: { title: '이미 종료된 챌린지예요', message: '종료된 챌린지에는 참여하거나 그만둘 수 없어요. 남긴 인증 기록은 그대로 볼 수 있어요.', refresh: true },
  CHALLENGE_NOT_ONGOING: { title: '지금은 인증할 수 없어요', message: '인증은 챌린지가 진행 중일 때만 남기거나 고칠 수 있어요.', refresh: true },
  CHALLENGE_NOT_FOUND: { title: '삭제된 챌린지예요', message: '관리자가 삭제했거나 없는 챌린지예요. 참여한 챌린지는 내 챌린지 목록에 기록이 남아 있어요.', list: true },
  CHALLENGE_NOT_JOINED: { title: '참여 중인 챌린지가 아니에요', message: '참여한 뒤에 이용할 수 있어요. 화면을 새로 맞췄어요.', refresh: true },
  CHECKIN_NOT_FOUND: { title: '인증 기록을 찾을 수 없어요', message: '이미 지워진 기록이에요. 화면을 새로 맞췄어요.', refresh: true },
  INVALID_IMAGE: { title: '사진을 올릴 수 없어요', message: 'JPEG, PNG 사진만 올릴 수 있어요. 한 장은 20MB 이하여야 해요.' },
  IMAGE_TOO_LARGE: { title: '사진이 너무 커요', message: '20MB(20,000,000바이트) 이하로 올려 주세요.' },
  IMAGE_STORAGE_UNAVAILABLE: { title: '사진을 저장할 수 없어요', message: '사진 저장소를 잠시 쓸 수 없어요. 잠시 뒤 다시 시도해 주세요.', retry: true },
  AUTH_FORBIDDEN: { title: '권한이 없어요', message: '관리자만 할 수 있는 일이에요.' },
  INVALID_INPUT: { title: '입력을 확인해 주세요', message: '표시된 칸을 고쳐서 다시 눌러 주세요.' },
})
const STATUS_MESSAGES = Object.freeze({
  413: CODE_MESSAGES.IMAGE_TOO_LARGE,
  429: { title: '잠시 뒤 다시 시도해 주세요', message: '사진을 처리하는 요청이 몰려 있어요. 잠시 기다렸다가 다시 눌러 주세요.', retry: true },
  503: { title: '잠시 뒤 다시 시도해 주세요', message: '서버가 잠시 바빠요. 로그인 상태는 그대로예요. 조금 뒤에 다시 눌러 주세요.', retry: true },
})

/** @returns {{ title: string, message: string, code: string|null, status: number, refresh: boolean, list: boolean, retry: boolean, auth: boolean }} */
export function describeChallengeError(error) {
  const base = describeApiError(error)
  const known = (base.code && CODE_MESSAGES[base.code]) || (base.kind !== 'network' && STATUS_MESSAGES[base.status]) || null
  const chosen = known ?? { title: base.title, message: base.message, retry: base.retryable }
  return {
    title: chosen.title,
    message: chosen.message,
    code: base.code,
    status: base.status,
    refresh: chosen.refresh === true,
    list: chosen.list === true,
    retry: chosen.retry === true,
    // 401은 기존 세션 처리에 맡긴다(화면은 새 안내를 만들지 않는다).
    auth: base.status === 401,
  }
}
