// 개발 전용 AI 도우미 mock 서버 (SCRUM-109, AI-1·AI-2·AI-3). Node 미들웨어로 Vite 개발 서버에만 연결한다(viteAuthMockPlugin).
// - src/ 밖에 두어 브라우저 번들에 들어가지 않는다. 회원 확인은 인증 mock의 Bearer 확인을 그대로 쓴다.
// - BE docs/ai의 응답 형태를 흉내 낼 뿐이며 실제 BE·GMS를 부르지 않는다. 가격·날짜·글은 화면 확인용 임의 값이다.
// - 사진 내용은 읽거나 저장하지 않는다(어떤 파일을 올려도 고른 상태의 답을 준다).
export const AI_MOCK_MARKER = 'AGRIHUNGRY_DEV_MOCK_AI'
export const AI_CONTROL_PATH = '/__mock-ai'

export const AI_SCENARIOS = Object.freeze([
  { id: 'normal', label: '정상 (사진: 후보 고르기)' },
  { id: 'coached', label: '사진: 지원 품목 코칭' },
  { id: 'coached-unsupported', label: '사진: 미지원 작물 코칭' },
  { id: 'not-crop', label: '사진: 작물 아님' },
  { id: 'synthetic', label: '시험용 자료 근거' },
  { id: 'compare', label: '질문: 지역 비교 근거' },
  { id: 'slow', label: '느린 응답 (20초)' },
  { id: 'quota', label: '429 하루 한도' },
  { id: 'unavailable', label: '503 잠시 쓸 수 없음' },
  { id: 'timeout', label: '504 응답 시간 초과' },
  { id: 'token-invalid', label: '확인 토큰 무효' },
  { id: 'off', label: '기능 꺼짐 (available false)' },
])

const PROBLEMS = {
  INVALID_INPUT: [400, 'Bad Request'],
  INVALID_IMAGE: [400, 'Bad Request'],
  AI_CONFIRM_TOKEN_INVALID: [400, 'Bad Request'],
  AUTH_UNAUTHORIZED: [401, 'Unauthorized'],
  AUTH_TOKEN_EXPIRED: [401, 'Unauthorized'],
  IMAGE_TOO_LARGE: [413, 'Payload Too Large'],
  AI_QUOTA_EXCEEDED: [429, 'Too Many Requests'],
  AI_UNAVAILABLE: [503, 'Service Unavailable'],
  AI_TIMEOUT: [504, 'Gateway Timeout'],
}
const LIMITS = { 'price-chat': 30, 'crop-coaching': 10 }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const ITEM_ID = 3 // 가격 화면 mock(priceMockServer)의 양파: 차트 링크가 같은 품목을 연다
const KAMIS = { source: 'KAMIS', priceTypeLabel: 'KAMIS 소매가' }
const SYNTHETIC = { source: 'SYNTHETIC', priceTypeLabel: '시험용 합성 자료(실제 가격 아님)' }
function evidence(regionCode, regionName, price, basePrice, origin = KAMIS) {
  return {
    itemId: ITEM_ID,
    itemName: '양파',
    regionCode,
    regionName,
    basis: basePrice === null ? '2026-12-07 최신 관측' : '2026-12-07 관측과 2026-11-30 관측 비교(7일 전 이전의 가장 가까운 관측)',
    observedAt: '2026-12-07',
    priceType: 'RETAIL',
    ...origin,
    price,
    unit: '1kg',
    basePrice,
    baseObservedAt: basePrice === null ? null : '2026-11-30',
    change: basePrice === null ? null : price - basePrice,
  }
}
const link = (regionCode, regionName) => ({ label: `${regionName} 양파 가격 차트 보기`, route: `/prices?region=${regionCode}&item=${ITEM_ID}` })

function chatAnswer(scenario) {
  if (scenario === 'compare') {
    return {
      answer: '12월 7일 양파 1kg 소매가는 청주가 가장 높고 전주가 가장 낮았어요.',
      evidence: [evidence('3311', '청주', 2600, null), evidence('3211', '춘천', 2300, null), evidence('3511', '전주', 2100, null)],
      links: [link('3311', '청주'), link('3511', '전주')],
    }
  }
  return {
    answer: '춘천 양파 1kg은 12월 7일에 2,300원이었어요. 11월 30일보다 300원 올랐어요.',
    evidence: [evidence('3211', '춘천', 2300, 2000, scenario === 'synthetic' ? SYNTHETIC : KAMIS)],
    links: [link('3211', '춘천')],
  }
}

const NOTICE = {
  supported: 'AI가 만든 일반 정보예요. 사진만으로 품질(상처·숙도 등)은 판정하지 않아요.',
  unsupported: 'AI가 만든 일반 정보이며 이 작물의 시세는 아직 제공하지 않아요. 사진만으로 품질(상처·숙도 등)은 판정하지 않아요.',
  confirm: '어떤 작물인지 확신이 낮아요. 맞는 작물을 골라 주세요. 사진만으로 품질(상처·숙도 등)은 판정하지 않아요.',
  notCrop: '작물을 찾지 못했어요. 작물이 잘 보이는 사진으로 다시 올려 주세요.',
}
const EMPTY = { candidates: [], confirmToken: null, crop: null, supportedItemId: null, priceSupported: false, checklist: [], marketNote: null, aiGenerated: true }

function coached(crop, scenario) {
  const supported = crop === '양파'
  return {
    ...EMPTY,
    status: 'COACHED',
    crop,
    supportedItemId: supported ? ITEM_ID : null,
    priceSupported: supported,
    checklist: [
      { category: 'STORAGE', text: '서늘하고 바람이 통하는 곳에 둬요.' },
      { category: 'SORTING', text: '상처가 보이는 것은 따로 담아요.' },
      { category: 'PACKING', text: '눌리지 않게 담아요.' },
    ],
    marketNote: supported
      ? {
          text: '춘천 양파 1kg 소매가는 12월 7일에 2,300원이었어요. 시장 변화를 살펴볼 때 참고해 주세요. 소매가라서 농가가 받는 값과는 달라요.',
          evidence: [evidence('3211', '춘천', 2300, 2000, scenario === 'synthetic' ? SYNTHETIC : KAMIS)],
          links: [link('3211', '춘천')],
        }
      : null,
    notice: supported ? NOTICE.supported : NOTICE.unsupported,
  }
}

function photoAnswer(scenario) {
  if (scenario === 'not-crop') return { ...EMPTY, status: 'NOT_A_CROP', notice: NOTICE.notCrop }
  if (scenario === 'coached' || scenario === 'synthetic') return coached('양파', scenario)
  if (scenario === 'coached-unsupported') return coached('마늘', scenario)
  return {
    ...EMPTY,
    status: 'NEEDS_CONFIRMATION',
    candidates: [
      { name: '양파', confidence: 'MEDIUM', supportedItemId: ITEM_ID },
      { name: '마늘', confidence: 'LOW', supportedItemId: null },
    ],
    confirmToken: 'mock-confirm-token',
    notice: NOTICE.confirm,
  }
}

/**
 * @param {{ basePath?: string, authenticate: (req: any) => ({ memberId: number } | { code: string }),
 *   delayMs?: number, slowDelayMs?: number, limitsOf?: (memberId: number) => ({ 'price-chat': number, 'crop-coaching': number }) }} options
 */
export function createAiMock(options) {
  const basePath = new URL(options.basePath ?? '/api/v1', 'http://mock.invalid').pathname.replace(/\/+$/, '')
  const { authenticate, delayMs = 600, slowDelayMs = 20_000, limitsOf = () => LIMITS } = options
  let scenario = 'normal'
  const used = new Map() // `${memberId}:${profile}` → 쓴 횟수

  function setScenario(id) {
    if (!AI_SCENARIOS.some((s) => s.id === id)) return false
    scenario = id
    used.clear()
    return true
  }
  const remaining = (memberId, profile) =>
    scenario === 'quota' ? 0 : Math.max(0, limitsOf(memberId)[profile] - (used.get(`${memberId}:${profile}`) ?? 0))
  const spend = (memberId, profile) => used.set(`${memberId}:${profile}`, (used.get(`${memberId}:${profile}`) ?? 0) + 1)

  function send(res, status, body, contentType = 'application/json') {
    res.statusCode = status
    res.setHeader('Content-Type', contentType)
    res.setHeader('Cache-Control', 'private, no-store')
    res.end(JSON.stringify(body))
  }
  function problem(res, code, instance) {
    const [status, title] = PROBLEMS[code]
    send(res, status, { type: 'about:blank', title, status, detail: 'mock-internal: ai', instance, code }, 'application/problem+json')
  }
  async function readBody(req) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 20_000_000) return null
      chunks.push(chunk)
    }
    return Buffer.concat(chunks)
  }
  /** multipart의 글 필드 값 (파일 내용은 보지 않는다) */
  const field = (text, name) => new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(text)?.[1] ?? null

  async function handle(req, res, next) {
    const url = new URL(req.url ?? '/', 'http://mock.invalid')
    const { pathname } = url
    const method = (req.method ?? 'GET').toUpperCase()

    if (pathname.startsWith(`${AI_CONTROL_PATH}/`)) {
      const state = () => send(res, 200, { marker: AI_MOCK_MARKER, scenario, scenarios: AI_SCENARIOS })
      if (method === 'GET' && pathname === `${AI_CONTROL_PATH}/state`) return state()
      if (method === 'POST' && pathname === `${AI_CONTROL_PATH}/control`) {
        // 다른 사이트의 단순 POST로 mock 상태를 바꾸지 못하게 JSON·같은 Origin만 허용한다.
        const origin = req.headers.origin
        let sameOrigin = !origin
        try {
          sameOrigin ||= new URL(origin).host === req.headers.host
        } catch {
          sameOrigin = false
        }
        if (!sameOrigin || !/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return send(res, 403, { error: 'forbidden' })
        let body = null
        try {
          body = JSON.parse(String(await readBody(req)))
        } catch {
          // 아래에서 400
        }
        return setScenario(body?.scenario) ? state() : send(res, 400, { error: 'unknown scenario' })
      }
      return send(res, 404, { error: 'not found' })
    }

    const path = pathname.startsWith(`${basePath}/ai/`) ? pathname.slice(basePath.length) : null
    const kind =
      method === 'GET' && path === '/ai/usage' ? 'usage' : method === 'POST' && path === '/ai/chat' ? 'chat' : method === 'POST' && path === '/ai/crop-coaching' ? 'coaching' : null
    if (!kind) return next?.()

    const auth = authenticate(req)
    if (auth.code) return problem(res, auth.code, pathname)
    const { memberId } = auth

    if (kind === 'usage') {
      const profile = (name) => ({ available: scenario !== 'off', dailyLimit: limitsOf(memberId)[name], remaining: remaining(memberId, name) })
      return send(res, 200, { profiles: { 'crop-coaching': profile('crop-coaching'), 'price-chat': profile('price-chat') } })
    }

    const body = await readBody(req)
    if (body === null) return problem(res, 'IMAGE_TOO_LARGE', pathname)
    const text = body.toString('utf8')
    const confirm = kind === 'coaching' ? field(text, 'confirmToken') : null
    await sleep(scenario === 'slow' ? slowDelayMs : delayMs)
    if (res.destroyed || res.writableEnded) return

    const profile = kind === 'chat' ? 'price-chat' : 'crop-coaching'
    if (scenario === 'off' || scenario === 'unavailable') return problem(res, 'AI_UNAVAILABLE', pathname)
    if (confirm === null && (scenario === 'quota' || remaining(memberId, profile) === 0)) return problem(res, 'AI_QUOTA_EXCEEDED', pathname)
    if (scenario === 'timeout') return problem(res, 'AI_TIMEOUT', pathname)

    if (kind === 'chat') {
      let messages = null
      try {
        messages = JSON.parse(text).messages
      } catch {
        // 아래에서 400
      }
      if (!Array.isArray(messages) || messages.length < 1 || messages.length > 20 || messages.at(-1)?.role !== 'user') {
        return problem(res, 'INVALID_INPUT', pathname)
      }
      spend(memberId, profile)
      return send(res, 200, chatAnswer(scenario))
    }

    if (confirm !== null) {
      if (scenario === 'token-invalid' || confirm !== 'mock-confirm-token') return problem(res, 'AI_CONFIRM_TOKEN_INVALID', pathname)
      const crop = field(text, 'crop')
      return crop ? send(res, 200, coached(crop, scenario)) : problem(res, 'INVALID_INPUT', pathname)
    }
    if (!text.includes('name="image"')) return problem(res, 'INVALID_IMAGE', pathname)
    spend(memberId, profile)
    return send(res, 200, photoAnswer(scenario))
  }

  return { handle, setScenario, marker: AI_MOCK_MARKER }
}
