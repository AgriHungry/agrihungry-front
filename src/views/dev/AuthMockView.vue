<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { apiClient } from '@/api/client'
import { describeApiError } from '@/api/errorPresentation'
import { createHttpClient } from '@/api/httpClient'
import { authSession } from '@/auth/appSession'
import { useAuthStore } from '@/stores/auth'
import { env } from '@/config/env'
import DevNav from './DevNav.vue'

/**
 * 개발 전용: 인증 세션 mock 확인 (SCRUM-23).
 * - 응답은 Vite 개발 서버의 인증 mock 미들웨어(mock-server/authMock.js)가 만든다. 실제 백엔드가 아니다.
 * - 보호 요청은 운영과 같은 apiClient(Axios + 인증 interceptor)를 사용한다.
 * - 이 화면은 토큰·쿠키 값을 표시하지 않는다. "토큰 보유" 여부만 표시한다.
 */
const CONTROL = '/__mock-auth'
/** 개발 인증 mock의 조작 엔드포인트. API 기본 경로가 아니므로 별도 클라이언트다. */
const controlClient = createHttpClient({ baseUrl: CONTROL })
const auth = useAuthStore()
// 개발 확인 화면만 세션 모듈을 직접 본다: 만료 예정 시각은 저장소(Pinia 상태)에 두지 않는 값이다.
const expiresAt = ref(authSession.getState().expiresAt)
const stopExpiresAt = authSession.subscribe((next) => {
  expiresAt.value = next.expiresAt
})
onBeforeUnmount(stopExpiresAt)
const mockState = ref(null)
const results = reactive([])
let seq = 0
let timer = null

const CONTROLS = [
  { action: 'expire-access', label: 'access 만료시키기', hint: '다음 보호 요청이 AUTH_TOKEN_EXPIRED → 재발급 → 1회 재전송' },
  { action: 'refresh-slow', label: '다음 재발급 3초 지연', hint: '두 탭에서 동시에 보호 요청 → 재발급 1회만' },
  { action: 'refresh-503', label: '다음 재발급 503', hint: '세션 유지 + 일시 장애 안내, 다시 시도 가능' },
  { action: 'refresh-503-proxy', label: '다음 재발급 503 (코드 없음)', hint: '회전 여부 불명확 → 재로그인 안내' },
  { action: 'refresh-timeout', label: '다음 재발급 응답 유실', hint: '서버는 회전, 응답은 FE 제한 시간 뒤 → 재로그인 안내' },
  { action: 'rotate-elsewhere', label: '서버에서 먼저 회전', hint: '브라우저 쿠키가 소비된 토큰이 됨 → AUTH_REFRESH_REUSED' },
  { action: 'revoke-all', label: '서버 세션 모두 폐기', hint: '보호 요청·재발급이 AUTH_UNAUTHORIZED → 세션 종료' },
  { action: 'logout-503', label: '다음 로그아웃 503', hint: '세션 유지 + 로그아웃 다시 시도' },
  { action: 'login-503', label: '다음 로그인 503', hint: '로그인 화면에 일시 장애 문구' },
  { action: 'password-slow', label: '다음 비밀번호 변경 3초 지연', hint: '변경 확정 후 늦은 응답. 그동안 다른 탭의 M-1은 401 → 응답 뒤 새 토큰으로 복구' },
  { action: 'password-reauth', label: '다음 비밀번호 변경 재로그인 필요', hint: '200 재로그인 필요 → 로그인 화면' },
  { action: 'password-503', label: '다음 비밀번호 변경 503', hint: '변경 없음, 세션 유지' },
  { action: 'password-unknown', label: '다음 비밀번호 변경 결과 불명(미반영)', hint: '503 PASSWORD_CHANGE_OUTCOME_UNKNOWN, 자동 재시도 없음' },
  { action: 'password-unknown-committed', label: '다음 비밀번호 변경 결과 불명(반영됨)', hint: '이후 보호 요청이 401 → 새 비밀번호 확인 안내' },
  { action: 'password-lost', label: '다음 비밀번호 변경 응답 유실', hint: '코드 없는 502 → 세션 종료, 자동 재발급 차단' },
  { action: 'withdrawal-503', label: '다음 회원 탈퇴 503', hint: '탈퇴 안 됨, 세션 유지 + 일시 장애 안내' },
  { action: 'withdrawal-429', label: '다음 회원 탈퇴 429 (30초)', hint: 'Retry-After 30초 → 남은 시간 안내, 탈퇴 안 됨' },
  { action: 'withdrawal-reauth', label: '다음 회원 탈퇴 REAUTH_REQUIRED', hint: '비밀번호 없는 소셜 계정 안내, 탈퇴 안 됨' },
  { action: 'withdrawal-lost', label: '다음 회원 탈퇴 응답 유실', hint: '서버는 탈퇴 확정, FE는 코드 없는 502 → "다시 로그인해 확인" 안내' },
  { action: 'pwreset-unavailable', label: '다음 비밀번호 찾기 코드 요청 503 (발송 불가)', hint: 'A-10 503 PASSWORD_RESET_UNAVAILABLE, 운영과 같은 상태 안내' },
  { action: 'pwreset-429', label: '다음 비밀번호 찾기 코드 요청 429 (30초)', hint: 'A-10 429 + Retry-After 30초, 코드를 만들지 않음' },
  { action: 'pwreset-expired', label: '다음 코드 확인 만료', hint: 'A-11 RESET_CODE_EXPIRED → 다시 보내기 안내. 코드 틀림·횟수 초과는 틀린 코드를 5번 입력(정답 123456, 계정이 있는 이메일만)' },
  { action: 'pwreset-token-invalid', label: '다음 비밀번호 재설정 토큰 무효', hint: 'A-12 RESET_TOKEN_INVALID → 처음부터 다시 안내' },
  { action: 'pwreset-503', label: '다음 비밀번호 재설정 503 (토큰 소비 전)', hint: 'A-12 AUTH_STATE_UNAVAILABLE, 바뀌지 않음·토큰 유지 → 같은 화면에서 다시 누르면 바뀜' },
  { action: 'pwreset-503-consumed', label: '다음 비밀번호 재설정 503 (토큰 소비 후)', hint: 'A-12 AUTH_STATE_UNAVAILABLE, 바뀌지 않음·토큰은 사라짐 → 다시 누르면 RESET_TOKEN_INVALID, "바뀌지 않았습니다. 처음부터" 안내' },
  { action: 'pwreset-unknown', label: '다음 비밀번호 재설정 결과 불명(미반영)', hint: 'A-12 PASSWORD_RESET_OUTCOME_UNKNOWN, 로그인 확인 안내' },
  { action: 'pwreset-unknown-committed', label: '다음 비밀번호 재설정 결과 불명(반영됨)', hint: '새 비밀번호로 로그인하면 성공' },
  { action: 'reauth-unavailable', label: '다음 소셜 본인 확인 시작 불가', hint: 'M-15 503 REAUTH_UNAVAILABLE (소셜 계정 mock-social@example.test, VITE_SOCIAL_WITHDRAWAL=true)' },
  { action: 'reauth-429', label: '다음 소셜 본인 확인 시작 429 (30초)', hint: 'M-15 429 + Retry-After' },
  { action: 'reauth-email-unavailable', label: '다음 탈퇴 메일 코드 불가', hint: 'M-18 503 REAUTH_UNAVAILABLE' },
  { action: 'reauth-email-429', label: '다음 탈퇴 메일 코드 429 (30초)', hint: 'M-18 429 + Retry-After. 정답 코드는 654321, 5번 틀리면 M-17 429' },
  { action: 'reauth-code-expired', label: '다음 탈퇴 코드 확인 만료', hint: 'M-17 EMAIL_CODE_EXPIRED' },
  { action: 'reauth-required', label: '다음 탈퇴 본인 확인 만료', hint: 'M-17 REAUTH_REQUIRED → 처음부터 다시' },
  { action: 'reauth-short-proof', label: '다음 탈퇴 증명 수명 10초', hint: '확인 창에서 10초 기다리면 요청 없이 처음부터 안내' },
  { action: 'withdrawal-token-invalid', label: '다음 소셜 탈퇴 증명 거절', hint: 'M-6 REAUTH_TOKEN_INVALID' },
  { action: 'reset', label: 'mock 초기화', hint: '세션·가입 계정·대기 설정 삭제, 탈퇴한 mock 계정 복구' },
]

async function loadMockState() {
  try {
    mockState.value = await controlClient.get('/state')
  } catch {
    mockState.value = null
  }
}

async function control(action) {
  await controlClient.post('/control', { action }).catch(() => null)
  await loadMockState()
}

async function callMe(count = 1) {
  const batch = Array.from({ length: count }, () => {
    const id = ++seq
    results.unshift({ id, status: 'pending', text: '' })
    if (results.length > 12) results.pop()
    return apiClient
      .get('/members/me')
      .then((me) => update(id, 'success', `200 · ${me.nickname} (memberId ${me.memberId})`))
      .catch((error) => {
        const info = describeApiError(error)
        update(id, 'error', `${info.status || info.kind} ${info.code ?? ''} · ${info.title}`)
      })
  })
  await Promise.allSettled(batch)
  await loadMockState()
}
function update(id, status, text) {
  const item = results.find((r) => r.id === id)
  if (item) Object.assign(item, { status, text })
}

const expiresAtText = computed(() =>
  expiresAt.value ? new Date(expiresAt.value).toLocaleTimeString('ko-KR') : '-',
)

onMounted(() => {
  loadMockState()
  timer = setInterval(loadMockState, 2000)
})
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <section class="page" aria-labelledby="page-title">
    <p class="page-eyebrow">개발 전용 · 인증 mock ({{ env.apiBaseUrl }}/auth/*, 개발 서버 미들웨어)</p>
    <h1 id="page-title" class="page-title">인증 세션 확인</h1>
    <DevNav />

    <div class="panel">
      <h2 class="section-title">이 탭의 세션</h2>
      <ul class="item-list">
        <li>상태: <code data-testid="auth-status">{{ auth.status }}</code> · 진행: <code>{{ auth.busy ?? '-' }}</code></li>
        <li>
          안내: <code data-testid="auth-notice">{{ auth.notice ? `${auth.notice.kind}${auth.notice.cause ? ` (${auth.notice.cause})` : ''}` : '-' }}</code>
        </li>
        <li>access token: <code>{{ authSession.getAccessToken() && auth.status === 'authenticated' ? '메모리에 있음' : '없음' }}</code> · 만료 예정 {{ expiresAtText }}</li>
        <li>탭 간 조정(Web Locks·localStorage 표식): <code>{{ authSession.supportsLocks ? '사용 가능' : '사용 불가 (자동 재발급 안 함)' }}</code></li>
      </ul>
      <div class="toolbar">
        <RouterLink v-if="auth.status !== 'authenticated'" to="/login" class="button">로그인</RouterLink>
        <button v-else type="button" class="button" :disabled="auth.busy !== null" @click="authSession.logout()">로그아웃</button>
        <button type="button" class="button button--secondary" @click="callMe(1)">보호 요청 M-1</button>
        <button type="button" class="button button--secondary" @click="callMe(3)">보호 요청 M-1 ×3 동시</button>
        <button type="button" class="button button--secondary" :disabled="auth.busy !== null" @click="authSession.refresh()">재발급 직접 호출</button>
      </div>
      <ol v-if="results.length" class="log-list" data-testid="me-results" aria-live="polite">
        <li v-for="r in results" :key="r.id"><code>#{{ r.id }}</code> {{ r.status }} {{ r.text }}</li>
      </ol>
    </div>

    <div class="panel" style="margin-top: 16px">
      <h2 class="section-title">mock 서버 조작 (같은 브라우저의 모든 탭이 공유)</h2>
      <ul class="entry-list">
        <li v-for="c in CONTROLS" :key="c.action" class="entry">
          <button type="button" class="button button--secondary" @click="control(c.action)">{{ c.label }}</button>
          <span class="muted">{{ c.hint }}</span>
        </li>
      </ul>
    </div>

    <div class="panel" style="margin-top: 16px">
      <h2 class="section-title">mock 서버 상태</h2>
      <p v-if="!mockState" class="muted">mock 서버에 연결할 수 없습니다 (VITE_USE_MOCK=true로 개발 서버를 실행했는지 확인).</p>
      <template v-else>
        <p>
          호출 수: login {{ mockState.counters.login }} · refresh <strong data-testid="refresh-count">{{ mockState.counters.refresh }}</strong> ·
          logout {{ mockState.counters.logout }} · M-1 {{ mockState.counters.me }} · M-5 {{ mockState.counters.password }} · 대기 설정:
          <code>{{ Object.values(mockState.queued).flat().join(', ') || '-' }}</code>
        </p>
        <p>
          세션:
          <code v-for="s in mockState.sessions" :key="s.id" style="margin-right: 8px">
            {{ s.id }} {{ s.active ? 'active' : `ended(${s.endedBy})` }} · 회전 {{ s.rotations }}
          </code>
          <span v-if="!mockState.sessions.length" class="muted">없음</span>
        </p>
        <ol class="log-list">
          <li v-for="(e, i) in [...mockState.events].reverse()" :key="i">
            <code>{{ e.method }} {{ e.path }}</code> → <strong>{{ e.status }}</strong> {{ e.code ?? '' }}
          </li>
        </ol>
      </template>
    </div>

    <p class="muted">
      가짜 계정: <code>mock-farmer@example.test</code> / <code>mock-pass-1234</code> (mock 전용 임의 값). 중복 확인용:
      <code>taken@example.test</code>, 닉네임 <code>중복닉네임</code>. 가입 직전 중복: <code>race@example.test</code>,
      <code>경합닉네임</code>. 늦은 확인 응답: <code>slow@example.test</code>. 요청 제한: <code>limit@example.test</code>.
    </p>
  </section>
</template>
