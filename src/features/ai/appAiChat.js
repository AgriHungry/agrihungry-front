import { apiClient } from '@/api/client'
import { authSession } from '@/auth/appSession'
import { createAiApi } from './aiApi.js'
import { createAiChatController } from './aiChatController.js'

/** 앱 전역 대화(탭 메모리). AI 화면을 처음 불러올 때 만들어진다. */
export const aiChat = createAiChatController({
  api: createAiApi(apiClient),
  createObjectURL: (file) => URL.createObjectURL(file),
  revokeObjectURL: (url) => URL.revokeObjectURL(url),
})

// 로그인 상태가 끝나면(로그아웃·만료·다른 탭의 종료) 대화를 버린다. 다음 계정에 보이지 않게 한다.
let previous = authSession.getState().status
authSession.subscribe((next) => {
  if (previous === 'authenticated' && next.status !== 'authenticated') aiChat.reset()
  previous = next.status
})
