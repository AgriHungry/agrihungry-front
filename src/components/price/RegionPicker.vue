<script setup>
import { computed, ref } from 'vue'

/**
 * 지역 칩 (B1·B2 공통). I-0 응답 순서의 앞 5곳은 항상 보이고 나머지는 "더 보기"로 편다 (SCRUM-98).
 * 선택된 지역은 접힌 상태에서도 보인다. 지역 코드는 하드코딩하지 않고 응답 순서만 쓴다.
 */
const VISIBLE_COUNT = 5

const props = defineProps({
  regions: { type: Array, required: true },
  selected: { type: String, default: null },
})
const emit = defineEmits(['select'])

const expanded = ref(false)
const collapsible = computed(() => props.regions.length > VISIBLE_COUNT)
const shown = computed(() =>
  expanded.value || !collapsible.value
    ? props.regions
    : props.regions.filter((r, i) => i < VISIBLE_COUNT || r.regionCode === props.selected),
)
</script>

<template>
  <fieldset class="field field--regions region-group">
    <legend>지역</legend>
    <button
      v-for="r in shown"
      :key="r.regionCode"
      type="button"
      class="region-chip"
      :aria-pressed="r.regionCode === selected ? 'true' : 'false'"
      @click="r.regionCode !== selected && emit('select', r.regionCode)"
    >
      {{ r.name }}
    </button>
    <button
      v-if="collapsible"
      type="button"
      class="region-more"
      :aria-expanded="expanded ? 'true' : 'false'"
      @click="expanded = !expanded"
    >
      <span class="visually-hidden">지역 </span>{{ expanded ? '접기' : '더 보기' }}
    </button>
  </fieldset>
</template>
