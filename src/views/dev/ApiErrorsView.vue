<script setup>
import { computed, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { describeApiError } from '@/api/errorPresentation'
import AsyncContent from '@/components/common/AsyncContent.vue'
import { useAsyncData } from '@/composables/useAsyncData'
import { env } from '@/config/env'
import { createDevApi } from '@/mocks/api/devApi'
import DevNav from './DevNav.vue'
import RequestLog from './RequestLog.vue'

/**
 * API 오류 → 공통 상태 화면 확인. 응답은 mock 서버의 problem+json이다.
 * 401·403·503은 M-1(/members/me)에 실패를 주입하고, 404는 실제로 없는 게시글(P-2 /posts/9999)을 조회한다.
 */
const CASES = [
  { id: '401', label: '401 로그인 필요', rule: { code: 'AUTH_UNAUTHORIZED', times: Infinity } },
  { id: '403', label: '403 권한 없음', rule: { code: 'AUTH_FORBIDDEN', times: Infinity } },
  { id: '404', label: '404 리소스 없음', path: '/posts/9999' },
  { id: '503', label: '503 일시 장애 (계속)', rule: { code: 'AUTH_STATE_UNAVAILABLE', times: Infinity } },
  { id: '503-once', label: '503 후 재시도 성공', rule: { code: 'AUTH_STATE_UNAVAILABLE', times: 1 } },
  { id: 'network', label: '네트워크 오류', rule: { kind: 'network', times: 1 } },
  { id: 'html', label: '비JSON 502', rule: { kind: 'html', times: Infinity } },
  { id: 'ok', label: '정상 200' },
]

const route = useRoute()
const current = computed(() => CASES.find((c) => c.id === route.query.case) ?? CASES[0])
const { server, client, log } = createDevApi({ delayMs: 500 })

// mock 세션 표시: 실제 로그인 상태 변경은 W09 범위. 503에서는 '유지', 401에서는 '재로그인 필요'로만 표시한다.
const SESSION_TEXT = {
  keep: '유지 (일시 장애)',
  'reauth-required': '재로그인 필요 (토큰 정리·재발급은 W09)',
  unchanged: '변경 없음',
}

function configure(c) {
  server.clearFailures()
  if (c.rule) server.failNext({ path: c.path ?? '/members/me', ...c.rule })
}
configure(current.value)

const { status, data, error, run, retry } = useAsyncData(() => client.get(current.value.path ?? '/members/me'))
watch(current, (c) => {
  configure(c)
  run()
})

const info = computed(() => (error.value ? describeApiError(error.value) : null))
</script>

<template>
  <section class="page" aria-labelledby="page-title">
    <p class="page-eyebrow">개발 전용 · mock API ({{ env.apiBaseUrl }})</p>
    <h1 id="page-title" class="page-title">API 오류 상태</h1>
    <DevNav />
    <nav aria-label="오류 사례" class="scenario-nav">
      <ul class="chip-list">
        <li v-for="c in CASES" :key="c.id">
          <RouterLink
            :to="{ query: { case: c.id } }"
            class="chip"
            :class="{ 'is-active': c.id === current.id }"
            :aria-current="c.id === current.id ? 'true' : undefined"
          >
            {{ c.label }}
          </RouterLink>
        </li>
      </ul>
    </nav>

    <p class="scenario-summary">
      현재: <strong>{{ current.label }}</strong> · status <code data-testid="status">{{ status }}</code>
      <template v-if="info">
        · 분류 <code data-testid="error-kind">{{ info.kind }}</code> (HTTP {{ info.status }}, code
        <code data-testid="error-code">{{ info.code ?? 'null' }}</code>) · 세션(mock):
        <strong data-testid="session">{{ SESSION_TEXT[info.session] }}</strong>
      </template>
      <template v-else-if="status === 'success'"> · 세션(mock): <strong data-testid="session">유지</strong></template>
    </p>

    <div class="panel">
      <AsyncContent :status="status" :data="data" :error="error" @retry="retry">
        <template #default="{ data: me }">
          <p>정상 응답: {{ me.nickname }} (memberId {{ me.memberId }})</p>
        </template>
      </AsyncContent>
    </div>

    <p class="muted">
      라우트 404와 비교: <RouterLink to="/no-such-page">존재하지 않는 화면</RouterLink>은 라우터의 404 화면을, 위의
      "404 리소스 없음"은 화면은 그대로 둔 채 API 404 상태를 보여줍니다.
    </p>

    <RequestLog :log="log" />
  </section>
</template>
