<script setup>
/** v5.1 시안의 선 아이콘 (SCRUM-132). 장식이라 읽지 않는다. 뜻은 옆의 글자(또는 숨긴 글자)가 전한다. */
const PATHS = {
  back: 'M15 6l-6 6 6 6',
  chev: 'M9 6l6 6-6 6',
  first: 'M11 7l-5 5 5 5M18 7l-5 5 5 5',
  last: 'M13 7l5 5-5 5M6 7l5 5-5 5',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5',
  image: 'M4 5h16v14H4zM8.5 9a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM20 15l-4.5-4.5L7 19',
  plus: 'M12 5v14M5 12h14',
  pen: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  heart: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z',
  comment: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  more: 'M12 5h.01M12 12h.01M12 19h.01',
  close: 'M6 6l12 12M18 6L6 18',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
  user: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  link: 'M10 14a4 4 0 0 0 6 .5l3-3a4 4 0 0 0-6-6l-1.5 1.5M14 10a4 4 0 0 0-6-.5l-3 3a4 4 0 0 0 6 6l1.5-1.5',
  share: 'M12 3v13M7 8l5-5 5 5M5 14v6h14v-6',
}
defineProps({
  name: { type: String, required: true },
  size: { type: Number, default: 24 },
  stroke: { type: Number, default: 1.8 },
})
</script>

<template>
  <svg class="ui-icon" viewBox="0 0 24 24" :width="size" :height="size" aria-hidden="true" focusable="false">
    <path :d="PATHS[name]" fill="none" stroke="currentColor" :stroke-width="stroke" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
</template>
