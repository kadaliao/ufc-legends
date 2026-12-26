import { computed, signal } from '@preact/signals'

/** 地址都写在 # 后面：#/ 片架，#/fighters 选手，#/f/编号，#/schedule 赛程，#/log 记录，#/t/编号 抽出一盘带子。 */
const parse = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean)
const parts = signal(parse())
const under = signal<string[]>(parts.value[0] === 't' ? [] : parts.value)

export const page = computed(() => ({ name: under.value[0] ?? '', id: Number(under.value[1]) || 0 }))
export const tapeId = computed(() => (parts.value[0] === 't' ? Number(parts.value[1]) || 0 : 0))

/** 从链接直接打开一盘带子时，等带子放回去再下载背后的首页大图。 */
export const uncovered = signal(!tapeId.value)

function apply() {
  const next = parse()
  const same = next.join('/') === under.value.join('/')
  parts.value = next
  if (next[0] !== 't') uncovered.value = true
  if (next[0] !== 't' && !same) {
    under.value = next
    scrollTo(0, 0)
  }
}

const calm = matchMedia('(prefers-reduced-motion: reduce)')
addEventListener('hashchange', () => {
  const tape = tapeId.value || (parse()[0] === 't' ? Number(parse()[1]) : 0)
  if (!document.startViewTransition || calm.matches || !tape) return apply()
  // 带子从架子上抽出来变成封面，放回去时反过来
  const spine = () => [...document.querySelectorAll<HTMLElement>(`[data-spine="${tape}"]`)].find((x) => { const r = x.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight })
  const opening = !tapeId.value
  const from = opening ? spine() : undefined
  if (from) from.style.viewTransitionName = 'tape'
  const change = document.startViewTransition(async () => {
    if (from) from.style.viewTransitionName = ''
    apply()
    await new Promise((done) => setTimeout(done, 30))
    const to = opening ? undefined : spine()
    if (to) { to.style.viewTransitionName = 'tape'; change.finished.finally(() => { to.style.viewTransitionName = '' }) }
  })
})

export function closeTape() {
  location.replace('#/' + under.value.join('/'))
}
