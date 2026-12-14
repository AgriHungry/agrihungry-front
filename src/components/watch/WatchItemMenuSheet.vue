<script setup>
import { itemTitle } from '@/features/watch/watchContract'
import { formatDate } from '@/features/prices/priceFormat'
import WatchSheet from './WatchSheet.vue'

/**
 * 관찰 항목 메뉴 (SCRUM-119, 기획 4장). 출하일·메모 고치기(WG-7)와 항목 제거(WG-8, 확인 창)를 고른다.
 * 품목·지역은 바꿀 수 없다(계약 3장): 제거한 뒤 다시 추가하면 그때의 시세가 새 기준가가 된다.
 */
defineProps({
  item: { type: Object, required: true },
})
const emit = defineEmits(['edit', 'remove', 'close'])
</script>

<template>
  <WatchSheet title="항목 관리" @close="emit('close')">
    <p class="watch-sheet__sub">
      {{ itemTitle(item.item) }} · {{ item.region.name }} · 출하 {{ formatDate(item.shipDate) }}<template v-if="item.label"> · {{ item.label }}</template>
    </p>
    <div class="post-sheet__list">
      <button type="button" class="post-sheet__option" data-testid="item-edit" @click="emit('edit')">출하일·메모 고치기</button>
      <button type="button" class="post-sheet__option post-sheet__option--danger" data-testid="item-remove" @click="emit('remove')">이 항목 제거하기</button>
    </div>
    <p class="field-hint">품목·지역은 바꿀 수 없어요. 제거한 뒤 다시 추가하면 그때의 시세가 새 기준가가 돼요.</p>
  </WatchSheet>
</template>
