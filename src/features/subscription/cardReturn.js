/**
 * 카드 등록창에서 돌아온 뒤의 처리. 상태는 이 탭 메모리에만 둔다.
 *
 * 같은 authKey를 두 번 보내지 않는다:
 * - 돌아오면 sessionStorage의 시작 기록을 읽고 바로 지운다(새로고침·뒤로 가기에는 기록이 없다).
 * - 이 탭에서 본 authKey는 다시 받아도 무시하고, 보내기(submit)는 'ready'에서 한 번만 넘어간다.
 * 실패해도 다시 보내지 않는다. 다시 하려면 카드 등록부터 한다.
 */
import { reactive } from 'vue'
import { isApiError } from '../../api/ApiError.js'
import { takePendingCard, windowFailureText } from './cardRegistration.js'
import { MANAGE_PATH, PLUS_PATH } from './subscriptionContract.js'

const single = (value) => (typeof value === 'string' && value ? value : null)

export function cardReturnFailure(error) {
  if (!isApiError(error)) return 'unknown'
  switch (error.code) {
    case 'SUBSCRIPTION_PAYMENT_DECLINED':
      return 'declined'
    case 'SUBSCRIPTION_PAYMENT_UNAVAILABLE':
      return 'unavailable'
    case 'SUBSCRIPTION_ALREADY_EXISTS':
      return 'exists'
    case 'SUBSCRIPTION_TERMS_VERSION_MISMATCH':
      return 'terms'
    case 'SUBSCRIPTION_STATE_CONFLICT':
      return 'conflict'
    case 'SUBSCRIPTION_UNAVAILABLE':
      return 'off'
    case 'TOO_MANY_REQUESTS':
      // 결제사를 부르기 전에 거절되므로 청구되지 않았다.
      return 'limited'
    default:
      // 연결 끊김·시간 초과·알 수 없는 응답: 청구 여부를 단정하지 않는다.
      return 'unknown'
  }
}

/**
 * @param {{ api: { start: Function, changeCard: Function }, storage: () => Storage | null, onChanged?: (result: object | null) => void }} deps
 */
export function createCardReturnController({ api, storage, onChanged = () => {} }) {
  const state = reactive({ status: 'idle', flow: 'start', code: null })
  const seen = new Set()
  let captured = null // { authKey, record }
  let generation = 0

  const set = (status, flow = state.flow, code = null) => {
    Object.assign(state, { status, flow, code })
  }

  /** 주소의 값을 읽어 메모리로 옮긴다. 요청은 보내지 않는다. */
  function receive(outcome, query) {
    if (outcome === 'fail') {
      const record = takePendingCard(storage())
      const code = single(query.code)
      if (record || code) set('window-failed', record?.flow ?? 'start', code && /^[A-Z0-9_]{1,60}$/.test(code) ? code : null)
      else if (state.status === 'idle') set('stale')
      return
    }
    const authKey = single(query.authKey)
    if (!authKey || seen.has(authKey)) {
      if (state.status === 'idle') set('stale')
      return
    }
    seen.add(authKey)
    const record = takePendingCard(storage())
    if (!record) return set('stale', 'start')
    if (single(query.customerKey) !== record.customerKey) return set('mismatch', record.flow)
    captured = { authKey, record }
    set('ready', record.flow)
  }

  /** 로그인 상태에서 부른다. */
  async function submit() {
    if (state.status !== 'ready' || !captured) return
    const { authKey, record } = captured
    captured = null
    const mine = generation
    set('processing')
    try {
      const result =
        record.flow === 'change'
          ? await api.changeCard({ authKey })
          : await api.start({ authKey, termsVersion: record.termsVersion })
      if (mine !== generation) return
      set(record.flow === 'change' ? 'changed' : result.status === 'PENDING' ? 'pending' : 'done')
      onChanged(result)
    } catch (error) {
      if (mine !== generation) return
      set(cardReturnFailure(error))
      onChanged(null)
    }
  }

  /** 로그인 상태가 끝나면 이전 회원의 값을 버린다. */
  function reset() {
    generation += 1
    captured = null
    set('idle', 'start')
  }

  return { state, receive, submit, reset }
}

/** 복귀 화면의 문구와 다음 동작. */
export function cardReturnView({ status, flow, code }) {
  const change = flow === 'change'
  const manage = { to: MANAGE_PATH, label: '구독 관리로 가기' }
  const retry = change ? { to: MANAGE_PATH, label: '구독 관리에서 다시 시도' } : { to: PLUS_PATH, label: '다시 시도' }
  const view = (tone, badge, title, message, action = manage) => ({ tone, badge, title, message, action })
  switch (status) {
    case 'done':
      return view('primary', '완료', 'Agrimate 플러스를 시작했습니다', '오늘부터 AI를 더 많이 쓸 수 있습니다.')
    case 'changed':
      return view('primary', '완료', '카드를 변경했습니다', '지금 결제되지는 않고, 다음 결제부터 새 카드를 씁니다.')
    case 'pending':
      return view('accent', '확인 중', '결제를 확인하고 있습니다', '다시 결제하지 말고 잠시 뒤 구독 관리에서 확인해 주세요.')
    case 'declined':
      return change
        ? view('error', '거절', '카드가 거절됐습니다', '기존 카드를 그대로 사용합니다.', retry)
        : view('error', '거절', '결제가 거절됐습니다', '청구되지 않았습니다. 카드를 확인하고 카드 등록부터 다시 해 주세요.', retry)
    case 'unavailable':
      return view(
        'error',
        '일시 장애',
        '카드 등록을 확인하지 못했습니다',
        change ? '기존 카드를 그대로 사용합니다. 잠시 뒤 다시 시도해 주세요.' : '청구되지 않았습니다. 잠시 뒤 카드 등록부터 다시 해 주세요.',
        retry,
      )
    case 'exists':
      return view('accent', '구독 중', '이미 구독 중입니다', '구독 관리에서 상태를 확인해 주세요.')
    case 'terms':
      return view('accent', '조건 변경', '이용 조건이 바뀌었습니다', '새 조건을 확인하고 다시 동의해 주세요.', retry)
    case 'conflict':
      return view('accent', '상태 변경', '지금 상태에서는 할 수 없습니다', '구독 상태를 확인해 주세요.')
    case 'off':
      return view('error', '이용 불가', '지금은 이용할 수 없습니다', '잠시 뒤 다시 시도해 주세요.', retry)
    case 'limited':
      return view(
        'error',
        '요청 제한',
        '요청이 너무 많습니다',
        change ? '기존 카드를 그대로 사용합니다. 잠시 뒤 카드 등록부터 다시 해 주세요.' : '청구되지 않았습니다. 잠시 뒤 카드 등록부터 다시 해 주세요.',
        retry,
      )
    case 'unknown':
      return view('error', '확인 필요', '결과를 확인하지 못했습니다', '다시 시도하기 전에 구독 관리에서 상태를 확인해 주세요.')
    case 'window-failed':
      return view('accent', '등록 안 됨', '카드를 등록하지 못했습니다', windowFailureText(code), retry)
    case 'mismatch':
      return view('error', '확인 필요', '카드 등록 정보가 맞지 않습니다', '안전을 위해 요청을 보내지 않았습니다. 카드 등록부터 다시 해 주세요.', retry)
    case 'stale':
      return view('sand', '안내', '처리할 카드 등록이 없습니다', '이미 처리했을 수 있습니다. 구독 관리에서 상태를 확인해 주세요.')
    default:
      // ready·processing
      return view(
        'primary',
        '처리 중',
        change ? '카드를 바꾸고 있습니다' : '결제를 처리하고 있습니다',
        '이 화면을 닫거나 새로 고치지 말고 기다려 주세요. 1분 넘게 걸릴 수 있습니다.',
        null,
      )
  }
}
