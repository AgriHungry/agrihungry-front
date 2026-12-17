<script setup>
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import { formatDate, formatShortDate } from '@/features/prices/priceFormat'

/**
 * 예측(I-4) 상태 안내 영역 (SCRUM-48). 문구·재시도 여부는 describePrediction()이 정한다.
 * 영역은 항상 남아 있어 상태가 바뀌면 aria-live로 알린다. 모양은 v5.1(SCRUM-131) "가격 예측" 카드다.
 */
defineProps({
  view: { type: Object, required: true },
  /** 합성 시연 소스의 값 표시 (SCRUM-77). 없으면 null */
  badge: { type: String, default: null },
  /** 768px 이상이면 제목이 "가격 예측"이다 */
  wide: { type: Boolean, default: false },
})
const emit = defineEmits(['retry'])
</script>

<template>
  <div class="prediction-state" aria-live="polite" aria-atomic="true" :data-prediction-state="view.kind">
    <SkeletonBlock v-if="view.kind === 'loading'" variant="prediction" :count="4" label="예측 정보를 확인하는 중입니다…" />
    <!-- 예측 모델 이름은 화면에 두지 않고 data-model로만 남긴다 (SCRUM-158). -->
    <div v-else-if="view.kind === 'available'" class="prediction-card" :data-model="view.model || undefined">
      <p class="prediction-card__title">
        <span v-if="badge && view.points.length" class="status-badge">{{ badge }}</span>
        <strong>{{ wide ? '가격 예측' : '예측 가격' }}</strong>
        <span class="prediction-card__tag">참고용</span>
      </p>
      <p class="prediction-card__guide">{{ view.message }}</p>
      <ul v-if="view.rows?.length" class="prediction-card__rows">
        <li v-for="row in view.rows" :key="row.date">
          <span class="prediction-card__when">
            <strong v-if="row.label">{{ row.label }}</strong> <small>{{ formatShortDate(row.date) }}</small>
          </span>
          <span class="prediction-card__value">
            <strong><span class="visually-hidden">예측 </span>{{ row.price }}</strong> <small v-if="row.range">{{ row.range }}</small>
          </span>
        </li>
      </ul>
      <p class="prediction-card__basis">
        예측 기준일 {{ formatDate(view.baseDate) }}<template v-if="view.rangeNote">{{ wide ? ' · ' : '. ' }}{{ view.rangeNote }}</template>
      </p>
      <!-- 첫 문장은 차트 표시 설명이라 눈에는 범례가 대신한다. -->
      <p v-if="view.notes?.length" class="visually-hidden">{{ view.notes[0] }}</p>
      <p v-if="view.notes?.length > 1" class="prediction-card__notes">{{ view.notes.slice(1).join(' ') }}</p>
    </div>
    <div v-else-if="view.kind !== 'idle'" class="prediction-empty">
      <p class="prediction-empty__title">
        <span v-if="badge && view.points.length" class="status-badge">{{ badge }}</span>
        <strong>{{ view.title }}</strong>
      </p>
      <p v-if="view.message" class="prediction-empty__message">{{ view.message }}</p>
      <button v-if="view.retryable" type="button" class="price-more" @click="emit('retry')">다시 확인</button>
    </div>
  </div>
</template>
