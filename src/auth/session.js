import { isAbortError, isApiError } from '../api/ApiError.js'

/**
 * 화면용: 토큰이 없는 탭의 재발급이 일시 장애(503 AUTH_STATE_UNAVAILABLE)로 끝나 로그인 여부를 확인하지 못한 상태인지.
 * 이 탭은 인증된 것이 아니며(status는 'authenticated'가 아님) 서버 세션이 남아 있는지도 모른다.
 * 화면은 '로그인이 필요합니다' 대신 '로그인 상태를 확인하지 못했습니다 + 다시 시도'로 안내한다.
 * @param {{ status?: string, notice?: { kind?: string, session?: string } | null } | null | undefined} state getState() 결과
 */
export function isLoginUnconfirmed(state) {
  return (
    state?.status !== 'authenticated' &&
    state?.notice?.kind === 'refresh-unavailable' &&
    state.notice.session === 'unconfirmed'
  )
}

/**
 * 인증 세션 (API 명세 v2 §1 A-4·A-5·A-6, §2 M-5, FE 재발급 기준안).
 *
 * - access token은 이 모듈의 클로저 변수에만 둔다. 상태(getState)·로그·브라우저 저장소·URL에는 넣지 않는다.
 * - refresh token은 HttpOnly 쿠키로만 오간다. JS는 읽지 않고 credentials: 'include'로만 전달한다.
 * - 한 탭: 진행 중인 재발급 Promise 하나를 공유한다.
 * - 같은 origin의 여러 탭: Web Locks(LOCK_NAME)로 재발급·로그인·명시적 로그아웃·비밀번호 변경을 직렬화한다.
 *   잠금을 기다린 뒤에는 세션 세대(generation)와 토큰을 다시 확인하고, 필요한 경우에만 요청한다.
 * - 세션 종료는 BroadcastChannel로 다른 탭에 알린다. 메시지에는 종류·사유(필요하면 로그인 순번)만 담고 토큰은 담지 않는다.
 * - Web Locks가 없거나 잠금 요청이 거부되면(SecurityError 등) 자동 재발급을 하지 않고 재로그인을 안내한다 (명세의 초기안).
 * - 회전 여부 불명확 차단(refresh barrier): 같은 origin의 localStorage에 비밀이 아닌 표식(REFRESH_BARRIER_KEY,
 *   값은 {"v":1,"at":<ms>} 또는 요청 중 {"v":1,"at":<ms>,"pending":true}뿐)을 둔다. 재발급은 잠금을 얻은 뒤 표식을 다시 읽는다.
 *   A-5를 보내기 전에(잠금 안) 요청 중 표식을 먼저 쓰고 쓰기가 확인된 경우에만 보낸다. 쓰지 못하면 보내지 않는다(storage-unavailable).
 *   결과가 확정(성공·알아볼 수 있는 401·안전한 503)이면 잠금을 놓기 전에 그 표식을 지우고, 그 외(타임아웃·연결 끊김·코드 없는 401·503·잘못된 200·
 *   탭 종료 등)에는 남긴다 → 이미 잠금을 기다리던 다른 탭, 새로 연 탭, 새로고침한 탭도 소비됐을 수 있는 쿠키로 다시 요청하지 않는다.
 *   남은 표식은 잠금 안에서 성공한 명시적 로그인만 지운다. 읽을 수 없거나 알 수 없는 값, 지우기 실패도 차단으로 본다(fail closed).
 *   저장소를 쓸 수 없는 환경은 탭 사이 차단을 보장할 수 없으므로 Web Locks 미지원과 같이 자동 재발급을 하지 않는다.
 * - 로그인 계보: 토큰을 가진 탭의 재발급(만료 응답·다시 시도)은 잠금 안에서 쿠키가 같은 로그인의 것일 때만 보낸다. 순번이 같거나,
 *   그 사이의 변화가 비밀번호 변경뿐(PASSWORD_CHAIN_KEY)이어야 한다. 다른 로그인이 있었으면 알림이 아직 안 왔어도 요청 없이 이전
 *   세션을 끝낸다. 새 쿠키를 가져오는 것은 토큰이 없는 탭(첫 로딩·로그인 알림 등)뿐이다. 이전 로그인의 토큰으로 보낸 요청은
 *   새 로그인의 토큰으로 다시 보내지 않는다.
 * - 명시적 로그아웃(A-6)도 같은 대조를 한다: A-6은 공유 쿠키의 세션을 폐기하거나(access가 없거나 만료) 쿠키를 지울 수 있으므로,
 *   사용자가 요청한 로그인과 지금 쿠키의 로그인이 다르면 보내지 않는다. 이 탭의 이전 로그인만 끝내고 서버 폐기 완료로 표시하지 않으며
 *   다른 탭에도 알리지 않는다. 순번을 읽을 수 없으면 세션을 유지하고 보내지 않았음을 알린다. 순번 없이 로그인한 탭(잠금 없음·거부,
 *   저장소 없음)은 대조할 근거가 없어, 기다리는 사이 세션이 끝난 경우를 빼고는 그대로 보낸다.
 *
 * 외부 로그인 완료(A-8 SUCCESS, completeExternalLogin): 서버가 login()을 거치지 않고 refresh 쿠키를 새 로그인의 것으로 바꾼 경우.
 *   전제: 토큰이 없는 탭(제공자에서 돌아온 새 페이지 로딩)에서만 부른다. 호출 시점에 토큰이 있으면 그 토큰의 로그인과 지금 쿠키가
 *   다를 수 있으므로 A-5를 보내지 않고 이 탭의 세션을 끝낸다(reauth-required 'session-held', 다른 탭에는 알리지 않음).
 *   호출자는 이 탭이 직접 시작한 로그인임을 확인하고 시작 시각(startedAt)을 넘긴다(socialLogin.js의 일회용 표시). 잠금 안에서
 *   startedAt보다 먼저 쓰인 표식은 이전 쿠키의 것이므로 무시하고 A-5를 보낸다. startedAt 이후에 쓰였거나 쓴 시각을 알 수 없는 표식은
 *   새 쿠키에 대한 것일 수 있으므로 재발급과 같이 차단한다. 성공하면 login()과 같은 처리(표식 해제, 로그인 순번 증가, session-started
 *   알림)를 한다. 실패하면 login() 실패처럼 표식·순번을 이전 값으로 두고 다른 탭에 로그인·종료를 알리지 않는다. 단 결과가 불명확하면
 *   A-5 규칙대로 표식을 남긴다. 잠금·표식 저장소가 없으면 A-5를 보내지 않는다.
 *   503 AUTH_STATE_UNAVAILABLE이면 외부 로그인을 대기 상태로 두고 refresh-unavailable('unconfirmed')을 안내한다. 대기 중의 refresh()
 *   (다시 시도)는 같은 외부 로그인 완료를 다시 한다. 새 로그인·세션 종료·다른 탭의 새 로그인(알림 또는 순번 변화)은 대기를 끝낸다.
 *   이 탭의 재발급이 진행 중이면 기다린다. 성공했으면 그 토큰이 새 쿠키의 것이므로 A-5를 다시 보내지 않고, 잠금 안에서 순번이 그대로인지
 *   확인한 뒤 순번 증가·session-started로 로그인을 완료한다(표식은 그 재발급이 이미 지웠고, 그 뒤에 생긴 표식은 건드리지 않는다).
 *   안전한 503이었으면 곧바로 다시 보내지 않고 대기 상태가 되며, 401이었으면 그 결과를 돌려준다. 그 밖에는 위의 표식 규칙으로 보낸다.
 *
 * 비밀번호 변경(M-5, changePassword): 응답이 refresh 쿠키를 바꾸거나 지우므로 잠금 안에서만 보낸다. 잠금·표식 저장소가 없으면 보내지 않는다.
 *   보내기 전에 로그인 순번으로 쿠키가 이 탭의 로그인 것인지 확인하고, 재발급과 같은 요청 중 표식을 쓴다. 자동으로 다시 보내지 않는다
 *   (예외: 인증 단계에서 거절된 AUTH_TOKEN_EXPIRED는 공통 재발급 뒤 한 번). 비밀번호는 보관·저장·탭 알림·로그에 넣지 않는다.
 *   changed          200 새 토큰 → 잠금 안에서 순번 증가·토큰 반영, 다른 탭에 알림(session-started + reason 'password-changed')
 *   reauth-required  200 {passwordChanged, reauthenticationRequired} → 세션 종료, 새 비밀번호로 재로그인
 *   rejected         4xx problem+json(401 제외) → 변경 없음, 세션 유지
 *   unavailable      503 AUTH_STATE_UNAVAILABLE → 변경 없음, 세션 유지
 *   outcome-unknown  503 PASSWORD_CHANGE_OUTCOME_UNKNOWN → 서버가 쿠키를 바꾸지 않았으므로 세션을 유지하고 확인 방법만 안내
 *   uncertain        타임아웃·연결 끊김·204가 아닌 2xx·그 밖의 응답 → 쿠키 회전 여부를 알 수 없음. 재발급의 불명확 결과처럼 표식을 남기고 세션 종료
 *   unauthorized     401 AUTH_UNAUTHORIZED → 세션 종료
 *   superseded       그 사이 세션이 바뀌어 요청하지 않음
 *   discarded        보낸 뒤 이 탭의 세션이 끝나 응답을 반영하지 않음 (변경됐을 수 있음)
 *   session-lost     access 만료 뒤의 재발급이 실패해 다시 보내지 못함 (변경 없음)
 *   locks-unavailable / storage-unavailable / blocked / unverifiable  요청하지 않음
 *
 * 회원 탈퇴(M-6, withdraw): 성공(204)은 서버가 이 회원의 모든 기기 세션을 폐기하고 refresh 쿠키를 지운다. 쿠키를 지우므로 비밀번호 변경과 같이
 *   잠금 안에서, 쿠키가 이 탭의 로그인 것임을 로그인 순번으로 확인한 뒤에만 보낸다(다른 로그인의 쿠키를 지우지 않게). 쿠키를 회전시키지 않으므로
 *   재발급 표식은 쓰지 않는다. 자동으로 다시 보내지 않는다(예외: 인증 단계에서 거절된 AUTH_TOKEN_EXPIRED는 공통 재발급 뒤 한 번).
 *   비밀번호(또는 소셜 재인증의 reauthToken)는 요청 본문으로만 쓰고 보관·저장·탭 알림·로그에 넣지 않는다. 서버 로그아웃(A-6)은 보내지 않는다(세션은 이미 폐기됨).
 *   withdrawn        정확히 204 → 이 탭의 세션을 끝내고(토큰 폐기, 알림 구독은 상태 변화로 종료) 다른 탭에도 알림(session-ended + reason 'withdrawn')
 *   rejected         4xx problem+json(401 제외) → 탈퇴 안 됨, 세션 유지 (INVALID_CURRENT_PASSWORD·REAUTH_REQUIRED·INVALID_INPUT·429 등. error에 담김)
 *   unavailable      503 AUTH_STATE_UNAVAILABLE → 탈퇴 여부를 단정할 수 없으나 세션 유지(탈퇴됐다면 다음 요청이 401로 끝낸다)
 *   uncertain        타임아웃·연결 끊김·204가 아닌 2xx·그 밖의 응답 → 탈퇴 여부를 알 수 없음. 세션 유지, 자동 재시도 없음
 *   unauthorized     401 AUTH_UNAUTHORIZED → 세션 종료 (이미 탈퇴됐거나 세션이 폐기됨)
 *   superseded / unverifiable / session-lost / discarded / locks-unavailable / storage-unavailable  요청하지 않음 (changePassword와 같음)
 *
 * 재발급 결과 분류 (RefreshResult.outcome):
 *   ok           새 access token 저장
 *   terminated   401 problem+json AUTH_UNAUTHORIZED·AUTH_REFRESH_REUSED만 → 세션 종료, 다른 탭에 알림
 *   unavailable  503 problem+json AUTH_STATE_UNAVAILABLE → 세션 유지, 일시 장애 안내, 나중에 재시도 가능. 표식을 남기지 않는다.
 *                (팀 확인: 명세는 "회전을 시작하지 않았음을 보장하는 503"만 재시도 가능하다고 한다.
 *                 A-5가 원자적이라는 계약에 따라 서버가 직접 만든 AUTH_STATE_UNAVAILABLE 응답을 그 보장으로 본다. 가정이며 백엔드 확인 전)
 *   uncertain    타임아웃·연결 끊김·코드 없는(또는 A-5 계약 밖 code의) 401·503(게이트웨이·프록시 등)·기타 응답 → 회전 여부를 알 수 없음.
 *                (UX 비용: 게이트웨이가 쿠키 없는 첫 방문에도 code 없는 401을 준다면 그 방문자도 'startup-unknown' 안내를 보고
 *                 로그인 전까지 표식이 남는다. 명세대로 BE가 A-5에 problem+json code를 주면 생기지 않는다.)
 *                origin 전체 표식을 남기고, 같은 쿠키로 자동 재시도하지 않으며(재로그인 전까지 차단) 재로그인을 안내한다.
 *   blocked      표식(또는 이 탭의 차단) 때문에 요청하지 않음
 *   storage-unavailable  요청 중 표식을 쓰지 못해 요청하지 않음(또는 저장소 없음) → 재로그인 안내
 *   locks-unavailable / superseded  요청하지 않음 (아래 참고)
 */

export const LOCK_NAME = 'agrihungry-auth-session'
export const CHANNEL_NAME = 'agrihungry-auth'
export const REFRESH_SAFE_503_CODE = 'AUTH_STATE_UNAVAILABLE'
/** M-5: DB 커밋 결과 불명. 서버는 쿠키를 바꾸지 않는다. 클라이언트는 자동으로 다시 보내지 않는다. */
export const PASSWORD_OUTCOME_UNKNOWN_CODE = 'PASSWORD_CHANGE_OUTCOME_UNKNOWN'
/** 다른 탭 알림에서 "새 로그인이 아니라 같은 로그인의 비밀번호 변경"을 나타내는 사유 */
const PASSWORD_CHANGED = 'password-changed'
/** 회원 탈퇴(M-6) 성공을 다른 탭에 알리는 사유 */
const WITHDRAWN = 'withdrawn'
/** 회전 여부 불명확 표식의 localStorage 키. 값에 토큰·쿠키·계정·세션 식별자를 넣지 않는다. */
export const REFRESH_BARRIER_KEY = 'agrihungry-auth-refresh-barrier'
/**
 * 잠금 안의 로그인 순번(정수, 비밀 아님). session-started 알림에 함께 보내, 그 로그인 뒤의 쿠키로 이미 세션을 얻은 탭이
 * 늦게 도착한 알림 때문에 새 세션을 끝내지 않게 한다. 새 자격 증명을 만드는 비밀번호 변경(M-5) 성공에서도 올린다.
 */
export const LOGIN_SEQ_KEY = 'agrihungry-auth-login-seq'
/** 로그인 순번 중 비밀번호 변경으로만 이어진 구간 {"from":n,"to":m} (정수뿐, 비밀 아님). 알림 전의 탭이 같은 로그인인지 확인한다. */
export const PASSWORD_CHAIN_KEY = 'agrihungry-auth-password-chain'
const TERMINATING_CODES = new Set(['AUTH_UNAUTHORIZED', 'AUTH_REFRESH_REUSED'])
const LOCK_DENIED = Symbol('lock-denied')

/** 토큰 응답 { accessToken, tokenType, expiresIn } 검증. 잘못된 형태면 null */
export function parseTokenResponse(body) {
  if (!body || typeof body !== 'object') return null
  const { accessToken, tokenType, expiresIn } = body
  if (typeof accessToken !== 'string' || accessToken.length === 0) return null
  if (typeof tokenType !== 'string' || tokenType.toLowerCase() !== 'bearer') return null
  if (typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0) return null
  return { accessToken, expiresIn }
}

/** A-5 실패를 결과 분류로 바꾼다. timedOut은 이 모듈이 건 제한 시간으로 취소된 경우 */
export function classifyRefreshFailure(error, { timedOut = false } = {}) {
  if (timedOut || isAbortError(error)) return { outcome: 'uncertain', cause: 'timeout' }
  if (!isApiError(error)) return { outcome: 'uncertain', cause: 'unknown' }
  if (error.kind === 'network') return { outcome: 'uncertain', cause: 'network' }
  // 명세 v2 §1: A-5의 AUTH_UNAUTHORIZED·AUTH_REFRESH_REUSED만 세션 종료다. 서버가 직접 만든(problem+json의 code로 알아볼 수 있는)
  // 응답만 그 결과로 본다. code 없는 401(게이트웨이·프록시·HTML·빈 본문·잘못된 JSON 등)은 출처와 실제 회전 여부를 알 수 없고,
  // 명세는 "모든 HTTP 401 = 회전 없음"을 보장하지 않으므로 불명확으로 처리한다(표식 유지, 재로그인 전까지 자동 재발급 없음).
  if (error.kind === 'http' && error.status === 401 && error.problem && TERMINATING_CODES.has(error.code)) {
    return { outcome: 'terminated', cause: error.code === 'AUTH_REFRESH_REUSED' ? 'reused' : 'unauthorized' }
  }
  if (error.kind === 'http' && error.status === 503 && error.problem && error.code === REFRESH_SAFE_503_CODE) {
    return { outcome: 'unavailable', cause: 'unavailable' }
  }
  const cause = error.status === 503 ? 'unavailable-unknown' : error.status === 401 ? 'unauthorized-unknown' : 'unexpected'
  return { outcome: 'uncertain', cause }
}

/** M-5의 200 중 "변경은 됐지만 이 세션을 이어 갈 수 없음" 본문인지 */
function isReauthenticationRequired(body) {
  return body?.passwordChanged === true && body?.reauthenticationRequired === true
}

/** M-5 실패를 결과 분류로 바꾼다. 서버가 만든 problem+json code로 알아볼 수 있는 응답만 "쿠키가 바뀌지 않음"으로 본다. */
export function classifyPasswordFailure(error, { timedOut = false } = {}) {
  if (timedOut || !isApiError(error)) return { outcome: 'uncertain' }
  if (error.kind !== 'http' || !error.problem || !error.code) return { outcome: 'uncertain' }
  if (error.status === 401) {
    if (error.code === 'AUTH_TOKEN_EXPIRED') return { outcome: 'expired' }
    return { outcome: error.code === 'AUTH_UNAUTHORIZED' ? 'unauthorized' : 'uncertain' }
  }
  if (error.status >= 400 && error.status < 500) return { outcome: 'rejected' }
  if (error.status === 503 && error.code === REFRESH_SAFE_503_CODE) return { outcome: 'unavailable' }
  if (error.status === 503 && error.code === PASSWORD_OUTCOME_UNKNOWN_CODE) return { outcome: 'outcome-unknown' }
  return { outcome: 'uncertain' }
}

function defaultLocks() {
  return typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function'
    ? navigator.locks
    : null
}

function defaultChannel() {
  return typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL_NAME) : null
}

function defaultStorage() {
  try {
    // 접근 자체가 SecurityError를 던질 수 있다 (사이트 데이터 차단 등).
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

/**
 * origin 전체의 재발급 차단 표식.
 * read(): 'clear' | 'pending' | 'set' | 'unknown'(읽기 실패 → 호출자가 차단으로 처리).
 * 'pending'은 어느 탭이 A-5를 보내는 중(또는 보낸 뒤 결과 없이 종료됨)이라는 뜻이다. 잠금 안의 확인에서는 'clear'가 아니면 모두 차단이다
 * (다른 버전·손상·교체된 값, 비정상 종료로 남은 요청 중 표식도 fail closed).
 * 시간으로 만료시키지 않는다: 남은 표식의 비용은 다시 로그인 한 번이고, 만료시키면 소비됐을 수 있는 쿠키를 다시 쓸 수 있다.
 */
export function createRefreshBarrier(storage) {
  let usable = false
  function readPasswordChain() {
    try {
      const chain = JSON.parse(storage.getItem(PASSWORD_CHAIN_KEY))
      return Number.isSafeInteger(chain?.from) && Number.isSafeInteger(chain?.to) ? chain : null
    } catch {
      return null
    }
  }
  if (storage) {
    try {
      storage.getItem(REFRESH_BARRIER_KEY)
      usable = true
    } catch {
      usable = false
    }
  }
  return {
    usable,
    read() {
      if (!usable) return 'unknown'
      let raw
      try {
        raw = storage.getItem(REFRESH_BARRIER_KEY)
      } catch {
        return 'unknown'
      }
      if (raw === null) return 'clear'
      try {
        if (JSON.parse(raw)?.pending === true) return 'pending'
      } catch {
        // 형태가 다른 값은 차단 표식으로 본다.
      }
      return 'set'
    },
    /** 표식을 쓰고 다시 읽어 확인한다. 쓰기·확인 실패면 false */
    set(at, { pending = false } = {}) {
      if (!usable) return false
      try {
        storage.setItem(REFRESH_BARRIER_KEY, JSON.stringify(pending ? { v: 1, at, pending: true } : { v: 1, at }))
      } catch {
        return false
      }
      return this.read() === (pending ? 'pending' : 'set')
    },
    /** 지금 표식 원문 { raw } (없으면 raw null). 읽을 수 없으면 null */
    snapshot() {
      if (!usable) return null
      try {
        return { raw: storage.getItem(REFRESH_BARRIER_KEY) }
      } catch {
        return null
      }
    },
    /** snapshot()의 상태로 되돌린다. 실패하면 false (쓰여 있던 표식이 남아 차단 = fail closed) */
    restore({ raw }) {
      if (raw === null) return this.clear()
      try {
        storage.setItem(REFRESH_BARRIER_KEY, raw)
      } catch {
        return false
      }
      return true
    },
    /** 표식을 지우고 다시 읽어 확인한다. 실패하면 false (표식이 남아 차단 = fail closed) */
    clear() {
      if (!usable) return false
      try {
        storage.removeItem(REFRESH_BARRIER_KEY)
      } catch {
        return false
      }
      return this.read() === 'clear'
    },
    /** 잠금 안에서 성공한 로그인 횟수(비밀 아님). 읽을 수 없거나 형태가 다르면 null */
    readLoginSeq() {
      if (!usable) return null
      try {
        const raw = storage.getItem(LOGIN_SEQ_KEY)
        if (raw === null) return 0
        const value = Number(raw)
        return Number.isSafeInteger(value) && value >= 0 ? value : null
      } catch {
        return null
      }
    },
    /** 잠금 안에서만 호출. 새 값, 실패하면 null */
    bumpLoginSeq() {
      const current = this.readLoginSeq()
      if (current === null) return null
      try {
        storage.setItem(LOGIN_SEQ_KEY, String(current + 1))
        return current + 1
      } catch {
        return null
      }
    },
    /** 잠금 안에서만 호출: 순번 from → to는 비밀번호 변경이었다. 쓰지 못하면 다른 탭은 새 로그인으로 본다 (fail closed) */
    recordPasswordChange(from, to) {
      const previous = readPasswordChain()
      const start = previous?.to === from ? previous.from : from
      try {
        storage.setItem(PASSWORD_CHAIN_KEY, JSON.stringify({ from: start, to }))
      } catch {
        // 기록이 없으면 같은 로그인이라고 보지 않는다.
      }
    },
    /** 순번 from의 로그인이 to까지 비밀번호 변경으로만 이어졌는지 */
    onlyPasswordChanged(from, to) {
      const chain = usable ? readPasswordChain() : null
      return chain !== null && chain.to === to && chain.from <= from && from < to
    },
  }
}

/**
 * @param {{
 *   authClient: ReturnType<typeof import('../api/httpClient.js').createHttpClient>,
 *   locks?: { request: Function } | null,
 *   channel?: { postMessage: Function, addEventListener: Function, removeEventListener?: Function, close?: Function } | null,
 *   storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
 *   refreshTimeoutMs?: number,
 *   logoutTimeoutMs?: number,
 *   passwordTimeoutMs?: number,
 *   now?: () => number,
 * }} options
 */
export function createAuthSession(options) {
  const {
    authClient,
    locks = defaultLocks(),
    channel = defaultChannel(),
    storage = defaultStorage(),
    refreshTimeoutMs = 8000,
    logoutTimeoutMs = 8000,
    passwordTimeoutMs = 15000, // 비밀번호 해시 대조·갱신이 있어 재발급보다 길게 둔다
    now = () => Date.now(),
  } = options

  let accessToken = null
  /** 로그인·세션 종료마다 증가. 이전 세대에서 시작한 재발급 결과는 버린다. */
  let generation = 0
  /** 회전 여부가 불명확한 실패 뒤에는 재로그인 전까지 자동 재발급을 막는다 (이 탭). 탭 사이는 barrier가 담당 */
  let refreshBlocked = false
  const barrier = createRefreshBarrier(storage)
  /** 잠금 요청이 거부된 적이 있으면(SecurityError 등) 이 탭은 더 이상 잠금·자동 재발급을 시도하지 않는다. */
  let lockDenied = false
  /** 현재 access token이 어느 로그인 순번(또는 그 뒤)의 쿠키에서 왔는지. 모르면 null */
  let sessionSeq = null
  let refreshInflight = null
  let externalInflight = null
  /** 503으로 끝나 다시 시도를 기다리는 외부 로그인 { startedAt, seq: 그때의 로그인 순번 } */
  let externalRetry = null
  let logoutInflight = null
  let loginInflight = null
  let passwordInflight = null
  let withdrawalInflight = null
  /**
   * 현재 토큰의 자격 증명이 교체되는 중(이 탭의 M-5, 다른 탭의 M-5를 따라가는 재발급)이면 { token, rejectedBy }.
   * 서버는 커밋 즉시 이전 토큰을 거절하므로, 그 토큰의 401 신호는 교체 결과가 정해질 때까지 보류한다.
   */
  let replacing = null
  /** 이 로그인에서 재발급·비밀번호 변경으로 교체된 이전 토큰. 이 토큰으로 보낸 요청만 현재 토큰으로 다시 보낸다 */
  const replacedTokens = new Set()
  /** 재발급 전에 발견해 받지 않은 다른 로그인의 순번. 그 로그인의 늦은 알림으로도 받지 않는다 */
  let declinedSeq = null
  /** 401로 잃은 세션의 로그인 순번. 같은 로그인의 비밀번호 변경 알림에서만 새 쿠키로 되찾는다 */
  let lostSeq = null
  /** M-5 결과 불명(503) 뒤에 401을 받으면 어느 비밀번호로 확인할지 안내를 유지한다 */
  let passwordUnknown = false
  /** 확인되지 않은 로그아웃의 대상 로그인 순번. 그 사이 세션이 끝난 탭의 '로그아웃 다시 시도'가 다른 로그인에 보내지 않게 한다 */
  let failedLogoutSeq = null

  /** 화면에 노출하는 상태. 토큰 원문은 포함하지 않는다. */
  let state = Object.freeze({
    status: 'initializing', // 'initializing' | 'anonymous' | 'authenticated'
    busy: null, // null | 'refreshing' | 'logging-out' | 'logging-in' | 'changing-password' | 'withdrawing'
    notice: null, // null | { kind, cause?, retry?, session? } (session: refresh-unavailable에서 'held' | 'unconfirmed')
    expiresAt: null, // access 만료 예정 시각(ms). 표시용
  })
  const listeners = new Set()

  function setState(patch) {
    state = Object.freeze({ ...state, ...patch })
    for (const listener of listeners) listener(state)
  }

  function updateBusy() {
    const busy = loginInflight
      ? 'logging-in'
      : logoutInflight
        ? 'logging-out'
        : passwordInflight
          ? 'changing-password'
          : withdrawalInflight
            ? 'withdrawing'
            : refreshInflight
            ? 'refreshing'
            : null
    if (busy !== state.busy) setState({ busy })
  }

  function storeToken(token) {
    if (accessToken !== null) replacedTokens.add(accessToken)
    accessToken = token.accessToken
    setState({ status: 'authenticated', expiresAt: now() + token.expiresIn * 1000 })
  }

  /**
   * 로컬 세션을 끝낸다. 재발급 대기 중인 작업은 세대 변경으로 무효화된다.
   * seq: 이 종료 판단이 특정 로그인 순번의 토큰에만 근거할 때 알림에 함께 보낸다. 없으면 모든 탭에 적용된다.
   */
  function endSession({ notice = null, broadcast = false, reason = 'ended', seq = null } = {}) {
    accessToken = null
    replacedTokens.clear()
    sessionSeq = null
    replacing = null
    lostSeq = null
    passwordUnknown = false
    externalRetry = null
    generation += 1
    setState({ status: 'anonymous', notice, expiresAt: null })
    if (broadcast) postMessage(seq === null ? { type: 'session-ended', reason } : { type: 'session-ended', reason, seq })
  }

  /** 다른 탭에 알린다. 메시지에는 종류·사유·로그인 순번만 담는다 (토큰 없음). */
  function postMessage(message) {
    if (!channel) return
    try {
      channel.postMessage(message)
    } catch {
      // 알림 실패는 이 탭의 상태 변경에 영향을 주지 않는다.
    }
  }

  /**
   * 서버가 현재 토큰을 거절해 세션을 끝낸다. local: 이 탭의 요청이 직접 거절됨(다른 탭에도 알림),
   * 아니면 같은 로그인의 다른 탭이 알린 것.
   */
  function endRejectedSession(local) {
    const seq = sessionSeq // endSession이 지우기 전의 값 (거절된 토큰의 순번)
    const cause = passwordUnknown ? 'password-uncertain' : 'unauthorized'
    if (local) {
      endSession({ notice: { kind: 'reauth-required', cause }, broadcast: true, reason: 'unauthorized', seq })
    } else {
      endSession({ notice: { kind: 'ended-elsewhere', cause: 'unauthorized' } })
    }
    lostSeq = seq
  }

  function holdRejections() {
    replacing = { token: accessToken, rejectedBy: null }
    return replacing
  }

  /** 교체 시도가 끝났다. 토큰이 바뀌지 않았는데 보류한 401이 있으면 이제 적용한다 (fail closed). */
  function releaseRejections(hold) {
    if (replacing !== hold) return // 세션이 이미 끝났거나 토큰이 교체됨
    replacing = null
    if (hold.rejectedBy && accessToken === hold.token) endRejectedSession(hold.rejectedBy === 'self')
  }

  /** 자동 재발급을 할 수 없는 이유. 가능하면 null */
  function coordinationUnavailable() {
    if (!locks || lockDenied) return 'locks-unavailable'
    if (!barrier.usable) return 'storage-unavailable'
    return null
  }

  /** 토큰은 없지만 일시 장애 안내('로그인 상태 유지'·'다시 시도')로 쿠키의 세션 복원을 기다리는 중 (첫 로딩 503 등) */
  function awaitingRestore() {
    return accessToken === null && state.notice?.kind === 'refresh-unavailable'
  }

  function onChannelMessage(event) {
    const message = event?.data
    if (!message) return
    const hadSession = accessToken !== null || state.status === 'authenticated'
    // 세션이 있거나 복원을 기다리는 탭에는 다른 탭의 종료·불명확 결과가 지금 안내를 바꾼다.
    const affected = hadSession || awaitingRestore()
    if (message.type === 'session-ended') {
      // 이전 로그인의 토큰이 거절됐다는 알림은 그보다 뒤의 로그인으로 얻은 세션을 끝내지 않는다(다른 탭의 늦은 401).
      // 순번을 모르거나 같으면 끝낸다. 로그아웃·재발급 종료 알림에는 순번이 없다.
      const seq = Number.isSafeInteger(message.seq) ? message.seq : null
      if (seq !== null && sessionSeq !== null && sessionSeq > seq) return
      // 이 탭이 이미 같은 이유로 잃은 로그인에 대한 중복 알림: 상태를 바꾸지 않는다.
      if (message.reason === 'unauthorized' && !hadSession && seq !== null && seq === lostSeq) return
      if (message.reason === 'unauthorized' && seq !== null && seq === sessionSeq) {
        // 같은 로그인의 토큰 거절. 이 탭이 자격 증명을 교체하는 중이면 결과가 정해질 때까지 보류한다.
        if (replacing && replacing.token === accessToken) replacing.rejectedBy ??= 'elsewhere'
        else endRejectedSession(false)
        return
      }
      endSession({
        notice: affected ? { kind: 'ended-elsewhere', cause: String(message.reason ?? 'ended') } : state.notice,
      })
    } else if (message.type === 'refresh-uncertain') {
      // 다른 탭의 재발급 결과가 불명확했다. 이 알림은 늦게 올 수 있으므로 표식을 다시 읽어,
      // 그 뒤의 새 로그인이 표식을 지웠거나(clear) 다른 탭이 지금 재발급 중이면(pending) 무시한다(새 세션을 끝내지 않음).
      // 실제 차단은 잠금 안의 확인이 담당한다.
      const current = barrier.read()
      if (current === 'clear' || current === 'pending') return
      if (affected) endSession({ notice: { kind: 'reauth-required', cause: 'uncertain-elsewhere' } })
    } else if (message.type === 'session-started') {
      // 다른 탭의 새 로그인으로 쿠키가 바뀌었다. 이전 세션 토큰·화면 상태를 이어 쓰지 않는다.
      // 단, 이 탭의 세션이 이미 그 로그인(또는 그 뒤)의 쿠키로 얻은 것이면 늦게 온 알림이므로 무시한다.
      const seq = Number.isSafeInteger(message.seq) ? message.seq : null
      if (hadSession && seq !== null && sessionSeq !== null && sessionSeq >= seq) return
      // 그 뒤의 다른 로그인이 쿠키를 바꿨다: 대기 중인 외부 로그인은 끝났고, 아래의 재발급은 새 로그인을 가져온다.
      if (externalRetry && (seq === null || externalRetry.seq === null || seq > externalRetry.seq)) externalRetry = null
      if (message.reason === PASSWORD_CHANGED && seq !== null) {
        followPasswordChange(seq, hadSession)
      } else if (hadSession) {
        endSession({ notice: { kind: 'replaced-elsewhere' } })
      } else if (seq !== null && declinedSeq !== null && seq <= declinedSeq) {
        // 이 탭이 재발급 전에 이미 발견해 이전 세션을 끝낸 로그인이다. 알림이 먼저 온 경우처럼 새 세션을 가져오지 않는다.
      } else if (!coordinationUnavailable() && state.status !== 'initializing') {
        // 비로그인 탭은 새 쿠키로 세션을 가져온다 (잠금으로 직렬화). 이 탭의 차단도 새 로그인으로 풀린다.
        // 늦게 온 알림이어도 잠금 안에서 표식을 다시 확인하므로, 그 뒤의 불명확 결과를 무시하지 않는다.
        refreshBlocked = false
        // 이전 로그인의 '로그아웃 다시 시도'가 남아 새 세션에 적용되지 않게 함께 지운다.
        if (['startup-unknown', 'reauth-required', 'logout-failed'].includes(state.notice?.kind)) {
          setState({ notice: null })
        }
        refresh()
      }
    }
  }

  /**
   * 다른 탭의 비밀번호 변경(M-5): 서버는 이 브라우저의 세션을 유지하고 쿠키를 새로 발급했다. 바로 이전 순번, 곧 같은 로그인의
   * 세션을 가졌거나 그 변경 도중의 401로 방금 잃은 탭만 공통 재발급으로 새 토큰을 받는다. 그 밖의 이전 세션은 새 로그인처럼
   * 끝내고, 그 밖의 비로그인 탭(스스로 로그아웃·정보 지우기 등)은 되살리지 않는다.
   * 재발급은 잠금 안에서 순번이 그대로일 때만 보낸다(그 뒤의 다른 로그인 쿠키를 같은 세션으로 가져오지 않음).
   */
  function followPasswordChange(seq, hadSession) {
    const previous = seq - 1
    if (hadSession) {
      if (sessionSeq !== previous || coordinationUnavailable()) {
        endSession({ notice: { kind: 'replaced-elsewhere' } })
        return
      }
      const hold = holdRejections()
      refresh({ expectedSeq: seq }).finally(() => releaseRejections(hold))
    } else if (lostSeq === previous && !coordinationUnavailable()) {
      refreshBlocked = false
      setState({ notice: null })
      refresh({ expectedSeq: seq })
    }
  }
  channel?.addEventListener?.('message', onChannelMessage)

  /**
   * 잠금 안에서 실행. 잠금 자체를 얻지 못하면(SecurityError 등) LOCK_DENIED를 돌려주고 이 탭의 잠금 사용을 멈춘다.
   * task가 시작된 뒤의 오류는 그대로 던진다.
   */
  function withLock(task) {
    let started = false
    let request
    try {
      request = Promise.resolve(
        locks.request(LOCK_NAME, { mode: 'exclusive' }, () => {
          started = true
          return task()
        }),
      )
    } catch {
      lockDenied = true
      return Promise.resolve(LOCK_DENIED)
    }
    return request.catch((error) => {
      if (started) throw error
      lockDenied = true
      return LOCK_DENIED
    })
  }

  /** 잠금을 쓸 수 있으면 잠금 안에서 locked를, 없거나 거부되면 direct를 실행한다. */
  function withLockOrDirect(locked, direct) {
    if (!locks || lockDenied) return direct()
    return withLock(locked).then((result) => (result === LOCK_DENIED ? direct() : result))
  }

  /**
   * staleToken: 만료 응답을 받은 요청이 사용한 토큰. 그 사이 같은 로그인의 토큰으로 바뀌었으면 새 토큰으로 다시 보내면 된다.
   * 토큰이 지워졌으면(로그아웃·다른 탭 종료·이 탭 정보 지우기) 세션을 되살리지 않도록 재발급하지 않고, 그 뒤 새 로그인의
   * 토큰이 있어도 이전 로그인의 요청을 그 토큰으로 다시 보내지 않는다.
   */
  function staleResult(staleToken) {
    if (!staleToken || accessToken === staleToken) return null
    return accessToken && replacedTokens.has(staleToken)
      ? { ok: true, outcome: 'ok', reused: true }
      : { ok: false, outcome: 'superseded' }
  }

  /**
   * 토큰을 가진 탭의 재발급을 지금 쿠키(순번 seq)로 보낼 수 없으면 이전 세션을 끝내고 결과를 돌려준다. 보낼 수 있으면 null.
   * expectedSeq: 비밀번호 변경 알림 등으로 같은 로그인임을 이미 아는 순번. 새 세션을 끝낼 수 있으므로 다른 탭에는 알리지 않는다.
   */
  function rejectForeignCookie(seq, expectedSeq) {
    if (accessToken === null) return null // 첫 로딩·로그인 알림: 지금 쿠키의 세션을 가져온다
    if (sessionSeq === null || seq === null) {
      endSession({ notice: { kind: 'reauth-required', cause: 'storage-unavailable' } })
    } else if (seq !== sessionSeq && seq !== expectedSeq && !barrier.onlyPasswordChanged(sessionSeq, seq)) {
      endSession({ notice: { kind: 'replaced-elsewhere' } })
      declinedSeq = seq
    } else {
      return null
    }
    return { ok: false, outcome: 'superseded' }
  }

  /** 제한 시간을 건 호출. 제한 시간이 지나면 요청을 취소하고 timedOut을 표시한다. */
  async function callWithTimeout(timeoutMs, call) {
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    try {
      return { ok: true, value: await call(controller.signal) }
    } catch (error) {
      return { ok: false, error, timedOut }
    } finally {
      clearTimeout(timer)
    }
  }

  async function performRefresh(gen, staleToken, expectedSeq) {
    // 잠금을 얻은 뒤 다시 확인: 로그아웃·다른 탭의 종료·새 로그인으로 세대가 바뀌었으면 요청하지 않는다.
    if (gen !== generation) return { ok: false, outcome: 'superseded' }
    // 요청이 쓴 토큰이 이미 교체됐거나(다른 재발급·로그인) 지워졌다면(로그아웃·종료) 새로 요청하지 않는다.
    const stale = staleResult(staleToken)
    if (stale) return stale
    if (refreshBlocked) return { ok: false, outcome: 'blocked' }
    // 잠금 안에서 origin 전체의 표식을 확인한다. 잠금을 기다리는 동안 다른 탭이 불명확 결과를 남겼을 수 있다
    // (그 탭의 BroadcastChannel 알림보다 이 확인이 먼저일 수 있으므로 알림에 의존하지 않는다).
    const barrierState = barrier.read()
    if (barrierState !== 'clear') return applyBarrier(barrierState === 'unknown' ? 'barrier-unreadable' : 'uncertain-elsewhere')
    // 잠금 안이므로 지금 쿠키 저장소의 쿠키는 이 순번의 로그인(또는 그 회전) 것이다.
    const seqAtSend = barrier.readLoginSeq()
    // 토큰을 가진 탭: 알림이 아직 안 온 다른 탭의 새 로그인 쿠키로 재발급하지 않는다 (계정이 바뀌거나 그 쿠키를 회전시키지 않게).
    const foreign = rejectForeignCookie(seqAtSend, expectedSeq)
    if (foreign) return foreign
    // 특정 순번의 쿠키를 가져오려던 경우: 그 사이 다른 로그인이 있었으면 요청하지 않는다 (뒤따르는 알림이 처리).
    if (expectedSeq !== null && seqAtSend !== expectedSeq) return { ok: false, outcome: 'superseded' }
    // 보내기 전에 요청 중 표식을 남긴다. 응답 유실·탭 종료로 결과를 모르게 되어도 다음에 잠금을 얻는 탭(대기 중·새 탭·새로고침)은
    // 이 표식을 보고 요청하지 않는다. 쓰기가 확인되지 않으면(용량 초과 등) 탭 사이 보호가 없으므로 보내지 않는다.
    if (!barrier.set(now(), { pending: true })) return applyBarrier('storage-unavailable', 'storage-unavailable')

    const result = await callWithTimeout(refreshTimeoutMs, (signal) =>
      authClient.post('/auth/refresh', {}, { credentials: 'include', signal }),
    )
    const token = result.ok ? parseTokenResponse(result.value) : null
    // 200인데 토큰이 없으면 서버는 회전했을 수 있다 → 불명확으로 처리
    const failure = result.ok
      ? token
        ? null
        : { outcome: 'uncertain', cause: 'invalid-response' }
      : { ...classifyRefreshFailure(result.error, { timedOut: result.timedOut }), error: result.error }
    // 아직 잠금 안: 결과가 확정(성공·401·안전한 503 가정)이면 이 요청의 표식을 지우고, 불명확이면 남긴다(세대와 관계없이).
    // 지우기에 실패하면 표식이 남아 이후 자동 재발급이 막힌다(fail closed). 이번 결과 처리는 그대로 한다.
    if (failure?.outcome === 'uncertain') markUncertain()
    else barrier.clear()

    // 응답을 기다리는 사이 세션이 끝났거나 새로 로그인했다면 늦은 결과로 상태를 되살리지 않는다.
    if (gen !== generation) return { ok: false, outcome: 'superseded' }
    if (!failure) {
      // 토큰 없이 쿠키의 세션을 가져온 탭: 로그아웃·종료 때의 안내는 더 이상 맞지 않는다.
      // 토큰을 가진 탭의 재발급은 '로그아웃 다시 시도' 같은 안내를 남긴다.
      const restored = accessToken === null
      storeToken(token)
      sessionSeq = seqAtSend
      lostSeq = null
      passwordUnknown = false // 재발급이 됐다면 인증 버전은 그대로다
      if (restored || state.notice?.kind === 'refresh-unavailable') setState({ notice: null })
      return { ok: true, outcome: 'ok' }
    }
    return applyFailure(failure)
  }

  /** 표식(또는 표식을 쓸 수 없음) 때문에 요청하지 않은 경우. 세션이 있던 탭은 재로그인 안내, 첫 로딩은 확인 실패 안내 */
  function applyBarrier(cause, outcome = 'blocked') {
    if (state.status === 'initializing') {
      endSession({ notice: { kind: 'startup-unknown', cause } })
    } else if (accessToken !== null || state.status === 'authenticated') {
      endSession({ notice: { kind: 'reauth-required', cause } })
    } else if (!state.notice || awaitingRestore()) {
      // 비로그인 탭(다른 탭 로그인 알림이나 '다시 시도'로 시도한 경우 등): 새 세션을 가져올 수 없으니 재로그인을 안내한다.
      setState({ notice: { kind: 'reauth-required', cause } })
    }
    return { ok: false, outcome, cause }
  }

  /**
   * 회전 여부 불명확: 잠금을 놓기 전에(재발급 잠금 안에서 호출) 요청 중 표식을 불명확 표식으로 바꾼다.
   * 바꾸지 못해도 요청 전에 쓴 요청 중 표식이 남아 있으므로 다음에 잠금을 얻는 탭(대기 중·새 탭·새로고침)은 요청하지 않는다.
   * 다른 탭 알림은 이미 열린 탭의 화면을 맞추기 위한 보조 수단이다.
   */
  function markUncertain() {
    refreshBlocked = true
    barrier.set(now())
    postMessage({ type: 'refresh-uncertain' })
  }

  function applyFailure(failure) {
    const { outcome, cause } = failure
    if (outcome === 'terminated') {
      // 세션이 없던 탭(첫 로딩·비로그인)의 401 AUTH_UNAUTHORIZED는 쿠키가 없다는 뜻일 뿐이므로 조용히 처리한다.
      const silent = cause === 'unauthorized' && accessToken === null && state.status !== 'authenticated'
      const shown = passwordUnknown && cause === 'unauthorized' ? 'password-uncertain' : cause
      endSession({
        notice: silent ? null : { kind: 'reauth-required', cause: shown },
        broadcast: !silent,
        reason: cause,
      })
    } else if (outcome === 'unavailable') {
      // 세션(메모리 토큰)을 유지하고 일시 장애만 알린다. 토큰이 없는 탭(첫 로딩·복원 대기)은 유지할 세션이 없고
      // 쿠키의 세션이 있는지도 모르므로 'unconfirmed'로 구분한다: 화면은 로그인 유지가 아니라 '확인하지 못함 + 다시 시도'로 안내한다.
      setState({
        status: state.status === 'initializing' ? 'anonymous' : state.status,
        notice: { kind: 'refresh-unavailable', cause, retry: 'refresh', session: accessToken !== null ? 'held' : 'unconfirmed' },
      })
    } else {
      // 첫 로딩에서는 로그인한 적 없는 방문자일 수도 있으므로 "다시 로그인" 대신 확인 실패만 알린다.
      const startup = state.status === 'initializing'
      // 표식·차단·알림은 performRefresh가 잠금 안에서 이미 처리했다(markUncertain).
      endSession({ notice: { kind: startup ? 'startup-unknown' : 'reauth-required', cause } })
    }
    return { ok: false, ...failure }
  }

  /**
   * 공통 재발급 함수. 첫 로딩·AUTH_TOKEN_EXPIRED·사용자 재시도에서 호출한다.
   * @param {{ staleToken?: string|null, expectedSeq?: number|null }} [opts] staleToken: 만료 응답을 받은 요청이 사용한 토큰,
   *   expectedSeq: 이 로그인 순번의 쿠키일 때만 요청 (다른 탭의 비밀번호 변경을 따라갈 때)
   * @returns {Promise<{ ok: boolean, outcome: string, cause?: string }>}
   */
  function refresh({ staleToken = null, expectedSeq = null } = {}) {
    const stale = staleResult(staleToken)
    if (stale) return Promise.resolve(stale)
    if (refreshInflight) return refreshInflight
    // 503으로 대기 중인 외부 로그인의 '다시 시도'
    if (externalRetry && accessToken === null && expectedSeq === null) {
      const retry = externalRetry
      return sendExternalLogin(() => performExternalLogin(retry.startedAt, retry))
    }
    const unavailable = coordinationUnavailable()
    if (unavailable) {
      // 탭 사이 직렬화·차단을 보장할 수 없으므로 자동 재발급을 하지 않는다.
      endSession({ notice: { kind: 'reauth-required', cause: unavailable } })
      return Promise.resolve({ ok: false, outcome: unavailable })
    }
    const gen = generation
    refreshInflight = withLock(() => performRefresh(gen, staleToken, expectedSeq))
      .then((result) => (result === LOCK_DENIED ? applyLockDenied(gen) : result))
      .finally(() => {
        refreshInflight = null
        updateBusy()
      })
    updateBusy()
    return refreshInflight
  }

  /** 재발급 잠금이 거부됨: 요청하지 않았다. 잠금 없는 환경과 같이 처리하고 이후에는 잠금을 다시 시도하지 않는다. */
  function applyLockDenied(gen) {
    const result = { ok: false, outcome: 'locks-unavailable' }
    if (gen !== generation) return result // 그 사이 로그인·종료가 있었다면 그 상태를 덮지 않는다
    if (state.status === 'initializing') setState({ status: 'anonymous' }) // 첫 로딩은 잠금 없는 환경처럼 안내 없이
    else endSession({ notice: { kind: 'reauth-required', cause: 'locks-unavailable' } })
    return result
  }

  /** 첫 로딩: 쿠키가 있으면 공통 재발급으로 세션을 복원한다. 쿠키가 없을 때의 401은 조용히 비로그인 처리 */
  async function initialize() {
    if (state.status !== 'initializing') return { ok: state.status === 'authenticated', outcome: 'skipped' }
    const unavailable = coordinationUnavailable()
    if (unavailable) {
      // 자동 재발급을 하지 않는 환경: 안내 없이 비로그인으로 시작한다 (로그인은 가능).
      setState({ status: 'anonymous' })
      return { ok: false, outcome: unavailable }
    }
    const result = await refresh()
    if (state.status === 'initializing') setState({ status: 'anonymous' })
    return result
  }

  /** 새 로그인(A-4, 외부 로그인 완료)의 토큰을 반영한다. serialized: 잠금 안에서 얻었는지 */
  function adoptLogin(token, serialized) {
    generation += 1 // 이전 세대의 재발급 결과가 새 로그인을 덮어쓰지 않게 한다
    externalRetry = null
    refreshBlocked = false
    // 새 쿠키를 받았으므로 불명확 표식을 지운다. 잠금 안(다른 탭의 재발급과 직렬화)에서만 지운다.
    // 잠금 없이 로그인했다면 표식을 남긴다: 이 탭은 어차피 자동 재발급을 하지 않고, 다른 탭은 fail closed.
    // 지우기에 실패하면 표식이 남아 자동 재발급이 막힌다 (fail closed, 다시 로그인 필요).
    if (serialized) barrier.clear()
    // 순번은 잠금 안에서만 올린다. 잠금 없는 로그인·쓰기 실패면 순번 없이 알린다 → 받은 탭은 이전 세션을 끝낸다(fail closed).
    const seq = serialized ? barrier.bumpLoginSeq() : null
    accessToken = null // 이전 로그인의 토큰은 "교체된 토큰"이 아니다
    replacedTokens.clear()
    declinedSeq = null
    storeToken(token)
    sessionSeq = seq
    replacing = null
    lostSeq = null
    passwordUnknown = false
    setState({ notice: null })
    // 다른 탭: 이전 세션의 토큰을 버리고 새 쿠키로 다시 확인하게 한다 (토큰은 보내지 않음).
    postMessage(seq === null ? { type: 'session-started' } : { type: 'session-started', seq })
  }

  /** 토큰이 없는 탭의 외부 로그인이 실패했다. 첫 로딩 상태를 끝내고, 결과 불명확일 때만 안내를 남긴다. */
  function settleExternalFailure(result) {
    externalRetry = null
    if (accessToken === null) {
      const notice = result.outcome === 'uncertain' ? { kind: 'startup-unknown', cause: result.cause } : null
      setState({ status: 'anonymous', notice, expiresAt: null })
    }
    return result
  }

  /** 안전한 503: 재발급의 일시 장애와 같은 안내를 남기고, refresh()가 같은 외부 로그인 완료를 다시 하도록 대기한다. */
  function awaitExternalRetry(startedAt, result) {
    externalRetry = { startedAt, seq: barrier.readLoginSeq() }
    setState({
      status: 'anonymous',
      notice: { kind: 'refresh-unavailable', cause: result.cause, retry: 'refresh', session: 'unconfirmed' },
      expiresAt: null,
    })
    return result
  }

  /** 표식이 이번 외부 로그인을 시작하기 전에(= 교체되기 전 쿠키에 대해) 쓰였는지. 알 수 없으면 false (차단) */
  function writtenBefore(raw, startedAt) {
    try {
      const mark = JSON.parse(raw)
      return mark?.v === 1 && Number.isFinite(mark.at) && Number.isFinite(startedAt) && mark.at < startedAt
    } catch {
      return false
    }
  }

  /** 잠금 안에서 실행. 서버가 바꾼 refresh 쿠키로 A-5를 한 번 보낸다. retry: 503 뒤의 다시 시도면 그 대기 항목 */
  async function performExternalLogin(startedAt, retry = null) {
    if (retry) {
      // 잠금을 기다리는 사이 대기가 끝났으면(새 로그인·세션 종료) 보내지 않는다.
      if (externalRetry !== retry) return { ok: false, outcome: 'superseded' }
      // 알림이 아직 안 온 다른 탭의 새 로그인: 그 쿠키는 기존 재발급 규칙으로만 가져온다.
      if (barrier.readLoginSeq() !== retry.seq) {
        externalRetry = null
        return performRefresh(generation, null, null)
      }
    }
    const previous = barrier.snapshot()
    if (!previous) return settleExternalFailure({ ok: false, outcome: 'blocked', cause: 'barrier-unreadable' })
    // 시작 전의 표식은 교체되기 전 쿠키의 것이므로 차단 사유가 아니다. 그 밖의 표식은 기존 규칙대로 차단한다.
    if (previous.raw !== null && !writtenBefore(previous.raw, startedAt)) {
      externalRetry = null
      return applyBarrier('uncertain-elsewhere')
    }
    if (!barrier.set(now(), { pending: true })) return settleExternalFailure({ ok: false, outcome: 'storage-unavailable' })
    const result = await callWithTimeout(refreshTimeoutMs, (signal) =>
      authClient.post('/auth/refresh', {}, { credentials: 'include', signal }),
    )
    const token = result.ok ? parseTokenResponse(result.value) : null
    if (token) {
      adoptLogin(token, true)
      return { ok: true, outcome: 'ok' }
    }
    const failure = result.ok
      ? { outcome: 'uncertain', cause: 'invalid-response' }
      : classifyRefreshFailure(result.error, { timedOut: result.timedOut })
    if (failure.outcome === 'uncertain') markUncertain()
    else barrier.restore(previous) // 실패하면 요청 중 표식이 남아 다시 시도도 차단된다 (fail closed)
    if (failure.outcome === 'unavailable') return awaitExternalRetry(startedAt, { ok: false, ...failure })
    return settleExternalFailure({ ok: false, ...failure })
  }

  /**
   * 잠금 안에서 실행. 기다린 재발급이 새 쿠키의 토큰을 이미 얻었다: A-5를 다시 보내지 않고 로그인 완료 처리만 한다.
   * 표식은 그 재발급이 지웠고, 그 뒤에 생긴 표식은 지금 쿠키에 대한 것이므로 건드리지 않는다.
   */
  function promoteRestoredLogin(gen) {
    if (gen !== generation || accessToken === null) return { ok: false, outcome: 'superseded' }
    const current = barrier.readLoginSeq()
    // 그 재발급 뒤에 다른 로그인이 있었으면 이 토큰의 세션을 끝낸다 (순번을 올려 그 로그인의 탭을 끝내지 않는다).
    const foreign = rejectForeignCookie(current, null)
    if (foreign) return foreign
    const seq = barrier.bumpLoginSeq()
    sessionSeq = seq
    declinedSeq = null
    setState({ notice: null })
    postMessage(seq === null ? { type: 'session-started' } : { type: 'session-started', seq })
    return { ok: true, outcome: 'ok' }
  }

  /** 외부 로그인의 A-5를 잠금 안에서 보낸다. 진행 중에는 refresh()·initialize()가 같은 결과를 공유한다. */
  function sendExternalLogin(task) {
    const unavailable = coordinationUnavailable()
    if (unavailable) return Promise.resolve(settleExternalFailure({ ok: false, outcome: unavailable }))
    refreshInflight = withLock(task)
      .then((result) => (result === LOCK_DENIED ? settleExternalFailure({ ok: false, outcome: 'locks-unavailable' }) : result))
      .finally(() => {
        refreshInflight = null
        updateBusy()
      })
    updateBusy()
    return refreshInflight
  }

  /** 진행 중인 재발급이 있으면 그 결과를 보고 정한다 (파일 머리말) */
  async function runExternalLogin(startedAt) {
    while (refreshInflight) {
      const waited = await refreshInflight
      if (waited.ok) {
        const gen = generation
        refreshInflight = withLock(() => promoteRestoredLogin(gen))
          .then((result) => (result === LOCK_DENIED ? applyLockDenied(gen) : result))
          .finally(() => {
            refreshInflight = null
            updateBusy()
          })
        updateBusy()
        return refreshInflight
      }
      if (waited.outcome === 'unavailable') return awaitExternalRetry(startedAt, waited)
      if (waited.outcome === 'terminated') return waited
    }
    return sendExternalLogin(() => performExternalLogin(startedAt))
  }

  /**
   * 외부 로그인 완료 (파일 머리말). 토큰이 없는 탭에서만 부른다.
   * @param {{ startedAt?: number | null }} [opts] startedAt: 이 외부 로그인을 시작한 시각(ms)
   * @returns {Promise<{ ok: boolean, outcome: string, cause?: string }>}
   */
  function completeExternalLogin({ startedAt = null } = {}) {
    if (externalInflight) return externalInflight
    if (accessToken !== null) {
      // 전제 위반: 이 토큰의 로그인과 지금 쿠키가 다를 수 있다. 이전 상태를 조용히 유지하지 않는다.
      endSession({ notice: { kind: 'reauth-required', cause: 'session-held' } })
      return Promise.resolve({ ok: false, outcome: 'superseded', cause: 'session-held' })
    }
    externalInflight = runExternalLogin(startedAt).finally(() => {
      externalInflight = null
    })
    return externalInflight
  }

  /** 주소를 정리하지 못해 첫 로딩 재발급을 보내지 않는 경우(socialLogin.js). 요청·표식 변경 없이 첫 로딩 상태만 끝낸다. */
  function skipInitialRestore() {
    if (state.status !== 'initializing' || refreshInflight) return
    setState({ status: 'anonymous', notice: { kind: 'startup-unknown', cause: 'restore-skipped' } })
  }

  /**
   * A-4 로그인. 성공하면 access token을 메모리에 저장한다. 실패는 ApiError로 던진다.
   * 중복 호출은 진행 중인 요청을 공유한다. 비밀번호는 보관하지 않는다.
   */
  function login({ email, password }) {
    if (loginInflight) return loginInflight
    const performLogin = async (serialized) => {
      const body = await authClient.post('/auth/login', { email, password }, { credentials: 'include' })
      const token = parseTokenResponse(body)
      if (!token) throw new TypeError('Invalid token response')
      adoptLogin(token, serialized)
      return { ok: true }
    }
    // 잠금 안에서 로그인해 다른 탭의 재발급(이전 쿠키)과 쿠키 갱신이 엇갈리지 않게 한다.
    // 잠금이 없거나 거부되면 잠금 없이 로그인한다 (로그인은 막지 않음). 그 탭은 자동 재발급을 하지 않는다.
    loginInflight = withLockOrDirect(
      () => performLogin(true),
      () => performLogin(false),
    ).finally(() => {
      loginInflight = null
      updateBusy()
    })
    updateBusy()
    return loginInflight
  }

  /**
   * 지금 쿠키가 로그아웃하려는 로그인(lineage)의 것인지: 'same' | 'other' | 'unknown'.
   * 순번이 없으면 대조할 근거가 없으므로, 기다리는 사이 세션이 끝난 경우만 'unknown'으로 본다.
   */
  function cookieLogin(lineage, endedWhileWaiting) {
    if (lineage === null) return endedWhileWaiting ? 'unknown' : 'same'
    const seq = barrier.readLoginSeq()
    if (seq === null) return 'unknown'
    return seq === lineage || barrier.onlyPasswordChanged(lineage, seq) ? 'same' : 'other'
  }

  /** 지금 쿠키로 A-6을 보내지 않는 경우. 서버 폐기를 확인한 것이 아니므로 'logged-out'으로 표시하거나 다른 탭에 알리지 않는다. */
  function skipLogout(owner, lineage, request) {
    // 이 탭의 상태가 아직 요청 대상의 것인지. 그 사이 세션이 끝났거나 새 세션을 얻었으면 그 상태를 덮지 않는다.
    const ownsState = request.gen === generation && (request.held || accessToken === null)
    // 로그아웃을 누른 탭이 늦게 온 알림으로 다른 로그인의 세션을 가져오지 않는다.
    if (owner === 'other') declinedSeq = barrier.readLoginSeq()
    if (owner === 'unknown') {
      if (ownsState) {
        failedLogoutSeq = lineage
        setState({ notice: { kind: 'logout-failed', cause: 'unverifiable', retry: 'logout' } })
      }
      return { ok: false, cause: 'unverifiable' }
    }
    const notice = { kind: 'replaced-elsewhere', cause: 'logout-not-sent' }
    if (ownsState) {
      // 비밀번호 변경 결과가 불명이던 세션은 어느 비밀번호로 확인할지 안내를 남긴다.
      endSession({ notice: passwordUnknown ? { kind: 'reauth-required', cause: 'password-uncertain' } : notice })
    } else if (accessToken === null && state.notice?.kind === 'replaced-elsewhere') {
      setState({ notice }) // 새 로그인 알림이 먼저 와서 끝난 경우: 로그아웃은 보내지 않았음을 덧붙인다
    }
    return { ok: false, cause: 'superseded' }
  }

  /** request: 사용자가 로그아웃을 요청한 시점의 { gen: 세션 세대, held: 토큰 보유, seq: 대상 로그인 순번 } */
  async function performLogout(request) {
    // 잠금을 기다린 뒤 대조한다. 같은 세션이 이어졌으면 지금 순번(그 사이의 비밀번호 변경 반영), 아니면 요청 시점의 순번을 쓴다.
    const unchanged = request.gen === generation
    const lineage = request.held && unchanged ? sessionSeq : request.seq
    const owner = cookieLogin(lineage, request.held && !unchanged)
    if (owner !== 'same') return skipLogout(owner, lineage, request)
    // A-6은 유효한 access 또는 refresh 쿠키로 세션을 확인한다(가안). 만료된 것으로 아는 access는 보내지 않는다.
    const token = accessToken && (state.expiresAt === null || state.expiresAt > now()) ? accessToken : null
    const send = (bearer) =>
      callWithTimeout(logoutTimeoutMs, (signal) =>
        authClient.post(
          '/auth/logout',
          {},
          { credentials: 'include', signal, headers: bearer ? { Authorization: `Bearer ${bearer}` } : undefined },
        ),
      )
    let result = await send(token)
    if (token && !result.ok && isApiError(result.error) && result.error.code === 'AUTH_TOKEN_EXPIRED') {
      // access가 막 만료됐다: 재발급(쿠키 회전) 없이 refresh 쿠키만으로 한 번 더 요청한다.
      result = await send(null)
    }
    const error = result.ok ? null : result.error
    const ended =
      result.ok || (isApiError(error) && error.kind === 'http' && error.status === 401 && TERMINATING_CODES.has(error.code))
    if (ended) {
      endSession({ notice: { kind: 'logged-out' }, broadcast: true, reason: 'logged-out' })
      return { ok: true }
    }
    // 서버 폐기를 확인하지 못했다. 로그인 상태를 유지하고 다시 시도할 수 있게 한다 (A-6은 이미 종료된 세션에도 204).
    const cause =
      result.timedOut || isAbortError(error) || (isApiError(error) && error.kind === 'network')
        ? 'uncertain'
        : isApiError(error) && error.status === 503
          ? 'unavailable'
          : 'unexpected'
    failedLogoutSeq = lineage
    setState({ notice: { kind: 'logout-failed', cause, retry: 'logout' } })
    return { ok: false, cause }
  }

  /** A-6 명시적 로그아웃. Web Locks로 재발급과 직렬화한다. */
  function logout() {
    if (logoutInflight) return logoutInflight
    // 잠금이 없거나 거부되면 잠금 없이 로그아웃한다. 그 탭은 자동 재발급을 하지 않으므로 탭 안에서 겹칠 재발급이 없다.
    // 로그아웃은 쿠키를 회전시키지 않으므로 표식을 바꾸지 않는다.
    const held = accessToken !== null
    const retrySeq = state.notice?.kind === 'logout-failed' ? failedLogoutSeq : null
    const request = { gen: generation, held, seq: held ? sessionSeq : retrySeq }
    const perform = () => performLogout(request)
    logoutInflight = withLockOrDirect(perform, perform).finally(() => {
      logoutInflight = null
      updateBusy()
    })
    updateBusy()
    return logoutInflight
  }

  /** 잠금 안에서 M-5를 한 번 보내고 결과를 반영한다. gen·lineage: 사용자가 요청한 시점의 세션 세대와 로그인 순번 */
  async function performPasswordChange(gen, lineage, body) {
    if (gen !== generation || !accessToken) return { ok: false, outcome: 'superseded' }
    const barrierState = barrier.read()
    if (barrierState !== 'clear') return applyBarrier(barrierState === 'unknown' ? 'barrier-unreadable' : 'uncertain-elsewhere')
    // 응답이 refresh 쿠키를 바꾸므로 지금 쿠키와 이 탭의 토큰이 모두 요청 시점의 로그인 것인지 확인한다. 알림이 아직
    // 안 온 다른 탭의 로그인·비밀번호 변경 뒤라면 보내지 않는다 (새 쿠키를 덮거나 다른 계정에 보내지 않게).
    const seqAtSend = barrier.readLoginSeq()
    if (seqAtSend === null || lineage === null) return { ok: false, outcome: 'unverifiable' }
    if (seqAtSend !== lineage || sessionSeq !== lineage) return { ok: false, outcome: 'superseded' }
    if (!barrier.set(now(), { pending: true })) return { ok: false, outcome: 'storage-unavailable' }

    const token = accessToken
    const hold = holdRejections()
    const result = await callWithTimeout(passwordTimeoutMs, (signal) =>
      authClient.patch('/members/me/password', body, {
        credentials: 'include', // 교차 출처에서도 새 refresh 쿠키(또는 삭제)가 적용되어야 한다
        signal,
        headers: { Authorization: `Bearer ${token}` },
      }),
    )
    const next = result.ok ? parseTokenResponse(result.value) : null
    const failure = result.ok
      ? { outcome: next ? 'changed' : isReauthenticationRequired(result.value) ? 'reauth-required' : 'uncertain' }
      : { ...classifyPasswordFailure(result.error, { timedOut: result.timedOut }), error: result.error }
    const { outcome } = failure
    // 아직 잠금 안: 재발급과 같은 규칙으로 요청 중 표식을 정리한다 (세대와 관계없이).
    if (outcome === 'uncertain') markUncertain()
    else barrier.clear()

    // 응답을 기다리는 사이 이 탭의 세션이 끝났다면(정보 지우기·다른 탭 종료) 늦은 응답으로 되살리지 않는다.
    if (gen !== generation) return { ok: false, outcome: 'discarded' }

    if (outcome === 'changed') {
      // 이전 access token은 모두 무효다. 순번을 올려, 이전 토큰의 늦은 401 알림이 이 세션을 끝내지 않게 한다.
      const seq = barrier.bumpLoginSeq()
      if (seq !== null) barrier.recordPasswordChange(seqAtSend, seq)
      replacing = null
      passwordUnknown = false
      storeToken(next)
      sessionSeq = seq
      setState({ notice: null })
      postMessage(seq === null ? { type: 'session-started' } : { type: 'session-started', seq, reason: PASSWORD_CHANGED })
      return { ok: true, outcome }
    }
    if (outcome === 'reauth-required') {
      // 서버가 쿠키를 지웠고 이 토큰은 무효다. 같은 로그인의 다른 탭도 끝낸다.
      const seq = sessionSeq
      endSession({ notice: { kind: 'reauth-required', cause: PASSWORD_CHANGED }, broadcast: true, reason: PASSWORD_CHANGED, seq })
      return { ok: true, outcome }
    }
    if (outcome === 'uncertain') {
      endSession({ notice: { kind: 'reauth-required', cause: 'password-uncertain' } })
      return { ok: false, outcome }
    }
    if (outcome === 'unauthorized') {
      endRejectedSession(true)
      return { ok: false, outcome }
    }
    if (outcome === 'outcome-unknown') {
      passwordUnknown = true
      setState({ notice: { kind: 'password-outcome-unknown', retry: 'logout' } })
    }
    releaseRejections(hold)
    return { ok: false, outcome, error: failure.error, usedToken: token }
  }

  async function runPasswordChange(body) {
    const unavailable = coordinationUnavailable()
    if (unavailable) return { ok: false, outcome: unavailable }
    const gen = generation
    const lineage = sessionSeq
    const attempt = async () => {
      const result = await withLock(() => performPasswordChange(gen, lineage, body))
      return result === LOCK_DENIED ? { ok: false, outcome: 'locks-unavailable' } : result
    }
    let result = await attempt()
    if (result.outcome === 'expired') {
      // 인증 단계에서 거절됨: 공통 재발급(잠금을 다시 얻는다) 뒤 한 번만 다시 보낸다.
      const refreshed = await refresh({ staleToken: result.usedToken, expectedSeq: lineage })
      // 변경 요청은 처리되지 않았다. 재발급 실패의 안내는 세션 상태가 담당한다.
      if (!refreshed.ok) {
        const kept = refreshed.outcome === 'unavailable' || refreshed.outcome === 'superseded'
        return { ok: false, outcome: kept ? refreshed.outcome : 'session-lost' }
      }
      result = await attempt()
    }
    const { usedToken, ...publicResult } = result // 토큰은 호출자에게 돌려주지 않는다
    return publicResult
  }

  /**
   * M-5 비밀번호 변경. 진행 중 중복 호출은 같은 결과를 공유한다. 비밀번호는 요청 본문으로만 쓰고 보관하지 않는다.
   * @param {{ currentPassword: string, newPassword: string }} input
   * @returns {Promise<{ ok: boolean, outcome: string, error?: unknown }>} 분류는 파일 머리말
   */
  function changePassword({ currentPassword, newPassword }) {
    if (passwordInflight) return passwordInflight
    if (!accessToken) return Promise.resolve({ ok: false, outcome: 'superseded' })
    passwordInflight = runPasswordChange({ currentPassword, newPassword }).finally(() => {
      passwordInflight = null
      updateBusy()
    })
    updateBusy()
    return passwordInflight
  }

  /** 잠금 안에서 M-6을 한 번 보내고 결과를 반영한다. gen·lineage: 사용자가 요청한 시점의 세션 세대와 로그인 순번 */
  async function performWithdrawal(gen, lineage, body) {
    if (gen !== generation || !accessToken) return { ok: false, outcome: 'superseded' }
    // 성공 응답이 refresh 쿠키를 지우므로, 지금 쿠키와 이 탭의 토큰이 모두 요청 시점의 로그인 것인지 확인한다.
    // 알림이 아직 안 온 다른 탭의 로그인 뒤라면 보내지 않는다 (다른 계정의 쿠키를 지우거나 다른 계정에 보내지 않게).
    const seqAtSend = barrier.readLoginSeq()
    if (seqAtSend === null || lineage === null) return { ok: false, outcome: 'unverifiable' }
    if (seqAtSend !== lineage || sessionSeq !== lineage) return { ok: false, outcome: 'superseded' }

    const token = accessToken
    const hold = holdRejections()
    const result = await callWithTimeout(passwordTimeoutMs, (signal) =>
      authClient.post('/members/me/withdrawal', body, {
        credentials: 'include', // 교차 출처에서도 refresh 쿠키 삭제가 적용되어야 한다
        signal,
        headers: { Authorization: `Bearer ${token}` },
        withStatus: true, // 계약은 정확히 204다. 빈 본문의 200 등 다른 2xx를 완료로 오해하지 않도록 상태 코드를 확인한다.
      }),
    )
    // 비밀번호 변경과 같은 분류: 서버가 만든 problem+json만 "처리되지 않음"으로 본다. 204만 탈퇴 완료이고,
    // 다른 2xx(중간 장비의 200 등)는 탈퇴 여부를 알 수 없는 응답이다(uncertain: 세션 유지, 자동 재시도 없음).
    const failure = result.ok
      ? result.value?.status === 204
        ? null
        : { outcome: 'uncertain', error: null }
      : { ...classifyPasswordFailure(result.error, { timedOut: result.timedOut }), error: result.error }
    const outcome = failure ? failure.outcome : 'withdrawn'

    if (outcome === 'withdrawn') {
      if (gen === generation) {
        endSession({ notice: { kind: 'withdrawn' }, broadcast: true, reason: WITHDRAWN })
        return { ok: true, outcome }
      }
      // 응답을 기다리는 사이 이 탭의 세션이 이미 바뀌었어도(로그아웃·다른 탭의 종료·다른 계정의 로그인) 탈퇴는 서버에서 커밋됐다.
      // 지금의 세션 상태(다른 로그인일 수 있다)는 끝내지도 알리지도 않고, 완료 안내만 남긴다. 호출자(화면)는 sessionEnded:false를 보고 홈으로 간다.
      setState({ notice: { kind: 'withdrawn' } })
      return { ok: true, outcome, sessionEnded: false }
    }
    // 응답을 기다리는 사이 세션이 끝났다: 요청이 반영됐는지 이 응답으로는 알 수 없다.
    if (gen !== generation) return { ok: false, outcome: 'discarded' }
    if (outcome === 'unauthorized') {
      endRejectedSession(true)
      return { ok: false, outcome }
    }
    releaseRejections(hold)
    return { ok: false, outcome, error: failure.error, usedToken: token }
  }

  async function runWithdrawal(body) {
    const unavailable = coordinationUnavailable()
    if (unavailable) return { ok: false, outcome: unavailable }
    const gen = generation
    const lineage = sessionSeq
    const attempt = async () => {
      const result = await withLock(() => performWithdrawal(gen, lineage, body))
      return result === LOCK_DENIED ? { ok: false, outcome: 'locks-unavailable' } : result
    }
    let result = await attempt()
    if (result.outcome === 'expired') {
      // 인증 단계에서 거절됨(요청은 처리되지 않았다): 공통 재발급 뒤 한 번만 다시 보낸다.
      const refreshed = await refresh({ staleToken: result.usedToken, expectedSeq: lineage })
      if (!refreshed.ok) {
        const kept = refreshed.outcome === 'unavailable' || refreshed.outcome === 'superseded'
        return { ok: false, outcome: kept ? refreshed.outcome : 'session-lost' }
      }
      result = await attempt()
    }
    const { usedToken, ...publicResult } = result // 토큰은 호출자에게 돌려주지 않는다
    return publicResult
  }

  /**
   * M-6 회원 탈퇴. 진행 중 중복 호출은 같은 결과를 공유한다. 비밀번호·reauthToken은 요청 본문으로만 쓰고 보관하지 않는다.
   * 본문은 { agreed: true, password } 또는(소셜 전용 계정, M-17의 증명) { agreed: true, reauthToken }이다. 비밀번호는 다듬지 않고 그대로 보낸다.
   * @param {{ password?: string, reauthToken?: string }} input
   * @returns {Promise<{ ok: boolean, outcome: string, error?: unknown }>} 분류는 파일 머리말
   */
  function withdraw({ password, reauthToken }) {
    if (withdrawalInflight) return withdrawalInflight
    if (!accessToken) return Promise.resolve({ ok: false, outcome: 'superseded' })
    const proof = reauthToken === undefined ? { password } : { reauthToken }
    withdrawalInflight = runWithdrawal({ agreed: true, ...proof }).finally(() => {
      withdrawalInflight = null
      updateBusy()
    })
    updateBusy()
    return withdrawalInflight
  }

  /**
   * 서버 폐기를 확인하지 못한 상태에서 사용자가 이 탭의 로그인 정보만 지우기로 선택한 경우.
   * 서버 세션은 만료 또는 다음 로그아웃 성공 전까지 남아 있을 수 있다.
   */
  function clearLocalSession() {
    endSession({ notice: { kind: 'local-cleared' } })
  }

  /** 일반 요청이 현재 토큰으로 401 AUTH_UNAUTHORIZED를 받으면 세션이 끝난 것으로 본다. */
  function handleUnauthorized(usedToken) {
    if (!usedToken || usedToken !== accessToken) return
    if (replacing && replacing.token === usedToken) {
      // 비밀번호 변경이 이 토큰을 교체하는 중이다. 커밋 직후의 거절일 수 있으므로 결과가 정해질 때까지 보류한다.
      replacing.rejectedBy = 'self'
      return
    }
    endRejectedSession(true)
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getAccessToken: () => accessToken,
    /** 자동 재발급 가능 여부 (Web Locks 사용 가능·거부되지 않음, 차단 표식 저장소 사용 가능) */
    get supportsLocks() {
      return coordinationUnavailable() === null
    },
    initialize,
    login,
    completeExternalLogin,
    /** 503으로 끝난 외부 로그인이 다시 시도를 기다리는지 */
    isExternalLoginPending: () => externalRetry !== null,
    skipInitialRestore,
    refresh,
    logout,
    changePassword,
    withdraw,
    clearLocalSession,
    handleUnauthorized,
    dismissNotice: () => setState({ notice: null }),
    /**
     * 이 브라우저에서 로그인한 적이 있는지 (SCRUM-135). 화면 표시 판단에만 쓴다: 로그인 순번은 로그인 성공 때만 늘고 지우지 않는다.
     * 순번을 읽을 수 없으면 알 수 없으므로 있다고 본다. 토큰·계정 정보는 읽지 않는다.
     */
    hasLoginTrace: () => barrier.readLoginSeq() !== 0,
    dispose() {
      channel?.removeEventListener?.('message', onChannelMessage)
      channel?.close?.()
      listeners.clear()
    },
  }
}
