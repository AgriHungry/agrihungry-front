<script setup>
import { computed } from 'vue'
import { describeActual } from '@/features/watch/watchContract'

/**
 * 실측 소매 시세 비교 (SCRUM-119, 계약 6장 상태 7종). 기준가(등록할 때)·최신가·관측일·변화량·변화율.
 * 오름·내림은 색만으로 구분하지 않는다: 화살표 + 문구 + 부호를 함께 보인다. 관측일은 원천 조사일이다(수집 시각이 아니다).
 */
const props = defineProps({
  actual: { type: Object, required: true },
  currency: { type: String, default: 'KRW' },
  unit: { type: String, default: '' },
})
const view = computed(() => describeActual(props.actual, props.currency))
</script>

<template>
  <section class="watch-actual" :data-status="view.status" :data-tone="view.tone" aria-label="소매 시세 실측">
    <p class="watch-actual__head">
      <span class="watch-kind watch-kind--actual">소매 시세 · 실측</span>
      <span v-if="unit" class="muted">원/{{ unit }}</span>
    </p>
    <p class="watch-actual__status" data-testid="actual-status">
      <span v-if="view.arrow" aria-hidden="true">{{ view.arrow }}</span>
      {{ view.label }}
      <span v-if="view.change" class="watch-actual__change change-chip" :data-direction="view.change.direction">{{ view.change.text }}</span>
    </p>
    <dl v-if="view.base || view.latest" class="watch-actual__prices">
      <div>
        <dt>기준가 <small class="muted">등록할 때</small></dt>
        <dd v-if="view.base">{{ view.base.priceText }} <small class="muted">{{ view.base.dateText }} 관측</small></dd>
        <dd v-else class="muted">없음</dd>
      </div>
      <div>
        <dt>최신가</dt>
        <dd v-if="view.latest">{{ view.latest.priceText }} <small class="muted">{{ view.latest.dateText }} 관측</small></dd>
        <dd v-else class="muted">없음</dd>
      </div>
    </dl>
    <p v-if="!view.change" class="watch-actual__message">{{ view.message }}</p>
  </section>
</template>
