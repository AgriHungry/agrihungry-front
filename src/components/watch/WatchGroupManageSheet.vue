<script setup>
import WatchSheet from './WatchSheet.vue'

/**
 * 그룹 관리 시트 (SCRUM-119, 기획 4장: 게시글 PostManageSheet 패턴). 이름 바꾸기와 그룹 삭제를 고른다.
 * 실제 요청은 부모가 이름 시트·확인 창을 열어 한다.
 */
defineProps({
  groupName: { type: String, required: true },
  itemCount: { type: Number, required: true },
})
const emit = defineEmits(['rename', 'delete', 'close'])
</script>

<template>
  <WatchSheet title="그룹 관리" @close="emit('close')">
    <p class="watch-sheet__sub">{{ groupName }} · 작물 {{ itemCount }}개</p>
    <div class="post-sheet__list">
      <button type="button" class="post-sheet__option" data-testid="manage-rename" @click="emit('rename')">그룹 이름 바꾸기</button>
      <button type="button" class="post-sheet__option post-sheet__option--danger" data-testid="manage-delete" @click="emit('delete')">그룹 삭제하기</button>
    </div>
  </WatchSheet>
</template>
