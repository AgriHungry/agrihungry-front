<script setup>
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import { formatDate } from '@/features/prices/priceFormat'

/**
 * 예측(I-4) 상태 안내 영역 (SCRUM-48). 문구·재시도 여부는 describePrediction()이 정한다.
 * 영역은 항상 남아 있어 상태가 바뀌면 aria-live로 알린다.
 */
defineProps({
  view: { type: Object, required: true },
  /** 합성 시연 소스의 값 표시 (SCRUM-77). 없으면 null */
  badge: { type: String, default: null },
})
const emit = defineEmits(['retry'])
</script>

<template>
  <div class="prediction-state" aria-live="polite" aria-atomic="true" :data-prediction-state="view.kind">
    <SkeletonBlock v-if="view.kind === 'loading'" variant="prediction" :count="4" label="예측 정보를 확인하는 중입니다…" />
    <div v-else-if="view.kind === 'available'" class="prediction-card">
      <p class="prediction-card__title">
        <span v-if="badge && view.points.length" class="status-badge">{{ badge }}</span>
        <strong>{{ view.title }}</strong>
      </p>
      <p class="prediction-card__guide">{{ view.message }}</p>
      <p class="prediction-card__basis">{{ view.basis }}</p>
      <ul v-if="view.rows?.length" class="prediction-card__rows">
        <li v-for="row in view.rows" :key="row.date">
          <span class="prediction-card__when">
            <strong v-if="row.label">{{ row.label }}</strong> <small>{{ formatDate(row.date) }}</small>
          </span>
          <span class="prediction-card__value">예측 {{ row.value }}</span>
        </li>
      </ul>
      <p class="prediction-card__notes">{{ view.notes?.join(' ') }}</p>
      <p v-if="view.model" class="prediction-card__model">예측 모델 {{ view.model }}</p>
    </div>
    <p v-else-if="view.kind !== 'idle'" class="price-note">
      <span v-if="badge && view.points.length" class="status-badge">{{ badge }}</span>
      <strong>{{ view.title }}</strong>
      <template v-if="view.message"> — {{ view.message }}</template>
      <button v-if="view.retryable" type="button" class="button button--secondary button--small" @click="emit('retry')">
        다시 확인
      </button>
    </p>
  </div>
</template>
