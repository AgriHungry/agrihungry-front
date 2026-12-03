<script setup>
import { computed } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { env } from '@/config/env'
import { SIGNUP_DOCUMENT_CONTENT } from '@/legal/signupDocumentContent'

/** 가입 문서 원문 화면 (SCRUM-21). 어떤 문서인지는 라우트 meta.document('terms' | 'privacy')가 정한다. 로그인 없이 열린다. */
const route = useRoute()
const kind = computed(() => (route.meta.document === 'privacy' ? 'privacy' : 'terms'))
const content = computed(() => SIGNUP_DOCUMENT_CONTENT[kind.value])
const other = computed(() => (kind.value === 'terms' ? 'privacy' : 'terms'))
const { version, approvedOn, effectiveDate, inForce, paths } = env.signupBundle
const pendingSuffix = inForce ? '' : ' (시행 전)'
</script>

<template>
  <article class="page legal-page" aria-labelledby="page-title">
    <h1 id="page-title" class="page-title">{{ content.title }}{{ pendingSuffix }}</h1>
    <p class="page-eyebrow">문서 버전 {{ version }} · 승인일 {{ approvedOn }} · 시행일 {{ effectiveDate ?? '미정' }}</p>
    <p v-if="!inForce" class="notice">아직 시행 전인 문서입니다. 회원가입에서 동의를 받는 대상이 아닙니다.</p>
    <p>{{ content.summary }}</p>

    <section v-for="section in content.sections" :key="section.heading">
      <h2>{{ section.heading }}</h2>
      <div v-if="section.table" class="legal-table">
        <table>
          <thead>
            <tr>
              <th v-for="column in section.table.columns" :key="column" scope="col">{{ column }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in section.table.rows" :key="row[0]">
              <td v-for="(cell, index) in row" :key="index">{{ cell }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-for="text in section.paragraphs" :key="text">{{ text }}</p>
      <ul v-if="section.items">
        <li v-for="item in section.items" :key="item">{{ item }}</li>
      </ul>
      <p v-for="text in section.after" :key="text">{{ text }}</p>
    </section>

    <p class="form-footer">
      <RouterLink :to="paths[other]">{{ SIGNUP_DOCUMENT_CONTENT[other].title }}{{ pendingSuffix }} 보기</RouterLink>
    </p>
  </article>
</template>
