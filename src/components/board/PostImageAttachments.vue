<script setup>
import { computed } from 'vue'
import { IMAGE_ACCEPT_ATTR, POST_IMAGE_MAX } from '@/features/images/imageContract'

/**
 * 게시글 이미지 첨부 칸 (SCRUM-35). 상태·서버 호출은 attachmentManager가 맡고 이 컴포넌트는 표시·조작만 한다.
 * 순서 = 화면 순서 = 저장 시 imageIds 순서. 앞/뒤 버튼으로 바꾼다(끌어 놓기 없음, 키보드로 조작 가능).
 */
const props = defineProps({
  /** createAttachmentManager() 결과 (state는 reactive) */
  manager: { type: Object, required: true },
  disabled: { type: Boolean, default: false },
  /** 서버 검증 실패 등 필드 오류 문구 */
  error: { type: String, default: '' },
})

const items = computed(() => props.manager.state.items)
const remaining = computed(() => props.manager.remaining())

const STATUS_LABEL = {
  uploading: '올리는 중…',
  uploaded: '임시 저장됨 (글을 저장하면 첨부)',
  attached: '첨부됨',
  failed: '올리지 못함',
}

function onPick(event) {
  const files = [...(event.target.files ?? [])]
  event.target.value = '' // 같은 파일을 다시 고를 수 있게
  if (files.length) props.manager.add(files)
}
</script>

<template>
  <div class="field post-images">
    <label for="post-images-input">이미지 (선택, 최대 {{ POST_IMAGE_MAX }}장)</label>
    <input
      id="post-images-input"
      class="input"
      type="file"
      multiple
      :accept="IMAGE_ACCEPT_ATTR"
      :disabled="disabled || remaining === 0"
      :aria-invalid="error ? 'true' : undefined"
      aria-describedby="post-images-hint post-images-msg"
      @change="onPick"
    />
    <p id="post-images-hint" class="field-hint">
      JPEG·PNG·WebP, 한 장 20MB(20,000,000바이트) 이하. 형식은 서버가 최종 확인합니다.
      올린 이미지는 글을 저장할 때까지 24시간 보관됩니다. 남은 자리 {{ remaining }}장.
    </p>
    <p id="post-images-msg" class="field-message field-message--error">{{ error }}</p>
    <p v-if="manager.state.notice" class="field-hint" role="status">{{ manager.state.notice }}</p>

    <ol v-if="items.length" class="post-images__list" aria-label="첨부 이미지 (저장 순서)">
      <li v-for="(item, index) in items" :key="item.key" class="post-images__item" :aria-busy="item.status === 'uploading'">
        <div class="post-images__thumb">
          <img v-if="item.previewUrl && item.previewState === 'ready'" :src="item.previewUrl" :alt="`${index + 1}번째 이미지 미리보기`" />
          <span v-else-if="item.previewState === 'loading' || item.status === 'uploading'" class="muted">불러오는 중…</span>
          <span v-else-if="item.previewState === 'error'" class="muted">{{ item.previewError }}</span>
          <span v-else-if="item.previewState === 'unavailable'" class="muted">미리보기를 표시할 수 없습니다</span>
          <span v-else class="muted">미리보기 없음</span>
        </div>
        <div class="post-images__info">
          <p class="post-images__name">{{ index + 1 }}. {{ item.name }}</p>
          <p class="field-hint" role="status">{{ STATUS_LABEL[item.status] }}</p>
          <p v-if="item.error" class="field-message field-message--error">{{ item.error }}</p>
          <div class="toolbar">
            <template v-if="item.status !== 'failed'">
              <button
                type="button"
                class="button button--secondary"
                :disabled="disabled || index === 0"
                :aria-label="`${index + 1}번째 이미지를 앞으로`"
                @click="manager.move(item.key, -1)"
              >
                ↑ 앞으로
              </button>
              <button
                type="button"
                class="button button--secondary"
                :disabled="disabled || index === items.length - 1"
                :aria-label="`${index + 1}번째 이미지를 뒤로`"
                @click="manager.move(item.key, 1)"
              >
                ↓ 뒤로
              </button>
              <button
                type="button"
                class="button button--secondary"
                :disabled="disabled"
                :aria-label="`${index + 1}번째 이미지 빼기`"
                @click="manager.remove(item.key)"
              >
                {{ item.status === 'uploading' ? '업로드 취소' : '빼기' }}
              </button>
            </template>
            <button
              v-else
              type="button"
              class="button button--secondary"
              :disabled="disabled"
              @click="manager.dismissFailed(item.key)"
            >
              목록에서 지우기
            </button>
          </div>
        </div>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.post-images__list {
  list-style: none;
  padding: 0;
  margin: 0.5rem 0 0;
  display: grid;
  gap: 0.75rem;
}
.post-images__item {
  display: flex;
  gap: 0.75rem;
  align-items: flex-start;
}
.post-images__thumb {
  width: 96px;
  height: 96px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius);
  overflow: hidden;
  font-size: var(--font-size-small);
  text-align: center;
}
.post-images__thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.post-images__info {
  flex: 1;
  min-width: 0;
}
.post-images__name {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
