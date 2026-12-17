<script setup>
import { computed } from 'vue'
import UiIcon from '@/components/common/UiIcon.vue'
import { itemTitle, shipCountdown, shipDdayTone, shipRemaining, shortDate } from '@/features/watch/watchContract'
import { formatDate } from '@/features/prices/priceFormat'
import WatchActualPanel from './WatchActualPanel.vue'
import WatchPredictionPanel from './WatchPredictionPanel.vue'

/**
 * 관찰 항목 카드 (SCRUM-119 · v5.1 SCRUM-133). 품목·품종·등급·단위·지역, 출하 예정일(남은 날·지남), 메모, 제공 여부, 실측 비교, 예측.
 * offered: false면 "현재 제공되지 않는 품목", null(가격 기능 꺼짐으로 판단 불가)이면 아무것도 표시하지 않는다(계약 5장).
 */
const props = defineProps({
  item: { type: Object, required: true },
  today: { type: String, required: true },
  currency: { type: String, default: 'KRW' },
  busy: { type: Boolean, default: false },
  nearest: { type: Object, default: null }, // 가까운 날짜 예측(SCRUM-152). 예측 상자만 나중에 채워진다.
})
const emit = defineEmits(['menu'])
const title = computed(() => itemTitle(props.item.item))
// 단위·지역 줄: 모바일은 띄어쓰기, PC는 " · " (SCRUM-157, 폭마다 시안이 다르다).
const metaParts = computed(() => {
  const { name, kind, grade, unit } = props.item.item
  return [kind && kind !== name ? kind : null, grade, unit, props.item.region.name].filter(Boolean)
})
const dday = computed(() => shipCountdown(props.item.shipDate, props.today))
const ddayTone = computed(() => shipDdayTone(props.item.shipDate, props.today))
const remaining = computed(() => (props.item.shipDatePassed ? '출하일 지남' : shipRemaining(props.item.shipDate, props.today)))
</script>

<template>
  <li class="watch-item" :class="{ 'watch-item--passed': item.shipDatePassed }" :data-item-id="item.watchItemId">
    <div class="watch-item__head">
      <div class="watch-item__title-wrap">
        <h3 class="watch-item__title">{{ item.item.name }}</h3>
        <p class="watch-item__meta">
          <span class="only-narrow">{{ metaParts.join(' ') }}</span><span class="only-wide">{{ metaParts.join(' · ') }}</span>
        </p>
      </div>
      <button
        type="button"
        class="watch-item__menu"
        :aria-label="`${title} ${item.region.name} ${formatDate(item.shipDate)} 출하 항목 관리`"
        :aria-disabled="busy ? 'true' : undefined"
        aria-haspopup="dialog"
        data-testid="item-menu"
        @click="!busy && emit('menu', item)"
      >
        <UiIcon name="more" />
      </button>
    </div>
    <p class="watch-item__ship">
      <span>출하 예정 <strong>{{ shortDate(item.shipDate, today) }}</strong></span>
      <!-- 모바일은 D-day 배지(7일 이내 주황·그 밖 초록·지남 회색), PC는 "· 6일 남음" 글자. 폭마다 하나만 보인다. -->
      <span class="watch-item__dday only-narrow" :data-tone="ddayTone" data-testid="ship-dday">{{ dday }}</span>
      <span class="only-wide" aria-hidden="true">·</span>
      <span class="watch-item__countdown only-wide" data-testid="ship-countdown">{{ remaining }}</span>
      <span v-if="item.offered === false" class="watch-badge watch-badge--off" data-testid="not-offered">현재 제공되지 않는 품목</span>
    </p>
    <p class="watch-item__label" :class="{ 'watch-item__label--empty': !item.label }"><template v-if="item.label">메모<span class="only-wide"> ·</span> {{ item.label }}</template><template v-else>메모 없음</template></p>
    <WatchActualPanel :actual="item.actual" :currency="currency" :unit="item.item.unit ?? ''" :today="today" />
    <WatchPredictionPanel :prediction="item.prediction" :currency="currency" :today="today" :nearest="nearest" />
  </li>
</template>
