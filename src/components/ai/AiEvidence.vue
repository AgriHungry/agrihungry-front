<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { TEST_DATA_LABEL, isPriceRoute, isTestData } from '@/features/ai/aiContract'
import { formatDate, formatPrice, isPriceValue } from '@/features/prices/priceFormat'
import AiIcon from './AiIcon.vue'

/**
 * 근거 가격·근거 줄·차트 링크 (AI-M3·M6). 숫자는 모델의 글이 아니라 evidence 값만 크게 보인다.
 * 근거가 3건 이상(지역 비교)이면 지역별 한 줄 목록으로 보인다.
 */
const props = defineProps({
  evidence: { type: Array, required: true },
  links: { type: Array, required: true },
})

const compact = computed(() => props.evidence.length > 2)
const testData = computed(() => props.evidence.some(isTestData))
const priceLinks = computed(() => props.links.filter((l) => isPriceRoute(l.route)))
const unique = (values) => [...new Set(values.filter(Boolean))]
const bases = computed(() => unique(props.evidence.map((e) => e.basis)))
const dates = computed(() => unique(props.evidence.map((e) => (e.observedAt ? formatDate(e.observedAt) : '관측 없음'))))
const priceTypes = computed(() => unique(props.evidence.map((e) => e.priceTypeLabel)))

const priceText = (e) => (isPriceValue(e.price) ? formatPrice(e.price) : '값 없음')
function changeView(e) {
  if (!isPriceValue(e.change)) return null
  const direction = e.change > 0 ? 'up' : e.change < 0 ? 'down' : 'flat'
  const amount = formatPrice(Math.abs(e.change))
  return {
    direction,
    arrow: direction === 'up' ? '▲' : direction === 'down' ? '▼' : '―',
    text: direction === 'up' ? `${amount} 오름` : direction === 'down' ? `${amount} 내림` : '변동 없음',
  }
}
</script>

<template>
  <div v-if="evidence.length || priceLinks.length" class="ai-basis">
    <p v-if="testData" class="ai-badge ai-badge--error" data-testid="ai-test-data">
      <AiIcon name="warning" />{{ TEST_DATA_LABEL }}
    </p>

    <template v-if="!compact">
      <div v-for="(e, i) in evidence" :key="i" class="ai-price">
        <p class="ai-price__label">{{ e.regionName }} {{ e.itemName }}<template v-if="e.unit"> ({{ e.unit }})</template></p>
        <p class="ai-price__row">
          <strong class="ai-price__value">{{ priceText(e) }}</strong>
          <span v-if="changeView(e)" class="change-chip" :data-direction="changeView(e).direction">
            <span aria-hidden="true">{{ changeView(e).arrow }}</span> {{ changeView(e).text }}
          </span>
        </p>
        <p v-if="isPriceValue(e.basePrice)" class="ai-price__base">
          비교 가격 {{ formatPrice(e.basePrice) }}<template v-if="e.baseObservedAt"> ({{ formatDate(e.baseObservedAt) }})</template>
        </p>
      </div>
    </template>
    <ul v-else class="ai-regions" aria-label="지역별 가격">
      <li v-for="(e, i) in evidence" :key="i">
        <span>{{ e.regionName }} {{ e.itemName }}<small v-if="e.observedAt">{{ formatDate(e.observedAt) }} 관측</small></span>
        <strong>{{ priceText(e) }}<small v-if="e.unit">{{ e.unit }}</small></strong>
      </li>
    </ul>

    <div v-if="evidence.length" class="ai-sources">
      <p class="ai-sources__title"><AiIcon name="info" />답변 근거 (확인 기준)</p>
      <dl>
        <div v-if="bases.length">
          <dt>비교 기준</dt>
          <dd v-for="basis in bases" :key="basis">{{ basis }}</dd>
        </div>
        <div>
          <dt>관측일</dt>
          <dd>{{ dates.join(', ') }}</dd>
        </div>
        <div v-if="priceTypes.length">
          <dt>가격 종류</dt>
          <dd>{{ priceTypes.join(', ') }}</dd>
        </div>
      </dl>
    </div>

    <RouterLink v-for="link in priceLinks" :key="link.route" :to="link.route" class="ai-button ai-button--primary">
      <AiIcon name="chart" /><span>{{ link.label }}</span><AiIcon name="next" />
    </RouterLink>
  </div>
</template>
