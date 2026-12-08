import { isApiError } from '../../api/ApiError.js'

/**
 * D6 회원 탈퇴 (M-6)의 화면 규칙: 안내 문구, 입력 검사, 결과별 안내, 확인 단계를 포함한 흐름.
 * 화면(WithdrawalPanel.vue)은 이 모듈의 상태를 그리기만 한다. 요청과 세션 정리는 session.js의 withdraw가 맡는다.
 *
 * - 비밀번호는 다듬지 않고 그대로 보낸다(공백도 비밀번호의 일부). 입력 여부와 길이(1~1000자)만 본다.
 * - 비밀번호는 이 상태 객체에만 두고, 결과가 정해지거나(성공·틀림) 알 수 없으면 지운다. 로그·저장소·URL·안내 문구에 넣지 않는다.
 * - 서버 detail·title·message 원문은 표시하지 않는다.
 * - 소셜 전용 계정(hasPassword:false)에는 비밀번호 폼을 보이지 않는다. 재인증 탈퇴(M-15~M-18, reauthToken)는 socialWithdrawal.js가 맡고
 *   VITE_SOCIAL_WITHDRAWAL=true일 때만 켜진다(기본 꺼짐: BE는 local·test 프로필에서만 이 기능을 켤 수 있다).
 */

export const PASSWORD_MAX_LENGTH = 1000

/** 탈퇴 전 안내: 서버가 실제로 하는 일(Notion 35 API 명세 "탈퇴 처리", BE MemberWithdrawalService)만 쉬운 말로 적는다. */
export const WITHDRAWAL_NOTES = Object.freeze([
  '탈퇴하면 계정이 사용 중지되고, 내 프로필은 다른 사람이 볼 수 없습니다.',
  '내가 쓴 글과 댓글은 지워지지 않고 남으며, 글쓴이는 ‘탈퇴한 회원’으로 보입니다.',
  '내가 누른 좋아요와 팔로우 관계는 지워집니다.',
  '모든 기기에서 로그아웃되고, 탈퇴한 뒤에는 되돌릴 수 없습니다.',
  '같은 이메일로 바로 다시 가입할 수 있지만, 이전에 쓴 글과 댓글은 새 계정과 이어지지 않습니다.',
])

export const WITHDRAWAL_TEXT = Object.freeze({
  notesTitle: '탈퇴하기 전에 꼭 읽어 주세요',
  agreeLabel: '위 내용을 확인했고 탈퇴에 동의합니다',
  passwordLabel: '현재 비밀번호',
  passwordHint: '본인 확인을 위해 지금 사용하는 비밀번호를 입력해 주세요.',
  submit: '탈퇴하기',
  submitting: '탈퇴 처리 중…',
  cancel: '취소',
  confirmTitle: '정말 탈퇴하시겠습니까?',
  confirmDescription: '탈퇴하면 되돌릴 수 없고, 모든 기기에서 로그아웃됩니다.',
  confirmSubmit: '네, 탈퇴합니다',
  unsupported: '이 계정은 비밀번호가 없는 소셜 로그인 계정이라, 지금은 이 화면에서 탈퇴할 수 없습니다.',
})

export const AGREE_REQUIRED_TEXT = '탈퇴하려면 위 내용을 확인하고 동의해 주세요.'
const PASSWORD_REQUIRED_TEXT = '현재 비밀번호를 입력해 주세요.'
const PASSWORD_INVALID_TEXT = '현재 비밀번호가 올바르지 않습니다.'
const NOT_WITHDRAWN = '탈퇴는 처리되지 않았습니다.'

/** M-1의 hasPassword로 비밀번호 폼을 쓸 수 있는지. false(비밀번호 없는 소셜 전용 계정)만 막는다. 소셜 재인증 단계는 화면이 먼저 가른다. */
export function withdrawalAvailability(profile) {
  return profile?.hasPassword === false ? 'unsupported' : 'password'
}

/** @returns {{ agreed?: string, password?: string }} 오류가 있는 칸만 */
export function validateWithdrawal({ agreed, password }) {
  const errors = {}
  if (agreed !== true) errors.agreed = AGREE_REQUIRED_TEXT
  if (typeof password !== 'string' || password.length === 0) errors.password = PASSWORD_REQUIRED_TEXT
  else if (password.length > PASSWORD_MAX_LENGTH) errors.password = `비밀번호는 ${PASSWORD_MAX_LENGTH}자 이하로 입력해 주세요.`
  return errors
}

/** 이보다 긴 Retry-After는 구체적 시간으로 안내하지 않는다(비정상 값으로 보고 "잠시 후"). 1시간 */
export const MAX_WAIT_SECONDS = 3600

/** Retry-After(초)를 사람이 읽는 시간으로. 올림하므로 안내보다 일찍 다시 시도하게 되지 않는다. 없거나 MAX_WAIT_SECONDS를 넘으면 null */
export function formatWait(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > MAX_WAIT_SECONDS) return null
  return seconds < 60 ? `${Math.ceil(seconds)}초` : `${Math.ceil(seconds / 60)}분`
}

const NOT_SENT_TEXT = {
  'locks-unavailable': '이 브라우저에서는 탈퇴를 안전하게 처리할 수 없어 요청을 보내지 않았습니다. 최신 브라우저의 보안 연결(HTTPS)에서 시도해 주세요.',
  'storage-unavailable': '브라우저 저장소를 사용할 수 없어 요청을 보내지 않았습니다. 사이트 데이터 설정을 확인해 주세요.',
  unverifiable: '로그인 상태를 확인할 수 없어 요청을 보내지 않았습니다. 다시 로그인한 뒤 시도해 주세요.',
  superseded: '로그인 상태가 바뀌어 요청을 보내지 않았습니다. 로그인 상태를 확인한 뒤 다시 시도해 주세요.',
}

/**
 * session.withdraw 결과를 화면 처리로 바꾼다.
 * - done: 탈퇴 완료 (세션은 이미 정리됨). 화면은 홈으로 이동한다
 * - session: 세션 안내(SessionNotice)가 알린다 (401 등). 화면은 입력을 비운다
 * - error: 폼 오류. fields는 칸별 문구, message는 폼 전체 문구
 * clear: 지워야 하는 입력. focus: 오류 뒤 초점을 둘 곳 ('agreed' | 'password' | 'message')
 */
export function describeWithdrawalResult(result) {
  switch (result?.outcome) {
    case 'withdrawn':
      return { kind: 'done', clear: ['password'] }
    case 'unauthorized':
    case 'session-lost':
    case 'discarded':
      return { kind: 'session', clear: ['password'] }
    case 'unavailable':
      return {
        kind: 'error',
        message: `서버가 일시적으로 탈퇴를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요. 이미 탈퇴가 처리됐다면 로그인이 풀립니다.`,
        clear: [],
        focus: 'message',
      }
    case 'uncertain':
      return {
        kind: 'error',
        message:
          '탈퇴가 처리되었는지 확인하지 못했습니다. 자동으로 다시 시도하지 않습니다. 로그아웃한 뒤 다시 로그인해 확인해 주세요. 로그인이 되면 탈퇴되지 않은 것이고, 되지 않으면 탈퇴가 처리됐을 수 있습니다.',
        clear: ['password'],
        focus: 'message',
      }
    case 'rejected':
      return describeRejection(result.error)
    default:
      return {
        kind: 'error',
        message: NOT_SENT_TEXT[result?.outcome] ?? `탈퇴하지 못했습니다. ${NOT_WITHDRAWN}`,
        clear: ['password'],
        focus: 'message',
      }
  }
}

function describeRejection(error) {
  const code = isApiError(error) ? error.code : null
  const base = { kind: 'error', clear: [], focus: 'message' }
  if (code === 'INVALID_CURRENT_PASSWORD') {
    return { ...base, fields: { password: PASSWORD_INVALID_TEXT }, clear: ['password'], focus: 'password' }
  }
  if (code === 'REAUTH_REQUIRED') {
    return { ...base, message: WITHDRAWAL_TEXT.unsupported, clear: ['password'] }
  }
  if (code === 'TOO_MANY_REQUESTS') {
    const wait = formatWait(error.retryAfterSeconds)
    return {
      ...base,
      message: wait
        ? `시도가 너무 많습니다. ${wait} 뒤에 다시 시도해 주세요. ${NOT_WITHDRAWN}`
        : `시도가 너무 많습니다. 잠시 후 다시 시도해 주세요. ${NOT_WITHDRAWN}`,
      retryAfterSeconds: wait ? error.retryAfterSeconds : null,
    }
  }
  if (code === 'INVALID_INPUT') {
    const known = { agreed: AGREE_REQUIRED_TEXT, password: '현재 비밀번호를 확인해 주세요.' }
    // 알려진 칸 이름만 자기 속성으로 대조한다(toString 같은 프로토타입 키 제외). 모양이 어긋난 항목은 건너뛴다.
    const entries = Array.isArray(error.errors) ? error.errors : []
    const fields = Object.fromEntries(
      entries
        .filter((e) => e !== null && typeof e === 'object' && typeof e.field === 'string' && Object.hasOwn(known, e.field))
        .map((e) => [e.field, known[e.field]]),
    )
    if (Object.keys(fields).length) return { ...base, fields, focus: 'fields' }
    return { ...base, message: `입력 값을 확인해 주세요. ${NOT_WITHDRAWN}` }
  }
  return { ...base, message: `탈퇴하지 못했습니다. ${NOT_WITHDRAWN} 잠시 후 다시 시도해 주세요.` }
}

/**
 * 화면 상태와 동작. state는 화면이 reactive로 감싼 객체를 넘기면 그 객체를 직접 바꾼다(없으면 일반 객체).
 *   step 'form' → askConfirm()이 검사를 통과하면 'confirm' → submit()이 한 번만 요청한다. cancelConfirm()은 'form'으로 돌린다.
 *   요청 중(submitting)에는 askConfirm·cancelConfirm·submit이 모두 무시된다(이중 제출 방지).
 * @param {{ withdraw: (input: { password: string }) => Promise<{ ok: boolean, outcome: string, error?: unknown }>, state?: object }} options
 */
export function createWithdrawalFlow({ withdraw, state = {} }) {
  // reset()마다 올린다. 요청 중에 reset된 흐름(세션 종료·화면 이탈)은 늦게 온 결과로 상태를 되살리지 않는다.
  let epoch = 0
  function reset() {
    epoch += 1
    Object.assign(state, { agreed: false, password: '', step: 'form', submitting: false, errors: {}, message: '', done: false })
  }
  reset()

  function clearFields(names) {
    for (const name of names) {
      if (name === 'password') state.password = ''
    }
  }

  return {
    state,
    /** 입력을 모두 지운다 (세션이 끝났을 때 등) */
    reset,
    setAgreed(value) {
      state.agreed = value === true
      state.errors = { ...state.errors, agreed: '' }
    },
    setPassword(value) {
      state.password = String(value ?? '')
      state.errors = { ...state.errors, password: '' }
    },
    /** "탈퇴하기" 버튼: 검사를 통과하면 확인 단계로 간다 */
    askConfirm() {
      if (state.submitting || state.done) return { ok: false }
      state.message = ''
      const errors = validateWithdrawal(state)
      state.errors = errors
      if (errors.agreed || errors.password) return { ok: false, focus: errors.agreed ? 'agreed' : 'password' }
      state.step = 'confirm'
      return { ok: true, focus: 'confirm' }
    },
    /** 확인 단계의 "취소": 요청을 보내지 않고 입력을 둔 채 폼으로 돌아간다 */
    cancelConfirm() {
      if (state.submitting || state.step !== 'confirm') return { ok: false }
      state.step = 'form'
      return { ok: true, focus: 'submit' }
    },
    /** 확인 단계의 "탈퇴합니다": 요청을 한 번 보낸다. 진행 중이거나 확인 단계가 아니면 보내지 않는다 */
    async submit() {
      if (state.submitting || state.done || state.step !== 'confirm') return { kind: 'ignored' }
      const errors = validateWithdrawal(state)
      if (errors.agreed || errors.password) {
        state.step = 'form'
        state.errors = errors
        return { kind: 'invalid', focus: errors.agreed ? 'agreed' : 'password' }
      }
      state.submitting = true
      state.message = ''
      state.errors = {}
      const mine = epoch
      let view
      try {
        view = describeWithdrawalResult(await withdraw({ password: state.password }))
      } catch {
        // 응답을 받았는지도 알 수 없는 예외: 탈퇴 여부를 단정하지 않는다.
        view = describeWithdrawalResult({ ok: false, outcome: 'uncertain' })
      }
      if (mine !== epoch) return view // 요청 중에 reset됐다: 입력은 이미 비워졌고 늦은 결과로 상태를 바꾸지 않는다
      state.submitting = false
      clearFields(view.clear)
      if (view.kind === 'done') {
        state.done = true
        state.agreed = false
        return view
      }
      state.step = 'form'
      if (view.kind === 'error') {
        state.errors = view.fields ?? {}
        state.message = view.message ?? ''
      }
      return view
    },
  }
}

/**
 * 화면이 탈퇴 완료를 알아차리는 규칙. 이 화면이 보낸 요청의 결과로만 반응하고, 완료는 한 번만 알린다.
 * - 정상: 세션이 끝나며 'withdrawn' 안내가 생기는 순간(화면이 다시 그려지기 전) 구독이 알려, 폼이 '로그인이 필요합니다'로 잠깐 바뀌지 않는다.
 * - 요청 중 세션 세대가 바뀐 경우(session.withdraw가 sessionEnded:false로 204를 알림): 구독이 놓쳤더라도 결과(outcome 'withdrawn')로 알린다.
 * @param {{ session: { withdraw: Function, subscribe: (listener: Function) => () => void }, onFinished: () => void }} options
 */
export function createWithdrawalCompletion({ session, onFinished }) {
  let withdrawing = false
  let finished = false
  let disposed = false
  function finish() {
    // 화면을 이미 떠났다면(요청 중 다른 곳으로 이동) 그 사용자를 홈으로 끌고 가지 않는다. 완료 안내는 세션 안내 영역이 알린다.
    if (finished || disposed) return
    finished = true
    onFinished()
  }
  const unsubscribe = session.subscribe((next) => {
    if (withdrawing && next?.notice?.kind === 'withdrawn') finish()
  })
  return {
    get finished() {
      return finished
    },
    async withdraw(input) {
      withdrawing = true
      try {
        const result = await session.withdraw(input)
        if (result?.outcome === 'withdrawn') finish()
        return result
      } finally {
        withdrawing = false
      }
    },
    dispose() {
      disposed = true
      unsubscribe()
    },
  }
}
