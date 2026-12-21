<script setup>
import { computed, nextTick, ref } from 'vue'
import RegionSheet from './RegionSheet.vue'

/**
 * 지역 고르기 (홈·가격 공통, v5.1 수정 시안 SCRUM-156 "B안"): 현재 지역 이름과 "지역 바꾸기" 버튼 하나. 누르면 지역 선택 창(RegionSheet)이 열리고,
 * 고르면 창이 닫히고 그 지역으로 바뀐다(select 이벤트). 지역 목록·순서는 I-0 응답 그대로다(코드·이름을 코드에 적지 않는다).
 * 닫힌 뒤(고른 경우 포함) 초점은 이 버튼으로 돌아온다. 같은 지역을 다시 고르면 창만 닫는다.
 * heading(SCRUM-167, 홈 카드 제목): 테두리 상자 대신 "[지역 이름 ⌄]" 글자 버튼 하나만 그린다(제목 안에 놓는다). 버튼의 이름은 "지역 바꾸기, 현재 강릉" 꼴이고
 * 창·초점·select 이벤트는 같다. 가격 화면은 heading 없이 지금 모양 그대로다.
 */
const props = defineProps({
  regions: { type: Array, required: true },
  selected: { type: String, default: null },
  heading: { type: Boolean, default: false },
})
const emit = defineEmits(['select'])

const open = ref(false)
const button = ref(null)
const current = computed(() => props.regions.find((r) => r.regionCode === props.selected) ?? null)

async function close() {
  open.value = false
  await nextTick()
  button.value?.focus()
}
function pick(regionCode) {
  if (regionCode !== props.selected) emit('select', regionCode)
  close()
}
/** 바깥(예: 가격 기록 없음 안내의 "다른 지역 눌러보기")에서 창을 연다 */
function show() {
  open.value = true
}
defineExpose({ show, focus: () => button.value?.focus() })
</script>

<template>
  <span v-if="heading" class="region-picker region-picker--heading">
    <button
      ref="button"
      type="button"
      class="region-title"
      aria-haspopup="dialog"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-label="`지역 바꾸기, 현재 ${current?.name ?? '지역 선택'}`"
      @click="show"
    >
      <span class="region-title__name" aria-hidden="true">{{ current?.name ?? '지역 선택' }}</span>
      <svg class="region-title__chevron" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
        <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </button>
    <!-- 제목(h2) 안에 대화상자를 두면 제목의 글자 속성이 창 안으로 상속되고 제목의 일부로 읽힌다. body로 옮겨 그린다(서버 렌더링에서는 창이 닫혀 있어 그릴 것이 없다). -->
    <Teleport to="body">
      <RegionSheet v-if="open" :regions="regions" :selected="selected" @select="pick" @close="close" />
    </Teleport>
  </span>
  <div v-else class="region-picker">
    <button
      ref="button"
      type="button"
      class="region-button"
      aria-haspopup="dialog"
      :aria-expanded="open ? 'true' : 'false'"
      @click="show"
    >
      <span class="region-button__name"><span class="visually-hidden">선택한 지역: </span>{{ current?.name ?? '지역 선택' }}</span>
      <span class="region-button__action">
        <span class="region-button__action-text">지역 바꾸기</span>
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">
          <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </span>
    </button>
    <RegionSheet v-if="open" :regions="regions" :selected="selected" @select="pick" @close="close" />
  </div>
</template>
