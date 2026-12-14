<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { shipCountdown, summaryChips } from '@/features/watch/watchContract'
import { formatDate } from '@/features/prices/priceFormat'

/**
 * 관찰 그룹 목록의 카드 (SCRUM-119, WG-1). 이름, 작물 수, 가장 가까운 출하일, 상태 요약.
 * summary가 null(서버에서 가격 조회를 쓸 수 없음)이면 요약을 숨긴다. 카드 전체가 상세로 가는 링크다.
 */
const props = defineProps({
  group: { type: Object, required: true },
  today: { type: String, required: true },
})
const chips = computed(() => summaryChips(props.group.summary))
</script>

<template>
  <li class="watch-group">
    <RouterLink class="watch-group__link" :to="{ name: 'watch-group', params: { groupId: group.groupId } }">
      <span class="watch-group__name">{{ group.name }}</span>
      <span class="watch-group__facts">
        <span>작물 {{ group.itemCount }}개</span>
        <span v-if="group.nextShipDate">가까운 출하 {{ formatDate(group.nextShipDate) }} ({{ shipCountdown(group.nextShipDate, today) }})</span>
        <span v-else-if="group.itemCount > 0" class="muted">남은 출하 예정 없음</span>
      </span>
      <span v-if="chips && chips.length" class="watch-group__summary" data-testid="group-summary">
        <span class="visually-hidden">시세 상태: </span>
        <span v-for="c in chips" :key="c.key" class="watch-chip" :data-key="c.key">{{ c.label }} {{ c.count }}</span>
      </span>
      <span class="watch-group__go" aria-hidden="true">›</span>
    </RouterLink>
  </li>
</template>
