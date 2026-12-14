<script setup>
import { onBeforeUnmount, ref, watch } from 'vue'
import { isAbortError } from '@/api/ApiError'

/**
 * 인증 사진. imageUrl은 Bearer 토큰이 있어야 읽히는 주소라 <img src>에 넣을 수 없다.
 * load(signal)가 인증된 요청으로 Blob을 받아 오면 blob 주소로 보여 주고, 사진이 바뀌거나 화면을 떠날 때 주소를 해제한다.
 * 실패하면 사진 자리에 안내와 다시 시도 버튼을 둔다(글 기록은 그대로 읽힌다).
 * zoomable이면 사진이 버튼이 되고 누르면 open(blob 주소)을 알린다(크게 보기는 부모가 연다).
 */
const props = defineProps({
  /** (signal) => Promise<Blob> */
  load: { type: Function, required: true },
  /** 사진이 바뀌었는지 알아보는 키 (예: updatedAt). 바뀌면 다시 받는다. */
  version: { type: String, default: '' },
  alt: { type: String, required: true },
  zoomable: { type: Boolean, default: false },
})
const emit = defineEmits(['open'])

const src = ref('')
const state = ref('loading') // loading | ready | error
let controller = null
let current = ''

function release() {
  if (current) URL.revokeObjectURL(current)
  current = ''
  src.value = ''
}
async function run() {
  controller?.abort()
  controller = new AbortController()
  const mine = controller
  release()
  state.value = 'loading'
  try {
    const blob = await props.load(mine.signal)
    if (mine.signal.aborted) return
    current = URL.createObjectURL(blob)
    src.value = current
    state.value = 'ready'
  } catch (error) {
    if (isAbortError(error) || mine.signal.aborted) return
    state.value = 'error'
  }
}
watch(() => props.version, run, { immediate: true })
onBeforeUnmount(() => {
  controller?.abort()
  release()
})
</script>

<template>
  <figure class="ch-photo">
    <button v-if="state === 'ready' && zoomable" type="button" class="ch-photo__zoom" :aria-label="`${alt} 크게 보기`" aria-haspopup="dialog" @click="emit('open', src)">
      <img :src="src" :alt="alt" class="ch-photo__img" />
    </button>
    <img v-else-if="state === 'ready'" :src="src" :alt="alt" class="ch-photo__img" />
    <span v-else-if="state === 'loading'" class="ch-photo__placeholder" role="status"><span class="visually-hidden">사진을 불러오는 중이에요</span></span>
    <span v-else class="ch-photo__placeholder ch-photo__placeholder--error">
      <span class="visually-hidden">사진을 불러오지 못했어요</span>
      <button type="button" class="button button--secondary button--small" @click="run">다시 시도</button>
    </span>
  </figure>
</template>
