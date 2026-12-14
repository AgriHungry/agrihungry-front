<script setup>
import { nextTick, onMounted, ref, watch } from 'vue'

/**
 * 지역 세그먼트 (홈·가격·작물 추가 공통, v5.1 SCRUM-128). I-0 응답의 순서·개수를 그대로 쓴다(코드·이름을 코드에 적지 않는다).
 * 767px 이하는 가로로 넘기고(오른쪽이 잘려 보인다) 768px 이상은 모두 한 줄이다(base.css).
 * 버튼 묶음(fieldset "지역", 선택은 aria-pressed). 좌우 화살표·Home·End로 옮겨 다니고 Enter·Space(버튼 기본 동작)로 고른다:
 * 화살표마다 고르면 지나가는 지역마다 요청이 나가므로 이동과 선택을 나눈다.
 */
const props = defineProps({
  regions: { type: Array, required: true },
  selected: { type: String, default: null },
})
const emit = defineEmits(['select'])

const scroller = ref(null)
const chips = () => [...(scroller.value?.querySelectorAll?.('.region-chip') ?? [])]

/** 선택한 지역이 가운데 오도록 세그먼트만 옮긴다(scrollIntoView는 화면 전체를 움직일 수 있다). */
function reveal() {
  const box = scroller.value
  const chip = chips().find((el) => el.getAttribute?.('aria-pressed') === 'true')
  if (!box || !chip) return
  box.scrollLeft = chip.offsetLeft - (box.clientWidth - chip.offsetWidth) / 2
}
onMounted(reveal)
watch(
  () => [props.selected, props.regions],
  async () => {
    await nextTick()
    reveal()
  },
)

function onKeydown(event) {
  const list = chips()
  const index = list.indexOf(event.target)
  if (index < 0) return
  const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: list.length - 1 }[event.key]
  if (next === undefined) return
  event.preventDefault()
  list[Math.min(list.length - 1, Math.max(0, next))]?.focus()
}
</script>

<template>
  <fieldset class="field field--regions region-group">
    <legend>지역</legend>
    <div ref="scroller" class="region-scroll" @keydown="onKeydown">
      <button
        v-for="r in props.regions"
        :key="r.regionCode"
        type="button"
        class="region-chip"
        :aria-pressed="r.regionCode === selected ? 'true' : 'false'"
        @click="r.regionCode !== selected && emit('select', r.regionCode)"
      >
        {{ r.name }}
      </button>
    </div>
  </fieldset>
</template>
