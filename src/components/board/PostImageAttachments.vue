<script setup>
import { computed } from 'vue'
import UiIcon from '@/components/common/UiIcon.vue'
import { IMAGE_ACCEPT_ATTR, POST_IMAGE_MAX } from '@/features/images/imageContract'

/**
 * 게시글 이미지 첨부 칸 (SCRUM-35). 상태·서버 호출은 attachmentManager가 맡고 이 컴포넌트는 표시·조작만 한다.
 * 순서 = 화면 순서 = 저장 시 imageIds 순서. 앞/뒤 버튼으로 바꾼다(끌어 놓기 없음, 키보드로 조작 가능).
 * v5.1(SCRUM-132): 추가 칸 뒤에 사진 칸을 가로로 둔다. 파일 안내 문구(#post-images-hint)는 저장 버튼 아래 PostFormView가 그린다.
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
const used = computed(() => POST_IMAGE_MAX - remaining.value) // 실패한 항목은 장수에 넣지 않는다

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
    <p id="post-images-title" class="post-images__title">사진 (선택 · 최대 {{ POST_IMAGE_MAX }}장)</p>
    <div class="post-images__row">
      <!-- 파일 입력은 화면에서만 숨기고(키보드 초점 유지) 추가 칸(label)이 버튼 모양을 맡는다. -->
      <input
        id="post-images-input"
        class="visually-hidden post-images__input"
        type="file"
        multiple
        :accept="IMAGE_ACCEPT_ATTR"
        :disabled="disabled || remaining === 0"
        :aria-invalid="error ? 'true' : undefined"
        aria-describedby="post-images-title post-images-hint post-images-msg"
        @change="onPick"
      />
      <label for="post-images-input" class="post-images__add">
        <UiIcon name="camera" />
        <span class="visually-hidden">사진 추가</span>
        <span class="post-images__used">{{ used }} / {{ POST_IMAGE_MAX }}</span>
      </label>

      <ol v-if="items.length" class="post-images__list" aria-label="첨부 이미지 (저장 순서)">
        <li v-for="(item, index) in items" :key="item.key" class="post-images__item" :aria-busy="item.status === 'uploading'">
          <div class="post-images__thumb">
            <img v-if="item.previewUrl && item.previewState === 'ready'" :src="item.previewUrl" :alt="`${index + 1}번째 이미지 미리보기`" />
            <span v-else class="post-images__blank" :class="{ 'is-failed': item.status === 'failed' }">
              <UiIcon name="image" :size="20" />
            </span>
            <p class="post-images__status" :class="{ 'is-shown': item.status === 'uploading' || item.status === 'failed' }" role="status">
              {{ STATUS_LABEL[item.status] }}
            </p>
          </div>
          <p class="visually-hidden">{{ index + 1 }}. {{ item.name }} {{ item.previewState === 'error' ? item.previewError : '' }}</p>
          <button
            v-if="item.status !== 'failed'"
            type="button"
            class="post-images__remove"
            :disabled="disabled"
            :aria-label="`${index + 1}번째 사진 지우기`"
            :title="item.status === 'uploading' ? '업로드 취소' : '지우기'"
            @click="manager.remove(item.key)"
          >
            <UiIcon name="close" :size="10" :stroke="2.6" />
          </button>
          <button v-else type="button" class="post-images__remove" :disabled="disabled" @click="manager.dismissFailed(item.key)">
            <UiIcon name="close" :size="10" :stroke="2.6" /><span class="visually-hidden">목록에서 지우기</span>
          </button>
          <div v-if="item.status !== 'failed' && items.length > 1" class="post-images__move">
            <button
              type="button"
              :disabled="disabled || index === 0"
              :aria-label="`${index + 1}번째 이미지를 앞으로`"
              @click="manager.move(item.key, -1)"
            >
              <UiIcon name="back" :size="16" :stroke="2" />
            </button>
            <button
              type="button"
              :disabled="disabled || index === items.length - 1"
              :aria-label="`${index + 1}번째 이미지를 뒤로`"
              @click="manager.move(item.key, 1)"
            >
              <UiIcon name="chev" :size="16" :stroke="2" />
            </button>
          </div>
        </li>
      </ol>
    </div>
    <template v-for="(item, index) in items" :key="item.key">
      <p v-if="item.error" class="field-message field-message--error">{{ index + 1 }}. {{ item.name }} — {{ item.error }}</p>
    </template>
    <p id="post-images-msg" class="field-message field-message--error">{{ error }}</p>
    <p v-if="manager.state.notice" class="field-hint" role="status">{{ manager.state.notice }}</p>
  </div>
</template>

<style scoped>
.post-images__title {
  margin: 0;
  font-size: 0.8125rem;
  font-weight: 500;
  line-height: 16px;
}
.post-images__row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: flex-start;
}
.post-images__list {
  display: contents;
  list-style: none;
}
.post-images__add,
.post-images__thumb {
  width: 72px;
  height: 72px;
  border-radius: 10px;
}
.post-images__add {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border: 1px dashed var(--color-border);
  color: var(--color-sub);
  cursor: pointer;
}
.post-images__used {
  font-size: 0.75rem;
  font-weight: 400;
  line-height: 1;
  color: var(--color-muted);
}
.post-images__input:focus-visible + .post-images__add {
  outline: 3px solid var(--color-focus);
  outline-offset: 2px;
}
.post-images__input:disabled + .post-images__add {
  opacity: 0.5;
  cursor: not-allowed;
}
.post-images__item {
  position: relative;
  width: 72px;
}
.post-images__thumb {
  position: relative;
  overflow: hidden;
  background: var(--color-photo);
}
.post-images__thumb img,
.post-images__blank {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.post-images__blank {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-muted);
}
.post-images__blank.is-failed {
  color: var(--color-up);
}
/* 올리는 중·실패만 사진 위에 보인다. 나머지 상태는 읽어 주기만 한다. */
.post-images__status {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  overflow: hidden;
  clip-path: inset(50%);
}
.post-images__status.is-shown {
  inset: auto 0 0;
  width: auto;
  height: auto;
  clip-path: none;
  background: rgb(26 31 28 / 72%);
  color: #fff;
  font-size: var(--font-size-small);
  text-align: center;
}
.post-images__remove {
  position: absolute;
  top: 4px;
  right: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  min-height: 0;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: rgb(26 31 28 / 60%);
  color: #fff;
  cursor: pointer;
}
.post-images__remove::after {
  content: '';
  position: absolute;
  inset: -13px;
}
/* 순서 버튼은 사진 아래쪽 모서리에 겹쳐 둔다. 보이는 크기는 24px이고 누르는 영역은 44px이다. */
.post-images__move button {
  position: absolute;
  bottom: 4px;
  left: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  min-height: 0;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: rgb(26 31 28 / 60%);
  color: #fff;
  cursor: pointer;
}
.post-images__move button + button {
  right: 4px;
  left: auto;
}
.post-images__move button::after {
  content: '';
  position: absolute;
  inset: -10px -8px;
}
.post-images__move button:disabled,
.post-images__remove:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
@media (min-width: 768px) {
  .post-images__title {
    font-size: 0.875rem;
    line-height: 17px;
  }
  .post-images__row {
    gap: 0.75rem;
  }
  .post-images__add,
  .post-images__thumb {
    width: 96px;
    height: 96px;
    border-radius: 12px;
  }
  .post-images__item {
    width: 96px;
  }
}
</style>
