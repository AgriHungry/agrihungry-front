<script setup>
import { computed } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { formatRequest } from '@/mocks/api/devApi'
import { MOCK_PRICE_MARKER, PRICE_MOCK_SCENARIOS } from '@/mocks/price/priceMockServer'

/** 개발 전용: 홈·가격 화면 mock 시나리오 선택과 요청 기록. 운영 번들에는 포함되지 않는다. */
const props = defineProps({ source: { type: Object, required: true } })
const route = useRoute()
const recent = computed(() => props.source.log.slice(-6).reverse())
</script>

<template>
  <details class="dev-panel" :data-mock-marker="MOCK_PRICE_MARKER">
    <summary>[DEV] mock 시나리오: {{ PRICE_MOCK_SCENARIOS.find((s) => s.id === source.scenario)?.label }}</summary>
    <nav aria-label="mock 시나리오 선택">
      <ul class="chip-list">
        <li v-for="s in PRICE_MOCK_SCENARIOS" :key="s.id">
          <RouterLink
            :to="{ query: { ...route.query, mock: s.id } }"
            class="chip"
            :class="{ 'is-active': s.id === source.scenario }"
            :aria-current="s.id === source.scenario ? 'true' : undefined"
          >
            {{ s.label }}
          </RouterLink>
        </li>
      </ul>
    </nav>
    <p class="muted">강릉에는 양파·고구마, 청주에는 사과·배, 전주에는 감자·양배추가 없고, 포항은 지원하지만 아직 수집되지 않은 지역입니다.</p>
    <p class="muted">"예측"으로 시작하는 시나리오는 예측 응답만 바꿉니다. 그 밖의 시나리오(오류 제외)는 "예측 정보 없음"입니다.</p>
    <ol class="log-list" aria-label="최근 요청">
      <li v-for="(entry, i) in recent" :key="i">
        <code>{{ formatRequest(entry) }}</code> → {{ entry.status }}
      </li>
    </ol>
  </details>
</template>
