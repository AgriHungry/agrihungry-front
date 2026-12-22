<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import UiIcon from '@/components/common/UiIcon.vue'
import { shortDate, summaryChips } from '@/features/watch/watchContract'

/**
 * 관찰 그룹 목록의 카드 (SCRUM-119, WG-1 · v5.1 SCRUM-133). 이름, 작물 수, 가장 가까운 출하일, 상태 요약.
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
        작물 {{ group.itemCount }}개<span class="only-wide"> · </span><span class="only-narrow">, </span>
        <template v-if="group.nextShipDate">가까운 출하 {{ shortDate(group.nextShipDate, today) }}</template>
        <template v-else>남은 출하 예정 없음</template>
      </span>
      <span v-if="chips && chips.length" class="watch-group__summary" data-testid="group-summary">
        <span class="visually-hidden">시세 상태: </span>
        <span v-for="c in chips" :key="c.key" class="watch-chip" :data-key="c.key">{{ c.label }} {{ c.count }}개</span>
      </span>
      <span v-else-if="group.itemCount === 0" class="watch-group__summary watch-group__summary--empty">아직 담은 작물이 없어요</span>
      <UiIcon class="watch-group__go" name="chev" :size="16" />
    </RouterLink>
  </li>
</template>
