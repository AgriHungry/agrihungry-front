// SCRUM-35: 좋아요 토글 결과 반영, 기기 공유, 언급 후보 삽입 위치, 저장 중 폼 종료 때의 임시 업로드 취소.
// 화면 컴포넌트가 아니라 컴포넌트가 호출하는 함수만 가짜 API로 확인한다.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import { createAttachmentManager } from '../src/features/images/attachmentManager.js'
import {
  applyLikeOutcome,
  createLikeController,
  requestLikeToggle,
  shareToDevice,
} from '../src/features/posts/reactionActions.js'
import { applyMention, buildCommentBody, insertMention, mentionQueryAt } from '../src/features/posts/reactionContract.js'

const problem = (status, code) => new ApiError({ kind: 'http', status, code, problem: true })
const POST = Object.freeze({ postId: 1, isLiked: false, likeCount: 2, commentCount: 0 })

describe('좋아요 토글 결과', () => {
  const api = {
    like: async (postId) => ({ postId, isLiked: true, likeCount: 7 }),
    unlike: async () => {},
  }

  it('P-7은 서버 개수, P-8은 1 줄인 개수', async () => {
    const liked = await requestLikeToggle(api, POST)
    assert.deepEqual(applyLikeOutcome(POST, liked), { ...POST, isLiked: true, likeCount: 7 })
    const unliked = await requestLikeToggle(api, { ...POST, isLiked: true })
    assert.deepEqual(applyLikeOutcome({ ...POST, isLiked: true }, unliked), { ...POST, isLiked: false, likeCount: 1 })
  })

  it('응답 전에 다른 글로 이동하면 그 글을 덮어쓰지 않는다', async () => {
    const other = { postId: 2, isLiked: false, likeCount: 0, commentCount: 4 }
    assert.equal(applyLikeOutcome(other, await requestLikeToggle(api, POST)), other)
    assert.equal(applyLikeOutcome(null, await requestLikeToggle(api, POST)), null)
  })

  it('같은 글에서 그 사이 바뀐 댓글 수는 유지한다', async () => {
    const outcome = await requestLikeToggle(api, POST)
    assert.equal(applyLikeOutcome({ ...POST, commentCount: 1 }, outcome).commentCount, 1)
  })

  it('409 ALREADY_LIKED·404 LIKE_NOT_FOUND는 상태만 맞추고, 그 밖의 오류는 전달', async () => {
    const failing = (error) => ({ like: async () => Promise.reject(error), unlike: async () => Promise.reject(error) })
    const already = await requestLikeToggle(failing(problem(409, 'ALREADY_LIKED')), POST)
    assert.deepEqual([already.patch, already.error], [{ isLiked: true }, null])
    const missing = await requestLikeToggle(failing(problem(404, 'LIKE_NOT_FOUND')), { ...POST, isLiked: true })
    assert.deepEqual([missing.patch, missing.error], [{ isLiked: false }, null])
    const gone = problem(404, 'POST_NOT_FOUND')
    const failed = await requestLikeToggle(failing(gone), POST)
    assert.equal(failed.error, gone)
    assert.equal(applyLikeOutcome(POST, failed), POST)
  })
})

describe('좋아요 요청 세대 (글 이동·다시 조회)', () => {
  const first = Object.freeze({ postId: 1, isLiked: false, likeCount: 2 })
  const second = Object.freeze({ postId: 2, isLiked: false, likeCount: 9 })

  function setup() {
    const requests = []
    const api = {
      like: (postId) =>
        new Promise((resolve, reject) => {
          requests.push({ postId, resolve: (likeCount) => resolve({ postId, isLiked: true, likeCount }), reject })
        }),
      unlike: async () => {},
    }
    let post = first
    const likes = createLikeController({
      state: { pending: false, message: '', error: null },
      getPost: () => post,
      setPost: (next) => (post = next),
    })
    /** 화면의 이동·다시 조회: reset() 뒤 새 글 */
    const show = (next) => {
      likes.reset()
      post = next
    }
    return { api, likes, requests, show, post: () => post }
  }

  it('같은 글에서 응답 대기 중 두 번 눌러도 요청은 하나', async () => {
    const { api, likes, requests, post } = setup()
    const running = likes.toggle(api)
    await likes.toggle(api)
    assert.equal(requests.length, 1)
    requests[0].resolve(3)
    await running
    assert.deepEqual([post().isLiked, post().likeCount, likes.state.pending], [true, 3, false])
  })

  it('1번 글 대기 중 2번 글로 이동하면 바로 누를 수 있고, 1번의 늦은 응답은 2번 상태를 바꾸지 않는다', async () => {
    const { api, likes, requests, show, post } = setup()
    const old = likes.toggle(api)
    show(second)
    assert.equal(likes.state.pending, false)
    const current = likes.toggle(api)
    assert.deepEqual(requests.map((r) => r.postId), [1, 2])
    requests[0].resolve(3)
    await old
    assert.deepEqual([post(), likes.state.pending, likes.state.message], [second, true, ''], '2번 요청은 계속 대기')
    requests[1].resolve(10)
    await current
    assert.deepEqual([post().postId, post().likeCount, likes.state.pending], [2, 10, false])
  })

  it('늦은 오류도 이후 화면에 표시하지 않는다', async () => {
    const { api, likes, requests, show, post } = setup()
    const old = likes.toggle(api)
    show(second)
    requests[0].reject(problem(404, 'POST_NOT_FOUND'))
    await old
    assert.deepEqual([post(), likes.state.error, likes.state.pending], [second, null, false])
  })

  it('다른 글을 거쳐 같은 글로 돌아와도 이전 세대의 응답은 새로 읽은 값을 덮지 않는다', async () => {
    const { api, likes, requests, show, post } = setup()
    const old = likes.toggle(api)
    show(second)
    const reloaded = { ...first, likeCount: 20 }
    show(reloaded)
    requests[0].resolve(3)
    await old
    assert.equal(post(), reloaded)
  })
})

describe('언급 토큰 경계 (mentionMemberIds)', () => {
  const KIM = { memberId: 1, nickname: '김' }
  const KIMCHI = { memberId: 2, nickname: '김치' }
  const KIMCHIMAN = { memberId: 3, nickname: '김치맨' }
  const FARMER = { memberId: 4, nickname: '청양댁' }
  const ids = (content, selected) => buildCommentBody(content, selected).mentionMemberIds ?? []

  it('선택한 @김을 @김치로 고치면 김의 ID를 보내지 않는다', () => {
    for (const text of ['@김치', '@김치 안녕', '@김치님', '@김수 ', '@김2', '@김a', '@김치은행']) {
      assert.deepEqual(ids(text, [KIM]), [], text)
    }
  })

  it('자동 삽입한 `@닉네임 ` 뒤 공백, 문장부호, 조사·호칭은 보존', () => {
    const inserted = applyMention('@김', { start: 0, prefix: '김' }, 2, '김').text
    assert.deepEqual(ids(inserted, [KIM]), [1])
    for (const text of ['@김', '@김\n다음', '@김, 안녕', '(@김)', '@김ㅋㅋ', '@김😀', '@김이 말한', '@김은', '@김에게', '@김님', '@김님께서도', '@김씨한테는', '@김님들']) {
      assert.deepEqual(ids(text, [KIM]), [1], text)
    }
    assert.deepEqual(ids('@청양댁님은 어떤 방법을 쓰셨나요?', [FARMER]), [4])
    assert.deepEqual(ids('@청양댁의 글', [FARMER]), [4])
  })

  it('겹치는 한글 닉네임은 본문에 있는 토큰의 회원만', () => {
    const all = [KIM, KIMCHI, KIMCHIMAN]
    assert.deepEqual(ids('@김치 ', all), [2])
    assert.deepEqual(ids('@김치맨 ', all), [3])
    assert.deepEqual(ids('@김치님은', all), [2])
    assert.deepEqual(ids('@김치맨에게 @김 ', all), [1, 3])
    assert.deepEqual(ids('@김치 @김치맨 @김님', all), [1, 2, 3])
    assert.deepEqual(ids('@김치찌개', all), [])
  })

  it('조사와 같은 글자로 끝나는 긴 닉네임이 선택돼 있으면 긴 쪽만', () => {
    const KIMDO = { memberId: 5, nickname: '김도' }
    assert.deepEqual(ids('@김도 ', [KIM, KIMDO]), [5])
  })
})

describe('기기 공유', () => {
  const data = { title: '글', url: 'https://agri.example/board/posts/1' }

  it('제목·주소를 넘기고, 닫기(AbortError)와 실패를 구분', async () => {
    let sent
    assert.equal(await shareToDevice(async (d) => (sent = d), data), 'shared')
    assert.deepEqual(sent, data)
    const reject = (name) => async () => Promise.reject(new DOMException('x', name))
    assert.equal(await shareToDevice(reject('AbortError'), data), 'cancelled')
    assert.equal(await shareToDevice(reject('NotAllowedError'), data), 'failed')
  })
})

describe('언급 후보 삽입 위치', () => {
  it('검색한 접두어 자리만 바꾸고 뒤 본문은 유지', () => {
    const text = '@농부 님 안녕'
    const query = mentionQueryAt(text, 3)
    assert.deepEqual(insertMention(text, query, '농부김씨'), { text: '@농부김씨  님 안녕', caret: 6 })
  })

  it('그 자리가 바뀌었으면 삽입하지 않는다', () => {
    const query = mentionQueryAt('안녕 @농부', 6)
    assert.equal(insertMention('앞에 추가 안녕 @농부', query, '농부김씨'), null)
    assert.equal(insertMention('안녕', query, '농부김씨'), null)
  })
})

describe('저장 중 폼 종료', () => {
  async function uploaded() {
    const cancelled = []
    let id = 0
    const manager = createAttachmentManager({
      api: {
        upload: async () => ({ imageId: (id += 1), url: 'x', expiresAt: '2026-12-04T00:00:00+09:00' }),
        preview: async () => new Blob(['x'], { type: 'image/png' }),
        cancel: async (imageId) => void cancelled.push(imageId),
      },
      createObjectURL: () => 'blob:test',
      revokeObjectURL: () => {},
    })
    await manager.add([new File(['x'], 'a.png', { type: 'image/png' })])
    return { manager, cancelled }
  }

  it('저장 결과 전에는 P-9를 보내지 않고, 성공하면 끝까지 보내지 않는다', async () => {
    const { manager, cancelled } = await uploaded()
    const finish = manager.beginSave()
    manager.dispose()
    assert.deepEqual(cancelled, [])
    finish(true)
    assert.deepEqual(cancelled, [])
  })

  it('저장에 실패하면 미뤄 둔 임시 업로드를 취소한다', async () => {
    const { manager, cancelled } = await uploaded()
    const finish = manager.beginSave()
    manager.dispose()
    finish(false)
    assert.deepEqual(cancelled, [1])
  })

  it('폼에 남은 채 저장이 실패하면 임시 업로드를 유지하고, 그 뒤 떠나면 취소', async () => {
    const { manager, cancelled } = await uploaded()
    manager.beginSave()(false)
    assert.deepEqual([cancelled, manager.imageIds()], [[], [1]])
    manager.dispose()
    assert.deepEqual(cancelled, [1])
  })
})
