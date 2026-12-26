import { signal } from '@preact/signals'
import { useEffect, useMemo, useState } from 'preact/hooks'
import type { Bout, CardBout, CardEvent, Fighter } from './data'
import { airState, api, boutById, fighterById, library, live, log, nameOf, peek, revealed, status, tapes, user } from './data'
import { age, ago, beijingTime, cm, daysUntil, DIVISIONS, DIVISION_ORDER, duration, isDecision, methodLabel, RATINGS, recordText, resultLine, roundName, seconds, stampDate, titleLabel } from './format'
import { Dialog, Face, loginOpen, Motif, problem, say, Sealed, tint, WatchButton } from './parts'

// ---- 选手 ----
const crowd = signal<'all' | 'active' | 'cn' | 'legend'>('all')
const isActive = (f: Fighter) => f.ranks.length > 0 || (f.last ?? '') > new Date(Date.now() - 400 * 86400_000).toISOString().slice(0, 10) || library.value!.bouts.some((b) => b.w === undefined && (b.a === f.id || b.b === f.id))
const boutsOf = (id: number) => library.value!.bouts.filter((b) => b.a === id || b.b === id)
/** 最近两个月打过、还没拆封的比赛：这时战绩和排名都会剧透。 */
const spoiler = (f: Fighter) => {
  const since = new Date(Date.now() - 60 * 86400_000).toISOString().slice(0, 10)
  return boutsOf(f.id).find((b) => b.w !== undefined && b.d > since && !revealed(b.id))
}
const rankText = (f: Fighter) => f.ranks.filter((r) => (r.meta ?? 1) > 0 && (r.media ?? 1) > 0).map((r) => `${DIVISIONS[r.v].zh}${r.meta === r.media ? `第 ${r.meta}` : [r.meta && `算法榜第 ${r.meta}`, r.media && `媒体榜第 ${r.media}`].filter(Boolean).join('、')}`).join('；')

export function FightersPage() {
  const [adding, setAdding] = useState(false)
  const pass = { all: () => true, active: isActive, cn: (f: Fighter) => f.tags.includes('中国'), legend: (f: Fighter) => f.tags.includes('传奇') }[crowd.value]
  const list = library.value!.fighters.filter(pass)
  return (
    <section class="page">
      <div class="page-head">
        <h1>选手</h1>
        <div class="choice" role="group" aria-label="看哪些选手">
          {([['all', '全部'], ['active', '现役'], ['cn', '中国'], ['legend', '传奇']] as const).map(([k, t]) => <button key={k} type="button" aria-pressed={crowd.value === k} onClick={() => { crowd.value = k }}>{t}</button>)}
        </div>
        {user.value && <button class="button" type="button" onClick={() => setAdding(true)}>添加选手</button>}
      </div>
      <div class="roster">
        {list.map((f) => {
          const mine = tapes.value.filter((b) => b.a === f.id || b.b === f.id), done = mine.filter((b) => log.value.has(b.id)).length
          return (
            <a key={f.id} class="card" style={tint(f.v)} href={`#/f/${f.id}`}>
              <Motif v={f.v} small />
              {f.img ? <img class="card-man" src={`./p/${f.id}.webp`} alt="" loading="lazy" /> : null}
              <span class="card-copy">
                <strong>{f.short}</strong>
                <span>{f.champ && !spoiler(f) ? `${DIVISIONS[f.champ].zh}冠军` : DIVISIONS[f.v].zh}</span>
                <span class="mini" aria-label={user.value ? `经典看过 ${done} 场，共 ${mine.length} 场` : `${mine.length} 场经典`}>{mine.map((b) => <i key={b.id} class={log.value.has(b.id) ? 'on' : ''} />)}</span>
              </span>
            </a>
          )
        })}
      </div>
      <AddFighter open={adding} onClose={() => setAdding(false)} />
    </section>
  )
}

interface Found { id: number; name: string; record: number[]; fights: number }
function AddFighter({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState(''), [found, setFound] = useState<Found[] | null>(null), [pick, setPick] = useState<Found | null>(null), [zh, setZh] = useState('')
  useEffect(() => { if (!open) { setQ(''); setFound(null); setPick(null); setZh('') } }, [open])
  useEffect(() => {
    if (q.trim().length < 2) { setFound(null); return }
    const timer = setTimeout(() => { api<{ people: Found[] }>(`/people?q=${encodeURIComponent(q)}`).then((x) => setFound(x.people)).catch((e) => say(problem(e))) }, 250)
    return () => clearTimeout(timer)
  }, [q])
  const add = async () => {
    try {
      await api('/override', 'PUT', { kind: 'roster', key: pick!.id, value: zh.trim() || '1' })
      onClose(); say(`${zh.trim() || pick!.name} 加进来了，一分钟内出现，照片稍后补上`)
    } catch (e) { say(problem(e)) }
  }
  return (
    <Dialog open={open} onClose={onClose} label="添加选手" class="small-dialog">
      <h2>添加选手</h2>
      {!pick ? (
        <>
          <label>英文名<input value={q} autofocus placeholder="例如 Aspinall" onInput={(e) => setQ(e.currentTarget.value)} /></label>
          <ul class="found">
            {found?.map((p) => { const have = fighterById.value.has(p.id); return <li key={p.id}><button type="button" disabled={have} onClick={() => setPick(p)}><strong>{p.name}</strong><span>{have ? '已经在名单里' : `${recordText(p.record)}，UFC 数据库里有 ${p.fights} 场`}</span></button></li> })}
            {found?.length === 0 && <li>没找到，试试只输姓氏。</li>}
          </ul>
        </>
      ) : (
        <>
          <p>{pick.name}，{recordText(pick.record)}</p>
          <label>中文名（可以不填）<input value={zh} autofocus maxLength={20} onInput={(e) => setZh(e.currentTarget.value)} /></label>
          <div class="row"><button class="button main" type="button" onClick={add}>添加</button><button class="button quiet" type="button" onClick={() => setPick(null)}>重新选</button></div>
        </>
      )}
    </Dialog>
  )
}

export function FighterPage({ id }: { id: number }) {
  const f = fighterById.value.get(id)
  const [only, setOnly] = useState<'all' | 'tape'>('all')
  const [removing, setRemoving] = useState(false)
  if (!f) return <section class="page"><h1>名单里没有这位选手</h1><p><a href="#/fighters">看全部选手</a></p></section>
  const mine = boutsOf(id), done = mine.filter((b) => b.w !== undefined), next = mine.filter((b) => b.w === undefined).reverse()
  const seen = done.filter((b) => log.value.has(b.id)).length, hide = spoiler(f)
  const facts: [string, string][] = [
    ['国籍', f.nat], ['年龄', age(f.dob)], ['身高', cm(f.ht)], ['臂展', cm(f.rc)], ['站架', { Orthodox: '右架（正架）', Southpaw: '左架（反架）', Switch: '左右切换' }[f.st ?? ''] ?? ''], ['团队', f.team],
  ]
  const remove = async () => {
    try { await api('/override', 'PUT', { kind: 'roster', key: f.id, value: '0' }); setRemoving(false); say('一分钟内会移出名单，观看记录还留着') } catch (e) { say(problem(e)) }
  }
  const years = [...new Set(done.filter((b) => only === 'all' || b.s).map((b) => b.d.slice(0, 4)))]
  return (
    <>
      <section class="fighter-head" style={tint(f.v)}>
        <Motif v={f.v} />
        {f.img ? <img class="fighter-man" src={`./p/${f.id}.webp`} alt={f.zh} /> : null}
        <div class="fighter-copy">
          <h1>{f.short}</h1>
          <p class="fighter-en">{f.n}{f.zh !== f.short && f.zh !== f.n && `，${f.zh}`}{(f.nickZh || f.nick) && `，外号“${f.nickZh || f.nick}”`}</p>
          {hide ? (
            <p class="fighter-rec veiled">最近一场的结果你还没看，战绩和排名先藏着。<button class="link" type="button" onClick={() => peek([hide.id])}>直接显示</button></p>
          ) : (
            <>
              <p class="fighter-rec">{recordText(f.rec)}</p>
              <p>{[f.champ && `现任${DIVISIONS[f.champ].zh}冠军`, rankText(f), f.title[0] + f.title[1] > 0 && `金腰带战 ${f.title[0]} 胜 ${f.title[1]} 负`].filter(Boolean).join('；') || '不在现役排名里'}</p>
            </>
          )}
          {f.style && <p class="fighter-style">{f.style}。</p>}
        </div>
      </section>
      <section class="page fighter-body">
        <aside>
          {next.map((b) => { const e = library.value!.events[b.e], t = beijingTime(e.s); return (
            <a class="next-fight" key={b.id} href={`#/schedule/${b.e}`} style={tint(b.v)}><Face id={b.a === id ? b.b : b.a} size={56} /><span><strong>下一场对 {nameOf(b.a === id ? b.b : b.a)}</strong><span>{e.l}，{t.day}，还有 {Math.max(0, daysUntil(e.s))} 天{titleLabel(b) && `，${titleLabel(b)}`}</span></span></a>
          ) })}
          <dl class="facts">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}{f.honors && <div><dt>荣誉</dt><dd>{f.honors}</dd></div>}</dl>
          {user.value && <p class="manage"><button class="link" type="button" onClick={() => setRemoving(true)}>移出名单</button></p>}
        </aside>
        <div>
          <div class="page-head">
            <h2>生涯比赛</h2>
            <div class="choice" role="group" aria-label="看哪些比赛"><button type="button" aria-pressed={only === 'all'} onClick={() => setOnly('all')}>全部 {done.length}</button><button type="button" aria-pressed={only === 'tape'} onClick={() => setOnly('tape')}>经典 {done.filter((b) => b.s).length}</button></div>
            {user.value && <p class="muted">看过 {seen} 场</p>}
          </div>
          {years.map((y) => (
            <div class="year" key={y}><h3>{y}</h3><ul>{done.filter((b) => b.d.startsWith(y) && (only === 'all' || b.s)).map((b) => <CareerRow key={b.id} b={b} me={id} />)}</ul></div>
          ))}
        </div>
      </section>
      <Dialog open={removing} onClose={() => setRemoving(false)} label="移出名单" class="small-dialog">
        <h2>把{f.short}移出名单？</h2><p>不再跟踪这位选手的新比赛，只属于这位选手的带子会从架上拿走。你的观看记录不会删，以后可以再加回来。</p>
        <div class="row"><button class="button main" type="button" onClick={remove}>移出名单</button><button class="button quiet" type="button" onClick={() => setRemoving(false)}>留着</button></div>
      </Dialog>
    </>
  )
}

function CareerRow({ b, me }: { b: Bout; me: number }) {
  const other = b.a === me ? b.b : b.a, e = library.value!.events[b.e]
  const outcome = b.w === me ? '胜' : b.w ? '负' : b.draw ? '平' : '无'
  return (
    <li class={b.s ? 'on-shelf' : ''} style={tint(b.v)}>
      <WatchButton id={b.id} />
      <a class="career-main" href={`#/t/${b.id}`}><Face id={other} size={40} /><span><strong>{nameOf(other)}</strong><span>{e.l}{titleLabel(b) && `，${titleLabel(b)}`}</span></span></a>
      <span class="career-result"><Sealed b={b} small><span class={`chip ${b.w === me ? 'win' : ''}`}>{outcome}</span><span>{methodLabel(b)}{b.r ? `，${isDecision(b) ? `${b.r} 回合` : `${roundName(b.r)} ${b.t}`}` : ''}</span></Sealed></span>
    </li>
  )
}

// ---- 赛程 ----
export function SchedulePage({ id }: { id: number }) {
  const events = live.value?.events ?? []
  const coming = events.filter((e) => e.st !== 'Final'), over = events.filter((e) => e.st === 'Final')
  const [open, setOpen] = useState<number | null>(null)
  const chosen = open ?? (id || coming[0]?.id)
  useEffect(() => { setOpen(null); if (id) document.getElementById(`event-${id}`)?.scrollIntoView({ block: 'start' }) }, [id])
  return (
    <section class="page">
      <div class="page-head"><h1>赛程</h1><p class="muted">时间都是北京时间。{ago(status.value?.checked ?? null)}，比赛进行时每 15 秒刷新。</p></div>
      <div class="events">{coming.map((e) => <EventCard key={e.id} e={e} open={chosen === e.id} onToggle={() => setOpen(chosen === e.id ? -1 : e.id)} />)}</div>
      <h2 class="over-title">刚打完的</h2>
      <div class="events">{over.map((e) => <EventCard key={e.id} e={e} open={chosen === e.id} onToggle={() => setOpen(chosen === e.id ? -1 : e.id)} />)}</div>
    </section>
  )
}

function EventCard({ e, open, onToggle }: { e: CardEvent; open: boolean; onToggle: () => void }) {
  const start = beijingTime(e.s), main = e.main ? beijingTime(e.main) : null, left = daysUntil(e.s), over = e.st === 'Final'
  const top = e.f[0], running = airState(e)
  const sealed = over ? e.f.filter((x) => !revealed(x.id)) : []
  const segments = [['Main', '主赛'], ['Prelims1', '副赛'], ['Prelims2', '早场副赛'], ['', e.f.some((x) => x.seg) ? '其余对阵' : '对阵']] as const
  const known = new Set<string>(segments.map(([k]) => k))
  return (
    <article class="event" id={`event-${e.id}`} style={top ? tint(top.v) : undefined}>
      <button class="event-head" type="button" aria-expanded={open} onClick={onToggle}>
        <span class="event-date"><strong>{start.day}</strong><span>{start.week}</span></span>
        <span class="event-name"><strong>{top ? `${nameOf(top.a)} 对 ${nameOf(top.b)}` : e.n}</strong><span>{e.l}{e.c && `，${e.c}`}{!over && main && `，主赛 ${main.day !== start.day ? main.day + ' ' : ''}${main.time} 开始`}</span></span>
        <span class="event-left">{running ? <b class="on-air">{running}</b> : over ? '已结束' : left <= 0 ? '今天' : `还有 ${left} 天`}</span>
      </button>
      {open && (
        <div class="event-card">
          {over && sealed.length > 0 && <p class="unseal">结果都封着。<button class="link" type="button" onClick={() => peek(sealed.map((x) => x.id))}>一次全拆开</button></p>}
          {segments.map(([key, title]) => {
            const list = e.f.filter((x) => x.seg === key || (key === '' && !known.has(x.seg)))
            return list.length ? <div key={key}><h3>{title}</h3><ul>{list.map((x) => <CardRow key={x.id} x={x} e={e} />)}</ul></div> : null
          })}
        </div>
      )}
    </article>
  )
}

function CardRow({ x, e }: { x: CardBout; e: CardEvent }) {
  const now = e.live?.f === x.id, title = titleLabel(x)
  const row = (
    <>
      <span class="vs"><Face id={x.a} size={36} /><strong>{nameOf(x.a)}</strong></span><span class="vs-mid">对</span><span class="vs"><strong>{nameOf(x.b)}</strong><Face id={x.b} size={36} /></span>
      <span class="vs-what">{DIVISIONS[x.v].zh}{title && title !== '头条主赛' && `，${title}`}</span>
    </>
  )
  return (
    <li class={`${x.mine ? 'mine' : ''}${now ? ' now' : ''}`} style={tint(x.v)}>
      {boutById.value.has(x.id) ? <a class="vs-row" href={`#/t/${x.id}`}>{row}</a> : <span class="vs-row">{row}</span>}
      <span class="vs-end">
        {now ? <b class="on-air">{roundName(e.live!.r)} {e.live!.t}</b> : x.w !== undefined ? <Sealed b={x} small><span class="outcome"><strong>{resultLine(x)}</strong><span>{methodLabel(x)}{x.r && !isDecision(x) ? `，${roundName(x.r)} ${x.t}` : ''}</span></span></Sealed> : null}
      </span>
    </li>
  )
}

// ---- 记录 ----
export function LogPage() {
  const entries = useMemo(() => [...log.value.values()].filter((x) => boutById.value.has(x.bout)).sort((a, b) => b.at - a.at), [log.value, library.value])
  if (!user.value) {
    return <section class="page"><h1>记录</h1><p>登录后，这里会按月份列出你看过的每一场、评价和感想。</p><button class="button main" type="button" onClick={() => { loginOpen.value = true }}>登录</button></section>
  }
  if (!entries.length) return <section class="page"><h1>记录</h1><p>还没有记录。去片架挑一盘，看完点“看完了”。</p><a class="button main" href="#/">去片架</a></section>
  const total = entries.reduce((sum, x) => sum + seconds(boutById.value.get(x.bout)!), 0)
  const months = [...new Set(entries.map((x) => stampDate(x.at).slice(0, 7)))]
  const best = new Map<number, number>()
  for (const x of entries) { const b = boutById.value.get(x.bout)!; for (const f of [b.a, b.b]) if (fighterById.value.has(f)) best.set(f, (best.get(f) ?? 0) + 1) }
  const top = [...best].sort((a, b) => b[1] - a[1]).slice(0, 5)
  return (
    <section class="page log-page">
      <div class="page-head"><h1>看过 {entries.length} 场</h1><p class="muted">光是比赛时间就有 {duration(total)}。</p></div>
      <div class="log-body">
        <div>
          {months.map((m) => (
            <div class="year" key={m}><h3>{m.slice(0, 4)}年{Number(m.slice(5))}月</h3><ul>{entries.filter((x) => stampDate(x.at).startsWith(m)).map((x) => {
              const b = boutById.value.get(x.bout)!, e = library.value!.events[b.e]
              return (
                <li key={x.bout} style={tint(b.v)}><a class="log-row" href={`#/t/${b.id}`}>
                  <span class="log-day">{Number(stampDate(x.at).slice(8))}日</span><span class="log-chip" /><span class="log-main"><strong>{nameOf(b.a)} 对 {nameOf(b.b)}</strong><span>{e.l}，{b.d.slice(0, 4)}</span>{x.note && <q>{x.note}</q>}</span>
                  {x.rating && <span class="log-rate">{RATINGS[x.rating - 1]}</span>}
                </a></li>
              )
            })}</ul></div>
          ))}
        </div>
        <aside>
          <h2>片架进度</h2>
          <ul class="progress">{DIVISION_ORDER.map((v) => { const all = tapes.value.filter((b) => b.v === v), done = all.filter((b) => log.value.has(b.id)).length; return all.length ? <li key={v} style={tint(v)}><span>{DIVISIONS[v].zh}</span><span class="track"><i style={{ width: `${(done / all.length) * 100}%` }} /></span><span class="num">{done} / {all.length}</span></li> : null })}</ul>
          <h2>看得最多的人</h2>
          <ul class="top-men">{top.map(([f, n]) => <li key={f}><a href={`#/f/${f}`}><Face id={f} /><strong>{nameOf(f)}</strong><span>{n} 场</span></a></li>)}</ul>
        </aside>
      </div>
    </section>
  )
}
