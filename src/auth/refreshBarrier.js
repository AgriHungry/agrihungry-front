/** 회전 여부 불명확 표식의 localStorage 키. 값에 토큰·쿠키·계정·세션 식별자를 넣지 않는다. */
export const REFRESH_BARRIER_KEY = 'agrihungry-auth-refresh-barrier'
/**
 * 잠금 안의 로그인 순번(정수, 비밀 아님). session-started 알림에 함께 보내, 그 로그인 뒤의 쿠키로 이미 세션을 얻은 탭이
 * 늦게 도착한 알림 때문에 새 세션을 끝내지 않게 한다. 새 자격 증명을 만드는 비밀번호 변경(M-5) 성공에서도 올린다.
 */
export const LOGIN_SEQ_KEY = 'agrihungry-auth-login-seq'
/** 로그인 순번 중 비밀번호 변경으로만 이어진 구간 {"from":n,"to":m} (정수뿐, 비밀 아님). 알림 전의 탭이 같은 로그인인지 확인한다. */
export const PASSWORD_CHAIN_KEY = 'agrihungry-auth-password-chain'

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
