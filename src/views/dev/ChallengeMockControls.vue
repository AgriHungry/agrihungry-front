<script setup>
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import { env } from '@/config/env'
import { loadChallengeSource } from '@/features/challenges/challengeSource'
import { FAIL_CODES } from '@/mocks/challenge/challengeMockServer'

/**
 * 개발 전용 (SCRUM-114): 챌린지 mock의 다음 요청에 계약의 오류를 걸고, 시드 상태를 되돌린다.
 * 상태가 어긋나는 오류(이미 인증·종료·삭제됨·참여 안 함·인증 없음)는 서버 상태를 그 오류가 나는 값으로 바꾼 뒤 규칙대로 처리하므로,
 * 화면이 서버 값으로 다시 맞추는 동작까지 같이 볼 수 있다.
 */
const SCOPES = [
  { id: 'write', label: '다음 쓰기 요청(참여·그만두기·인증·수정·삭제)' },
  { id: 'detail', label: '다음 상세 읽기(CH-3)' },
  { id: 'list', label: '다음 목록 읽기(CH-2·CH-7)' },
]
const code = ref(FAIL_CODES[0])
const scope = ref('write')
const message = ref('')

async function arm() {
  const source = await loadChallengeSource()
  if (!source.server) {
    message.value = 'mock 서버가 없습니다. VITE_USE_MOCK=true로 개발 서버를 시작하세요.'
    return
  }
  source.server.failNext(code.value, scope.value)
  message.value = `${code.value}를 ${SCOPES.find((s) => s.id === scope.value).label}에 걸었어요.`
}
async function reset() {
  const source = await loadChallengeSource()
  source.server?.reset()
  source.server?.clearFail()
  message.value = '시드 상태로 되돌렸어요.'
}
</script>

<template>
  <section aria-labelledby="ch-mock-title">
    <h2 id="ch-mock-title" class="section-title">챌린지 mock 상태</h2>
    <p v-if="!env.challenge" class="muted">챌린지 화면은 꺼져 있습니다. VITE_CHALLENGE=true로 개발 서버를 다시 시작하세요.</p>
    <p class="muted">계정: 일반 회원 mock-farmer@example.test, 관리자 mock-admin@example.test (비밀번호는 authMock.js)</p>
    <div class="toolbar">
      <label>오류 <select v-model="code" class="input"><option v-for="c in FAIL_CODES" :key="c" :value="c">{{ c }}</option></select></label>
      <label>걸 곳 <select v-model="scope" class="input"><option v-for="s in SCOPES" :key="s.id" :value="s.id">{{ s.label }}</option></select></label>
      <button type="button" class="button button--secondary" @click="arm">다음 요청에 걸기</button>
      <button type="button" class="button button--secondary" @click="reset">시드 상태로 되돌리기</button>
    </div>
    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="env.challenge"><RouterLink to="/challenges">챌린지 화면 열기</RouterLink></p>
  </section>
</template>
