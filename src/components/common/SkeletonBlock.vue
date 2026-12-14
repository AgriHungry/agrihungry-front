<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { startSkeletonDelay } from '@/features/ui/skeletonDelay'

/**
 * 첫 진입의 불러오는 중 뼈대 (SCRUM-128). 다시 불러올 때는 쓰지 않는다(이전 내용 유지: features/ui/heldView.js).
 * - 화면에는 막대만 보이고(장식, aria-hidden), 보조 기술에는 label을 읽어 준다.
 * - 처음 150ms는 같은 높이의 빈 자리다(is-waiting). 그 안에 응답이 오면 막대가 한 번도 보이지 않는다.
 * - reserve=false는 결과가 없을 수도 있는 구역(내 챌린지)용이다: 150ms 전에는 자리도 잡지 않는다.
 * 모양은 base.css의 .sk-*. variant: price-list | segment | posts | chart | summary | prediction | challenge | line
 *   | post-rows | post-detail | comments | post-form (SCRUM-132) | profile | members | notifications (SCRUM-134)
 */
const props = defineProps({
  variant: { type: String, required: true },
  label: { type: String, default: '불러오는 중입니다…' },
  /** 줄·칸 수 */
  count: { type: Number, default: 6 },
  reserve: { type: Boolean, default: true },
})

const elapsed = ref(false)
let cancel = null
onMounted(() => {
  cancel = startSkeletonDelay(() => (elapsed.value = true))
})
onBeforeUnmount(() => cancel?.())
</script>

<template>
  <div
    v-if="props.reserve || elapsed"
    class="skeleton-block"
    :class="[`skeleton-block--${props.variant}`, { 'is-waiting': !elapsed }]"
    role="status"
    aria-busy="true"
    data-state="loading"
  >
    <span class="visually-hidden">{{ props.label }}</span>
    <div class="skeleton-block__shape" aria-hidden="true">
      <div v-for="n in props.count" :key="n" class="sk-item">
        <span class="sk-bar sk-bar--a"></span>
        <span class="sk-bar sk-bar--b"></span>
        <span class="sk-bar sk-bar--c"></span>
        <span class="sk-bar sk-bar--d"></span>
      </div>
    </div>
  </div>
</template>
