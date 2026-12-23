import assert from 'node:assert/strict'
import { createServer as createHttpServer } from 'node:http'
import { describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { createAiMock } from '../mock-server/aiMock.js'
import { createAiApi } from '../src/features/ai/aiApi.js'
import { createAiChatController } from '../src/features/ai/aiChatController.js'
import {
  PHOTO_MAX_BYTES,
  PHOTO_MESSAGE,
  aiErrorState,
  asRegionCode,
  buildChatMessages,
  checkCropName,
  checkPhotoFile,
  exampleQuestions,
  groupChecklist,
  isPriceRoute,
  isTestData,
  codePointCount,
  usageBlock,
} from '../src/features/ai/aiContract.js'
import { mockEnv } from '../src/mocks/mockTransport.js'

/** SCRUM-109 AI 농사 도우미의 로직. BE 계약은 agrihungry-back-spring origin/dev docs/ai 기준이다. */
const http = (status, code) => new ApiError({ kind: 'http', status, code, problem: true })
const turn = (i, size = 3) => ({ question: `질문${i}`, answer: 'a'.repeat(size) })

describe('AI-1 messages 자르기', () => {
  it('마지막은 이번 질문이고 role은 user·assistant가 번갈아 간다', () => {
    const messages = buildChatMessages([turn(1)], '지난주보다 올랐어?')
    assert.deepEqual(messages.map((m) => m.role), ['user', 'assistant', 'user'])
    assert.equal(messages.at(-1).content, '지난주보다 올랐어?')
  })
  it('20개를 넘으면 오래된 것부터 빼고 짝 잃은 답으로 시작하지 않는다', () => {
    const messages = buildChatMessages(Array.from({ length: 15 }, (_, i) => turn(i)), '이번')
    assert.equal(messages.length, 19)
    assert.equal(messages[0].role, 'user')
    assert.equal(messages[0].content, '질문6')
    assert.equal(messages.at(-1).content, '이번')
  })
  it('합 8,000자를 넘으면 오래된 대화부터 뺀다', () => {
    const messages = buildChatMessages([turn(1, 2000), turn(2, 2000), turn(3, 2000), turn(4, 2000), turn(5, 2000)], '이번')
    assert.ok(messages.reduce((sum, m) => sum + codePointCount(m.content), 0) <= 8000)
    assert.equal(messages[0].content, '질문3')
  })
  it('user 500자·assistant 2,000자는 코드 포인트로 자른다', () => {
    const messages = buildChatMessages([{ question: 'q', answer: '𠮷'.repeat(2500) }], '𠮷'.repeat(600))
    assert.equal(codePointCount(messages[1].content), 2000)
    assert.equal(codePointCount(messages[2].content), 500)
  })
  it('빈 답은 넣지 않는다', () => {
    assert.equal(buildChatMessages([{ question: 'q', answer: ' ' }], '이번').length, 1)
  })
})

describe('오류 → 화면 상태', () => {
  for (const [error, state] of [
    [http(401, 'AUTH_UNAUTHORIZED'), 'login'],
    [http(429, 'AI_QUOTA_EXCEEDED'), 'quota'],
    [http(503, 'AI_UNAVAILABLE'), 'unavailable'],
    [http(503, 'AUTH_STATE_UNAVAILABLE'), 'unavailable'],
    [http(504, 'AI_TIMEOUT'), 'timeout'],
    [http(504, null), 'timeout'],
    [new ApiError({ kind: 'network' }), 'timeout'],
    [new ApiError({ kind: 'parse', status: 200 }), 'unavailable'],
    [http(400, 'AI_CONFIRM_TOKEN_INVALID'), 'photo-retake'],
    [http(400, 'INVALID_IMAGE'), 'photo-file'],
    [http(413, 'IMAGE_TOO_LARGE'), 'photo-file'],
    [http(413, null), 'photo-file'],
    [http(400, 'INVALID_INPUT'), 'input'],
    [new Error('boom'), 'unavailable'],
  ]) {
    it(`${error.status ?? '-'} ${error.code ?? error.kind ?? error.message} → ${state}`, () => assert.equal(aiErrorState(error), state))
  }
  it('available false는 막고, 남은 0은 한도, 값을 모르면 막지 않는다', () => {
    assert.equal(usageBlock({ available: false, dailyLimit: 30, remaining: 30 }), 'unavailable')
    assert.equal(usageBlock({ available: true, dailyLimit: 30, remaining: 0 }), 'quota')
    assert.equal(usageBlock({ available: true, dailyLimit: 30, remaining: 1 }), null)
    assert.equal(usageBlock(null), null)
  })
})

describe('사진·작물 이름 검사', () => {
  it('JPEG·PNG, 10,000,000바이트까지 통과', () => {
    assert.equal(checkPhotoFile({ size: PHOTO_MAX_BYTES, type: 'image/jpeg' }), null)
    assert.equal(checkPhotoFile({ size: 1, type: 'IMAGE/PNG' }), null)
    assert.equal(checkPhotoFile({ size: 1, type: '', name: 'a.JPG' }), null)
  })
  it('그 밖은 BE 안내 문구', () => {
    for (const file of [
      { size: PHOTO_MAX_BYTES + 1, type: 'image/jpeg' },
      { size: 0, type: 'image/png' },
      { size: 1, type: 'image/webp' },
      { size: 1, type: 'image/heic', name: 'a.jpg' },
      { size: 1, type: '', name: 'a.heic' },
      undefined,
    ]) {
      assert.equal(checkPhotoFile(file), PHOTO_MESSAGE)
    }
    assert.equal(PHOTO_MESSAGE, 'JPEG, PNG 사진만 올릴 수 있어요. 10MB 이하로 올려 주세요.')
  })
  it('작물 이름: 1~30자, 글자 하나 이상, 허용 기호만', () => {
    for (const ok of ['양파', ' 사과 (후지) ', '무·배추-1', '가'.repeat(30)]) assert.equal(checkCropName(ok), null)
    for (const bad of ['', '   ', '123', '양파!', '가'.repeat(31), '<b>']) assert.ok(checkCropName(bad), bad)
  })
  it('regionCode는 숫자 1~10자리만', () => {
    assert.equal(asRegionCode('3211'), '3211')
    for (const bad of ['', 'abc', '12345678901', null, ['1']]) assert.equal(asRegionCode(bad), null)
  })
})

describe('표시 판단', () => {
  it('SYNTHETIC은 시험용, KAMIS로 확인되지 않아도 시험용', () => {
    assert.equal(isTestData({ source: 'SYNTHETIC' }), true)
    assert.equal(isTestData({ source: 'KAMIS' }), false)
    assert.equal(isTestData({}), true)
  })
  it('링크는 가격 화면 주소만', () => {
    assert.equal(isPriceRoute('/prices?region=3211&item=101'), true)
    for (const bad of ['//evil.example', 'https://evil.example', '/profile', '/prices/../profile', null]) assert.equal(isPriceRoute(bad), false)
  })
  it('예시 질문: 가격 화면에서 온 지역·품목, 아니면 기본', () => {
    assert.equal(exampleQuestions({ regionName: '청주', itemName: '사과' })[0], '청주 사과 소매가 알려줘')
    assert.deepEqual(exampleQuestions(null), ['춘천 양파 소매가 알려줘', '어떤 품목의 소매가를 알려 줄 수 있어?'])
    assert.equal(exampleQuestions({ regionName: '청주', itemName: '사과' })[1], '청주 사과값 지난주보다 올랐어?')
  })
  it('체크리스트는 보관·선별·포장 순서로 묶고 없는 분류는 뺀다', () => {
    const groups = groupChecklist([{ category: 'PACKING', text: 'p' }, { category: 'STORAGE', text: 's' }])
    assert.deepEqual(groups.map((g) => g.label), ['보관', '포장'])
  })
})

/* ---------- API ---------- */

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': status < 400 ? 'application/json' : 'application/problem+json' } })
const coachingBody = (extra) => ({ candidates: [], confirmToken: null, crop: null, checklist: [], marketNote: null, notice: '안내', ...extra })

describe('AI API', () => {
  const apiWith = (handler, options) => createAiApi(createHttpClient({ baseUrl: '/api/v1', env: mockEnv(handler) }), options)

  it('AI-2 두 단계의 multipart 필드: 확인 단계에는 image가 없고 regionCode를 다시 보낸다', async () => {
    const sent = []
    const api = apiWith(async (url, init) => {
      sent.push([url, [...init.body.keys()]])
      return json(200, coachingBody({ status: 'NOT_A_CROP' }))
    })
    await api.coachPhoto(new Blob(['x'], { type: 'image/png' }), { regionCode: '3211' })
    await api.confirmCrop({ confirmToken: 't', crop: '양파', regionCode: '3211' })
    await api.coachPhoto(new Blob(['x']), { regionCode: null })
    assert.deepEqual(sent.map(([url]) => url), Array(3).fill('/api/v1/ai/crop-coaching'))
    assert.deepEqual(sent.map(([, keys]) => keys), [['image', 'regionCode'], ['confirmToken', 'crop', 'regionCode'], ['image']])
  })
  it('FE 제한 시간(서버 45초보다 긴 60초)을 넘기면 시간 초과 상태가 된다', async () => {
    const { AI_TIMEOUT_MS } = await import('../src/features/ai/aiApi.js')
    assert.ok(AI_TIMEOUT_MS > 45_000)
    const hang = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))
    const error = await apiWith(hang, { timeoutMs: 5 }).chat([{ role: 'user', content: 'q' }]).catch((e) => e)
    assert.equal(aiErrorState(error), 'timeout')
  })
  it('호출자의 취소는 AbortError', async () => {
    const hang = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))
    const controller = new AbortController()
    const pending = apiWith(hang).chat([{ role: 'user', content: 'q' }], { signal: controller.signal })
    controller.abort()
    await assert.rejects(pending, { name: 'AbortError' })
  })
  it('계약과 다른 응답(HTML 200, 토큰 없는 확인 요청)은 성공으로 보지 않는다', async () => {
    const html = apiWith(async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }))
    await assert.rejects(html.usage(), { kind: 'parse' })
    const noToken = apiWith(async () => json(200, coachingBody({ status: 'NEEDS_CONFIRMATION' })))
    await assert.rejects(noToken.coachPhoto(new Blob(['x'])), { kind: 'parse' })
  })
})

/* ---------- 대화 흐름 ---------- */

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
const photo = { size: 10, type: 'image/jpeg', name: 'a.jpg' }
const usageBody = { chat: { available: true, dailyLimit: 30, remaining: 29 }, photo: { available: true, dailyLimit: 10, remaining: 9 } }

function harness(handlers = {}) {
  const calls = []
  const urls = { created: [], revoked: [] }
  const api = {}
  for (const name of ['chat', 'coachPhoto', 'confirmCrop', 'usage']) {
    api[name] = (...args) => {
      calls.push([name, ...args])
      const next = handlers[name]?.shift?.() ?? handlers[name]
      if (typeof next === 'function') return next(...args)
      if (next instanceof Error) return Promise.reject(next)
      return Promise.resolve(next ?? (name === 'usage' ? usageBody : { answer: '답', evidence: [], links: [] }))
    }
  }
  const chat = createAiChatController({
    api,
    createObjectURL: () => (urls.created.push(`blob:${urls.created.length}`), urls.created.at(-1)),
    revokeObjectURL: (url) => urls.revoked.push(url),
  })
  return { chat, calls, urls, of: (name) => calls.filter((c) => c[0] === name) }
}
const needsConfirm = coachingBody({ status: 'NEEDS_CONFIRMATION', confirmToken: 'tok', candidates: [{ name: '양파', supportedItemId: 101 }] })
const coached = coachingBody({ status: 'COACHED', crop: '양파', priceSupported: true })

describe('대화 흐름', () => {
  it('요청 중에는 다시 보내지 않고, 요청 뒤 AI-3을 다시 읽는다', async () => {
    let release
    const h = harness({ chat: () => new Promise((resolve) => (release = resolve)) })
    assert.equal(h.chat.ask('춘천 양파'), true)
    assert.equal(h.chat.ask('한 번 더'), false)
    assert.equal(h.chat.uploadPhoto(photo), false)
    assert.equal(h.of('chat').length, 1)
    release({ answer: '답', evidence: [], links: [] })
    await settle()
    assert.equal(h.of('usage').length, 1)
    assert.equal(h.chat.state.busy, false)
    assert.match(h.chat.state.announcement, /답변이 도착했어요\. 답/)
  })
  it('사진 코칭과 실패한 질문은 AI-1 messages에 넣지 않는다', async () => {
    const h = harness({ coachPhoto: coached, chat: [{ answer: '첫 답', evidence: [], links: [] }, http(503, 'AI_UNAVAILABLE'), { answer: '셋', evidence: [], links: [] }] })
    for (const step of [() => h.chat.ask('하나'), () => h.chat.uploadPhoto(photo), () => h.chat.ask('둘'), () => h.chat.ask('셋')]) {
      step()
      await settle()
    }
    assert.deepEqual(h.of('chat').at(-1)[1].map((m) => m.content), ['하나', '첫 답', '셋'])
  })
  it('다시 보내기는 실패한 카드를 치우고 같은 질문을 보낸다', async () => {
    const h = harness({ chat: [http(504, 'AI_TIMEOUT'), { answer: '답', evidence: [], links: [] }] })
    h.chat.ask('같은 질문')
    await settle()
    assert.equal(h.chat.state.entries[0].failure, 'timeout')
    h.chat.retryQuestion(h.chat.state.entries[0].id)
    await settle()
    assert.equal(h.chat.state.entries.length, 1)
    assert.equal(h.chat.state.entries[0].status, 'done')
  })
  it('한도·꺼짐이면 보내지 않는다', async () => {
    const h = harness({ usage: { chat: { available: true, dailyLimit: 30, remaining: 0 }, photo: { available: false, dailyLimit: 10, remaining: 10 } } })
    await h.chat.refreshUsage()
    assert.equal(h.chat.ask('q'), false)
    assert.equal(h.chat.uploadPhoto(photo), false)
    assert.deepEqual(h.calls.map((c) => c[0]), ['usage'])
  })
  it('걸러진 사진은 보내지 않고 M8 카드를 남긴다', () => {
    const h = harness()
    assert.equal(h.chat.uploadPhoto({ size: 1, type: 'image/gif' }), false)
    assert.deepEqual(h.chat.state.entries.map((e) => e.type), ['file'])
    assert.equal(h.of('coachPhoto').length, 0)
    assert.equal(h.urls.created.length, 0)
  })
  it('확인 단계: 후보 → 토큰·작물·지역으로 확인 → 코칭. 남은 사진 0이어도 할 수 있다', async () => {
    const h = harness({
      coachPhoto: needsConfirm,
      confirmCrop: coached,
      usage: { chat: usageBody.chat, photo: { available: true, dailyLimit: 10, remaining: 0 } },
    })
    h.chat.uploadPhoto(photo, { regionCode: '3211' })
    await settle()
    const [entry] = h.chat.state.entries
    assert.equal(entry.status, 'candidates')
    assert.equal(entry.previewUrl, 'blob:0')
    assert.equal(h.chat.confirmCrop(entry.id, '!!'), false)
    assert.equal(h.chat.confirmCrop(entry.id, '양파'), true)
    await settle()
    assert.deepEqual(h.of('confirmCrop')[0][1], { confirmToken: 'tok', crop: '양파', regionCode: '3211' })
    assert.equal(entry.status, 'coached')
    assert.equal(entry.confirmToken, null)
  })
  it('확인 단계의 일시 장애는 후보를 남겨 같은 토큰으로 다시 보내고, 토큰 무효면 사진부터', async () => {
    const h = harness({ coachPhoto: needsConfirm, confirmCrop: [http(504, 'AI_TIMEOUT'), http(400, 'AI_CONFIRM_TOKEN_INVALID')] })
    h.chat.uploadPhoto(photo)
    await settle()
    const [entry] = h.chat.state.entries
    h.chat.confirmCrop(entry.id, '양파')
    await settle()
    assert.deepEqual([entry.status, entry.failure, entry.confirmToken], ['candidates', 'timeout', 'tok'])
    h.chat.confirmCrop(entry.id, '양파')
    await settle()
    assert.deepEqual([entry.status, entry.failure, entry.confirmToken], ['error', 'photo-retake', null])
    assert.equal(h.chat.confirmCrop(entry.id, '양파'), false)
  })
  it('사진 단계의 시간 초과는 같은 파일을 다시 보낼 수 있다', async () => {
    const h = harness({ coachPhoto: [http(504, 'AI_TIMEOUT'), coached] })
    h.chat.uploadPhoto(photo)
    await settle()
    assert.equal(h.chat.retryPhoto(h.chat.state.entries[0].id), true)
    await settle()
    assert.equal(h.of('coachPhoto')[1][1], photo)
    assert.deepEqual(h.chat.state.entries.map((e) => e.status), ['coached'])
  })
  it('미리보기 object URL은 하나만 남기고 새 사진·reset에서 해제한다', async () => {
    const h = harness({ coachPhoto: [coached, coached] })
    h.chat.uploadPhoto(photo)
    await settle()
    h.chat.uploadPhoto(photo)
    await settle()
    assert.deepEqual(h.urls.revoked, ['blob:0'])
    h.chat.reset()
    assert.deepEqual(h.urls.revoked, ['blob:0', 'blob:1'])
    assert.equal(h.chat.state.entries.length, 0)
  })
  it('취소한 요청의 늦은 답은 반영하지 않는다', async () => {
    let release
    const h = harness({ chat: () => new Promise((resolve) => (release = resolve)) })
    h.chat.ask('q')
    h.chat.cancel()
    release({ answer: '늦은 답', evidence: [], links: [] })
    await settle()
    assert.equal(h.chat.state.entries[0].status, 'cancelled')
    assert.equal(h.chat.state.entries[0].result, null)
  })
  it('reset(로그인 종료) 뒤에 온 답은 버린다', async () => {
    let release
    const h = harness({ chat: () => new Promise((resolve) => (release = resolve)) })
    h.chat.ask('q')
    h.chat.reset()
    release({ answer: '이전 계정의 답', evidence: [], links: [] })
    await settle()
    assert.equal(h.chat.state.entries.length, 0)
    assert.equal(h.chat.state.busy, false)
    assert.equal(h.of('usage').length, 0)
  })
})

/* ---------- 개발 mock ---------- */

describe('개발 AI mock (AI-1·2·3)', () => {
  async function withMock(run) {
    const mock = createAiMock({ delayMs: 0, authenticate: (req) => (req.headers.authorization ? { memberId: 1 } : { code: 'AUTH_UNAUTHORIZED' }) })
    const server = createHttpServer((req, res) => mock.handle(req, res, () => ((res.statusCode = 404), res.end())))
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`
    try {
      await run({
        mock,
        api: createAiApi(createHttpClient({ baseUrl, headers: { Authorization: 'Bearer t' } })),
        anonymous: createAiApi(createHttpClient({ baseUrl })),
      })
    } finally {
      server.closeAllConnections()
      server.close()
    }
  }
  const image = () => new Blob(['x'], { type: 'image/jpeg' })
  const ask = (api) => api.chat([{ role: 'user', content: '춘천 양파' }])
  const state = (promise) => promise.then(() => 'ok', aiErrorState)

  it('상태별 응답이 FE의 응답 검사를 통과하고 화면 상태로 풀린다', () =>
    withMock(async ({ mock, api, anonymous }) => {
      assert.equal(await state(ask(anonymous)), 'login')
      assert.equal((await ask(api)).evidence[0].source, 'KAMIS')
      assert.equal((await api.usage()).chat.remaining, 29)
      const first = await api.coachPhoto(image(), { regionCode: '3211' })
      assert.equal(first.status, 'NEEDS_CONFIRMATION')
      const done = await api.confirmCrop({ confirmToken: first.confirmToken, crop: '양파' })
      assert.deepEqual([done.status, done.priceSupported], ['COACHED', true])
      assert.equal((await api.usage()).photo.remaining, 9) // 확인 단계는 횟수를 쓰지 않는다
      mock.setScenario('coached-unsupported')
      assert.equal((await api.coachPhoto(image())).marketNote, null)
      mock.setScenario('not-crop')
      assert.equal((await api.coachPhoto(image())).status, 'NOT_A_CROP')
      mock.setScenario('synthetic')
      assert.equal(isTestData((await ask(api)).evidence[0]), true)
      mock.setScenario('compare')
      assert.equal((await ask(api)).evidence.length, 3)
      for (const [scenario, expected] of [['quota', 'quota'], ['unavailable', 'unavailable'], ['timeout', 'timeout']]) {
        mock.setScenario(scenario)
        assert.equal(await state(ask(api)), expected)
        assert.equal(await state(api.coachPhoto(image())), expected)
      }
      mock.setScenario('token-invalid')
      assert.equal(await state(api.confirmCrop({ confirmToken: 'mock-confirm-token', crop: '양파' })), 'photo-retake')
      mock.setScenario('off')
      assert.equal(usageBlock((await api.usage()).chat), 'unavailable')
    }))
})
