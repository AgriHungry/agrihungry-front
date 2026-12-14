<script setup>
import { computed, shallowRef, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import AsyncContent from '@/components/common/AsyncContent.vue'
import { useAsyncData } from '@/composables/useAsyncData'
import { env } from '@/config/env'
import { MOCK_MARKER, MOCK_SCENARIOS, createMockPriceLoader } from '@/mocks/priceMock'
import { PRICE_MOCK_SCENARIOS } from '@/mocks/price/priceMockServer'
import AiMockControls from './AiMockControls.vue'
import ChallengeMockControls from './ChallengeMockControls.vue'
import WatchMockControls from './WatchMockControls.vue'
import DevNav from './DevNav.vue'
import SubscriptionMockControls from './SubscriptionMockControls.vue'

const route = useRoute()
const predictionScenarios = PRICE_MOCK_SCENARIOS.filter((s) => s.id === 'normal' || s.id.startsWith('prediction'))

const scenarioId = computed(() => {
  const requested = String(route.query.scenario ?? 'success')
  return MOCK_SCENARIOS.some((s) => s.id === requested) ? requested : 'success'
})
const scenario = computed(() => MOCK_SCENARIOS.find((s) => s.id === scenarioId.value))

// 시나리오가 바뀌면 새 로더(호출 횟수 초기화)로 다시 불러온다.
const loader = shallowRef(createMockPriceLoader(scenarioId.value))
const { status, data, error, run, retry } = useAsyncData(() => loader.value())

watch(scenarioId, (id) => {
  loader.value = createMockPriceLoader(id)
  run()
})

const formatPrice = (value) => `${value.toLocaleString('ko-KR')}원`
</script>

<template>
  <section class="page" aria-labelledby="page-title" :data-mock-marker="MOCK_MARKER">
    <p class="page-eyebrow">개발 전용 (npm run dev + VITE_USE_MOCK=true)</p>
    <h1 id="page-title" class="page-title">공통 상태 화면 확인</h1>
    <DevNav />
    <p class="page-description">
      임시 데이터로 로딩 → 정상 / 빈 결과 / 오류 → 재시도 흐름을 확인합니다. 실제 백엔드
      (<code>{{ env.apiBaseUrl }}</code>)는 호출하지 않습니다.
    </p>

    <nav aria-label="시나리오 선택" class="scenario-nav">
      <ul class="chip-list">
        <li v-for="item in MOCK_SCENARIOS" :key="item.id">
          <RouterLink
            :to="{ query: { scenario: item.id } }"
            class="chip"
            :class="{ 'is-active': item.id === scenarioId }"
            :aria-current="item.id === scenarioId ? 'true' : undefined"
          >
            {{ item.label }}
          </RouterLink>
        </li>
      </ul>
    </nav>

    <p class="scenario-summary">
      현재 시나리오: <strong data-testid="scenario">{{ scenario.label }}</strong> — {{ scenario.description }}
      <br />
      현재 상태: <code data-testid="status">{{ status }}</code>
    </p>

    <div class="panel">
      <AsyncContent
        :status="status"
        :data="data"
        :error="error"
        loading-message="임시 가격 데이터를 불러오는 중입니다…"
        empty-title="표시할 가격 정보가 없습니다"
        empty-description="조건을 바꾸거나 잠시 후 다시 확인해 주세요."
        error-title="가격 정보를 불러오지 못했습니다"
        @retry="retry"
      >
        <template #default="{ data: rows }">
          <table class="table">
            <caption class="visually-hidden">임시 품목별 가격 (화면 확인용 임의 값)</caption>
            <thead>
              <tr>
                <th scope="col">품목</th>
                <th scope="col">단위</th>
                <th scope="col">가격</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.id">
                <td>{{ row.item }}</td>
                <td>{{ row.unit }}</td>
                <td>{{ formatPrice(row.price) }}</td>
              </tr>
            </tbody>
          </table>
        </template>
        <template #empty-actions>
          <button type="button" class="button button--secondary" @click="run">다시 불러오기</button>
        </template>
      </AsyncContent>
    </div>

    <p>
      <button type="button" class="button button--secondary" @click="run">현재 시나리오 다시 불러오기</button>
    </p>

    <h2 class="section-title">가격 예측 상태 확인 (가격 화면)</h2>
    <nav aria-label="가격 예측 시나리오" class="scenario-nav">
      <ul class="chip-list">
        <li v-for="s in predictionScenarios" :key="s.id">
          <RouterLink :to="{ path: '/prices', query: { mock: s.id } }" class="chip">
            {{ s.id === 'normal' ? '예측 정보 없음' : s.label }}
          </RouterLink>
        </li>
      </ul>
    </nav>

    <AiMockControls />
    <ChallengeMockControls />
    <WatchMockControls />
    <SubscriptionMockControls />
  </section>
</template>
