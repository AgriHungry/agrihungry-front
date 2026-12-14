/**
 * 목록·상세·댓글의 짧은 시각 (v5.1 시안: "12분 전", "어제", "12.12"). 정확한 시각은 <time>의 title에 둔다.
 * 날짜의 경계는 한국 시간이다. 해석할 수 없으면 빈 문자열이다.
 */
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' })
const MINUTE = 60_000
const HOUR = 60 * MINUTE

export function formatListDate(value, now = Date.now()) {
  const ms = Date.parse(value ?? '')
  if (Number.isNaN(ms)) return ''
  const elapsed = now - ms
  const [year, month, day] = DAY.format(ms).split('-')
  const today = DAY.format(now)
  if (elapsed > -MINUTE && elapsed < MINUTE) return '방금'
  if (elapsed > 0 && elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)}분 전`
  const sameDay = today === `${year}-${month}-${day}`
  if (elapsed > 0 && sameDay) return `${Math.floor(elapsed / HOUR)}시간 전`
  if (elapsed > 0 && DAY.format(now - 24 * HOUR) === `${year}-${month}-${day}`) return '어제'
  return today.startsWith(year) ? `${month}.${day}` : `${year}.${month}.${day}`
}
