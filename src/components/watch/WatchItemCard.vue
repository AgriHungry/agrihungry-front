<script setup>
import { computed } from 'vue'
import { itemTitle, shipCountdown } from '@/features/watch/watchContract'
import { formatDate } from '@/features/prices/priceFormat'
import WatchActualPanel from './WatchActualPanel.vue'
import WatchPredictionPanel from './WatchPredictionPanel.vue'

/**
 * 관찰 항목 카드 (SCRUM-119). 품목·지역·단위, 출하 예정일(남은 날·지남), 메모, 제공 여부, 실측 비교, 예측.
 * offered: false면 "현재 제공되지 않는 품목", null(가격 기능 꺼짐으로 판단 불가)이면 아무것도 표시하지 않는다(계약 5장).
 */
const props = defineProps({
  item: { type: Object, required: true },
  today: { type: String, required: true },
  currency: { type: String, default: 'KRW' },
  busy: { type: Boolean, default: false },
})
const emit = defineEmits(['menu'])
const title = computed(() => itemTitle(props.item.item))
const countdown = computed(() => shipCountdown(props.item.shipDate, props.today))
</script>

<template>
  <li class="watch-item" :class="{ 'watch-item--passed': item.shipDatePassed }" :data-item-id="item.watchItemId">
    <div class="watch-item__head">
      <div class="watch-item__title-wrap">
        <h3 class="watch-item__title">{{ title }}</h3>
        <p class="watch-item__meta">{{ item.region.name }}<template v-if="item.item.unit"> · {{ item.item.unit }}</template></p>
      </div>
      <button
        type="button"
        class="button button--secondary button--small watch-item__menu"
        :aria-label="`${title} ${item.region.name} ${formatDate(item.shipDate)} 출하 항목 관리`"
        :aria-disabled="busy ? 'true' : undefined"
        aria-haspopup="dialog"
        data-testid="item-menu"
        @click="!busy && emit('menu', item)"
      >
        관리
      </button>
    </div>
    <p class="watch-item__ship">
      <span>출하 예정 <strong>{{ formatDate(item.shipDate) }}</strong></span>
      <span class="watch-badge" :class="item.shipDatePassed ? 'watch-badge--passed' : 'watch-badge--soon'" data-testid="ship-countdown">{{ item.shipDatePassed ? '출하일 지남' : countdown }}</span>
      <span v-if="item.offered === false" class="watch-badge watch-badge--off" data-testid="not-offered">현재 제공되지 않는 품목</span>
    </p>
    <p v-if="item.label" class="watch-item__label">메모 · {{ item.label }}</p>
    <WatchActualPanel :actual="item.actual" :currency="currency" :unit="item.item.unit ?? ''" />
    <WatchPredictionPanel :prediction="item.prediction" :currency="currency" />
  </li>
</template>
