/** SCRUM-136: 좁은 차트에서도 "오늘" 눈금이 남는지 (날짜 눈금 고르기). */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { DATE_LABEL_W, pickDateTicks, TODAY_LABEL_W } from '../src/features/prices/chartTicks.js'

const start = { date: '2026-06-19', x: 46, width: DATE_LABEL_W, anchor: 'start' }
const today = (x) => ({ date: '2026-12-15', x, width: TODAY_LABEL_W, anchor: 'middle' })
const end = { date: '2027-01-11', x: 286, width: DATE_LABEL_W, anchor: 'end' }
const middle = { date: '2026-09-17', x: 140, width: DATE_LABEL_W, anchor: 'middle' }
const dates = (ticks) => ticks.map((t) => t.date)

describe('차트 날짜 눈금', () => {
  it('자리가 있으면 시작·가운데·오늘·끝을 날짜순으로 모두 보인다', () => {
    assert.deepEqual(dates(pickDateTicks([start, today(228), end, middle])), [start.date, middle.date, '2026-12-15', end.date])
  })

  it('"오늘"이 끝 날짜와 겹치면 "오늘"을 남기고 끝 날짜를 뺀다', () => {
    assert.deepEqual(dates(pickDateTicks([start, today(254), end, middle])), [start.date, middle.date, '2026-12-15'])
  })

  it('가운데 눈금이 "오늘"과 겹치면 가운데를 뺀다', () => {
    assert.deepEqual(dates(pickDateTicks([start, today(160), end, middle])), [start.date, '2026-12-15', end.date])
  })

  it('같은 날짜는 한 번만 쓴다', () => {
    assert.deepEqual(dates(pickDateTicks([start, { ...start, x: 200 }])), [start.date])
  })
})
