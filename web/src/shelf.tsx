import { computed, signal } from '@preact/signals'
import { useEffect, useRef } from 'preact/hooks'
import type { Bout } from './data'
import { fighterById, library, live, log, nameOf, person, tapes, user } from './data'
import { beijingTime, DIVISIONS, DIVISION_ORDER, daysUntil, dateZh, fold, titleLabel } from './format'
import { uncovered } from './route'
import { Face, Motif, Poster, Spine, tint, toggleWatched } from './parts'

type Grouping = 'division' | 'fighter' | 'year'
const grouping = signal<Grouping>('division')
const show = signal<'all' | 'todo' | 'seen'>('all')
const query = signal('')

const searchText = computed(() => new Map(tapes.value.map((b) => {
  const e = library.value!.events[b.e]
  return [b.id, fold([nameOf(b.a), nameOf(b.b), person(b.a).n, person(b.b).n, fighterById.value.get(b.a)?.zh ?? '', fighterById.value.get(b.b)?.zh ?? '', e.n, e.l, b.d.slice(0, 4), DIVISIONS[b.v].zh, titleLabel(b)].join(' '))]
})))

interface Group { key: string; head: preact.JSX.Element; bouts: Bout[]; all: Bout[]; first?: number }
const groups = computed<Group[]>(() => {
  const words = query.value.split(/\s+/).map(fold).filter(Boolean)
  const pass = (b: Bout) => (show.value === 'all' || log.value.has(b.id) === (show.value === 'seen')) && words.every((w) => searchText.value.get(b.id)!.includes(w))
  const make = (key: string, all: Bout[], head: (done: number) => preact.JSX.Element, first?: number): Group =>
    ({ key, all, bouts: all.filter(pass), head: head(all.filter((b) => log.value.has(b.id)).length), first })
  const list = tapes.value
  let out: Group[]
  if (grouping.value === 'division') {
    out = DIVISION_ORDER.map((v) => make(v, list.filter((b) => b.v === v), (done) => (
      <div class="divider" style={tint(v)}><strong>{DIVISIONS[v].zh}</strong><Count done={done} total={list.filter((b) => b.v === v).length} /><Motif v={v} small /></div>
    )))
  } else if (grouping.value === 'fighter') {
    out = library.value!.fighters.map((f) => {
      const mine = list.filter((b) => b.a === f.id || b.b === f.id)
      return make(String(f.id), mine, (done) => (
        <a class="divider divider-face" style={tint(f.v)} href={`#/f/${f.id}`}><strong class={f.short.length > 4 ? 'long' : ''}>{f.short}</strong><Count done={done} total={mine.length} />{f.img ? <img src={`./p/${f.id}.webp`} alt="" loading="lazy" /> : null}</a>
      ), f.id)
    })
  } else {
    const years = [...new Set(list.map((b) => b.d.slice(0, 4)))]
    out = years.map((y) => {
      const mine = list.filter((b) => b.d.startsWith(y))
      return make(y, mine, (done) => <div class="divider divider-year"><strong>{y}</strong><Count done={done} total={mine.length} /></div>)
    })
  }
  return out.filter((g) => g.bouts.length)
})

const Count = ({ done, total }: { done: number; total: number }) => <span class="count">{user.value ? `看过 ${done} / ${total}` : `${total} 盘`}</span>

// ---- 今晚看哪盘 ----
const turn = signal(0)
/** 没看过的里面挑：同一对选手先看较早的一场，冠军战和不同量级交替出现。顺序每天换一次。 */
const picks = computed(() => {
  const day = Math.floor((Date.now() + 8 * 3600_000) / 86400_000)
  const score = (b: Bout) => { let x = (b.id * 2654435761 + day * 40503) >>> 0; x ^= x >>> 13; return (Math.imul(x, 1540483477) >>> 0) / 2 ** 32 + (b.ti ? 0.25 : 0) + (b.auto ? -0.2 : 0) }
  const ready = tapes.value.filter((b) => !log.value.has(b.id) && !(b.sr?.[1] ?? []).some((id) => id !== b.id && tapes.value.some((x) => x.id === id && x.d < b.d && !log.value.has(id))))
  const sorted = ready.sort((a, b) => score(b) - score(a))
  const out: Bout[] = []
  while (sorted.length) {
    const next = sorted.findIndex((b) => b.v !== out.at(-1)?.v)
    out.push(...sorted.splice(Math.max(0, next), 1))
  }
  return out
})

export function findLinks(b: Bout) {
  const event = library.value!.events[b.e]
  return [
    ['B 站', `https://search.bilibili.com/all?keyword=${encodeURIComponent(`${event.l.replace('格斗之夜', '')} ${nameOf(b.a)} ${nameOf(b.b)}`)}`],
    ['YouTube', `https://www.youtube.com/results?search_query=${encodeURIComponent(`${person(b.a).n} vs ${person(b.b).n} full fight ${event.l.startsWith('UFC 格') ? '' : event.l}`)}`],
  ] as const
}

function Tonight() {
  const list = picks.value
  if (!list.length) {
    return <section class="tonight done"><h1>架上的带子都看完了</h1><p>新比赛打完会自动上架，也可以在选手页把任意一场放上来。</p></section>
  }
  const b = list[turn.value % list.length]
  const event = library.value!.events[b.e]
  const label = titleLabel(b)
  return (
    <section class="tonight" style={tint(b.v)} aria-label="今晚看这盘">
      {uncovered.value && <Poster key={b.id} b={b} />}
      <div class="tonight-copy">
        <p class="tonight-lead">今晚看这盘</p>
        <h1><a href={`#/t/${b.id}`}><span>{nameOf(b.a)}</span> <span>{nameOf(b.b)}</span></a></h1>
        <p class="tonight-hook">{b.hook ?? autoHook(b)}</p>
        <p class="tonight-meta">{event.l}，{dateZh(b.d)}{event.c && `，${event.c}`}。{DIVISIONS[b.v].zh}{label && label}，{b.n} 个回合。</p>
        <div class="row">
          <button class="button main" type="button" onClick={() => toggleWatched(b.id)}>看完了</button>
          <button class="button" type="button" onClick={() => { turn.value += 1 }}>换一盘</button>
          <span class="find">找录像 {findLinks(b).map(([name, url]) => <a key={name} href={url} target="_blank" rel="noreferrer">{name}</a>)}</span>
        </div>
      </div>
    </section>
  )
}
export const autoHook = (b: Bout) => `${DIVISIONS[b.v].zh}${titleLabel(b) || '比赛'}，最多打 ${b.n} 个回合。${b.fotn ? '这场拿了当晚最佳战斗。' : ''}`

function NextUp() {
  const mine = live.value?.events.filter((e) => e.st !== 'Final' && e.f.some((x) => x.mine)).slice(0, 4) ?? []
  if (!mine.length) return null
  return (
    <section class="next-up" aria-label="名单选手的下一场">
      <h2>接下来谁上场</h2>
      <ul>
        {mine.flatMap((e) => e.f.filter((x) => x.mine).slice(0, 2).map((x) => {
          const when = beijingTime(x.seg === 'Main' && e.main ? e.main : e.s), left = daysUntil(e.s)
          return (
            <li key={x.id}><a href={`#/schedule/${e.id}`} style={tint(x.v)}>
              <span class="pair"><Face id={x.a} /><Face id={x.b} /></span>
              <span><strong>{nameOf(x.a)} 对 {nameOf(x.b)}</strong><span>{when.day} {when.week}，{left <= 0 ? '就是今天' : `还有 ${left} 天`}</span></span>
            </a></li>
          )
        }))}
      </ul>
    </section>
  )
}

const Choice = <T extends string>({ label, value, options }: { label: string; value: { value: T }; options: [T, string][] }) => (
  <div class="choice" role="group" aria-label={label}>
    {options.map(([key, text]) => <button key={key} type="button" aria-pressed={value.value === key} onClick={() => { value.value = key }}>{text}</button>)}
  </div>
)

export function ShelfPage() {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) && !document.querySelector('dialog[open]')) { e.preventDefault(); input.current?.focus() }
    }
    addEventListener('keydown', press)
    return () => removeEventListener('keydown', press)
  }, [])
  const done = tapes.value.filter((b) => log.value.has(b.id)).length
  const pulled = picks.value.length ? picks.value[turn.value % picks.value.length].id : 0
  return (
    <>
      <Tonight />
      <NextUp />
      <section class="shelf-section" aria-label="片架">
        <div class="shelf-head">
          <h2>片架</h2>
          <p>{user.value ? `${tapes.value.length} 盘经典，看过 ${done} 盘。看过的会亮起来。` : `${tapes.value.length} 盘经典比赛。登录后，看过的会亮起来。`}</p>
          <div class="shelf-tools">
            <Choice label="怎么排" value={grouping} options={[['division', '按量级'], ['fighter', '按选手'], ['year', '按年份']]} />
            {user.value && <Choice label="看哪些" value={show} options={[['all', '全部'], ['todo', '没看过'], ['seen', '看过']]} />}
            <input ref={input} class="search" type="search" placeholder="搜选手、赛事、年份" aria-label="搜片架" value={query.value} onInput={(e) => { query.value = e.currentTarget.value }} />
          </div>
        </div>
        {groups.value.length ? (
          <div class="wall">
            {groups.value.map((g) => (
              <div class="bay" key={grouping.value + g.key}>
                {g.head}
                {g.bouts.map((b) => <Spine key={b.id} b={b} first={g.first} pulled={b.id === pulled && grouping.value === 'division'} />)}
              </div>
            ))}
          </div>
        ) : (
          <div class="nothing"><p>架上没有符合条件的带子。</p><button class="button" type="button" onClick={() => { query.value = ''; show.value = 'all' }}>看全部</button></div>
        )}
        <p class="legend"><span class="key key-new" />没看过<span class="key key-seen" />看过<span class="key key-belt" />带脊顶上有色带的是金腰带战</p>
      </section>
    </>
  )
}
