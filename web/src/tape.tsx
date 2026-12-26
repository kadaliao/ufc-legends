import { useEffect, useRef, useState } from 'preact/hooks'
import type { Bout, Entry, Stats, StatRow } from './data'
import { api, boutById, boutStats, library, log, nameOf, person, saveEntry, user } from './data'
import { dateZh, DIVISIONS, isDecision, methodLabel, RATINGS, resultLine, ROUND, roundName, stampDate, titleLabel } from './format'
import { Dialog, Poster, problem, say, Sealed, tint, WatchButton } from './parts'
import { closeTape, tapeId } from './route'
import { autoHook, findLinks } from './shelf'

export function TapeDialog() {
  const b = boutById.value.get(tapeId.value)
  return (
    <Dialog open={!!b} onClose={closeTape} label={b ? `${nameOf(b.a)}对${nameOf(b.b)}` : '带子'} class="tape-dialog">
      {b && <Tape key={b.id} b={b} />}
    </Dialog>
  )
}

function Tape({ b }: { b: Bout }) {
  const event = library.value!.events[b.e]
  const label = titleLabel(b)
  const finished = b.w !== undefined
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => { top.current?.scrollTo(0, 0) }, [])
  return (
    <div class="tape" style={tint(b.v)} ref={top} tabIndex={-1} autofocus>
      <button class="close" type="button" onClick={closeTape} aria-label="放回架上"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 4l12 12M16 4L4 16" /></svg></button>
      <div class="cover">
        <Poster b={b} />
        <h2><span>{nameOf(b.a)}</span><span>{nameOf(b.b)}</span></h2>
        <p class="cover-foot"><strong>{event.l}</strong><span>{b.d.slice(0, 4)}</span></p>
      </div>
      <div class="insert">
        <p class="insert-hook">{b.hook ?? autoHook(b)}</p>
        <dl class="facts">
          <div><dt>赛事</dt><dd>{event.n}</dd></div>
          <div><dt>日期</dt><dd>{dateZh(b.d)}{event.c && `，${event.c}`}</dd></div>
          <div><dt>级别</dt><dd>{DIVISIONS[b.v].zh}{label && `，${label}`}，{b.n} 个回合</dd></div>
          <div><dt>选手</dt><dd><Who id={b.a} /> 和 <Who id={b.b} /></dd></div>
        </dl>
        {b.sr && <Series b={b} />}
        {finished ? (
          <>
            <div class="row actions">
              <WatchButton id={b.id} big />
              <span class="find">找录像 {findLinks(b).map(([name, url]) => <a key={name} href={url} target="_blank" rel="noreferrer">{name}</a>)}</span>
            </div>
            <p class="hint">搜索页的标题和封面可能会剧透。</p>
            {log.value.has(b.id) && <Review entry={log.value.get(b.id)!} />}
            <Sealed b={b}><Result b={b} /></Sealed>
          </>
        ) : <p class="upcoming">还没开打。打完以后结果会自动补上。</p>}
        {user.value && finished && <ShelfSwitch b={b} />}
      </div>
    </div>
  )
}

const Who = ({ id }: { id: number }) => {
  const known = library.value!.fighters.some((f) => f.id === id)
  return known ? <a href={`#/f/${id}`}>{person(id).n}</a> : <>{person(id).n}</>
}

function Series({ b }: { b: Bout }) {
  const [index, ids] = b.sr!
  return (
    <div class="series">
      <p>两人交手过 {ids.length} 次，这是第 {index} 次。{index > 1 && ids.slice(0, index - 1).some((id) => !log.value.has(id)) && user.value ? '前面还有没看过的，建议按顺序看。' : ''}</p>
      <div class="row">{ids.map((id) => {
        const x = boutById.value.get(id)!
        return <a key={id} class={`series-tape${log.value.has(id) ? ' seen' : ''}`} href={`#/t/${id}`} aria-current={id === b.id ? 'true' : undefined}>{x.d.slice(0, 4)} {library.value!.events[x.e].l.replace('UFC 格斗之夜', '格斗之夜')}</a>
      })}</div>
    </div>
  )
}

function Review({ entry }: { entry: Entry }) {
  const [note, setNote] = useState(entry.note)
  const [day, setDay] = useState(stampDate(entry.at))
  useEffect(() => { setNote(entry.note); setDay(stampDate(entry.at)) }, [entry])
  const save = (change: Partial<Entry>) => saveEntry({ ...entry, ...change }).then(() => say('记下了')).catch((e) => say(problem(e)))
  return (
    <section class="review" aria-label="我的记录">
      <div class="rate" role="group" aria-label="评价">
        {RATINGS.map((word, i) => <button key={word} type="button" aria-pressed={entry.rating === i + 1} onClick={() => save({ rating: entry.rating === i + 1 ? null : i + 1 })}>{word}</button>)}
      </div>
      <textarea rows={2} maxLength={500} placeholder="记一句感想" aria-label="感想" value={note} onInput={(e) => setNote(e.currentTarget.value)} onBlur={() => { if (note.trim() !== entry.note) save({ note: note.trim() }) }} />
      <label class="day">看的日期<input type="date" value={day} max={stampDate(Date.now() / 1000)} onChange={(e) => {
        const value = e.currentTarget.value
        if (value && value !== stampDate(entry.at)) save({ at: Date.parse(`${value}T20:00:00+08:00`) / 1000 })
      }} /></label>
    </section>
  )
}

function Result({ b }: { b: Bout }) {
  const [stats, setStats] = useState<Stats | null>(null)
  useEffect(() => { boutStats(b.id).then(setStats) }, [b.id])
  const bonus = [b.fotn && '当晚最佳战斗', b.potn && `${b.potn.map(nameOf).join('、')}拿到当晚最佳表现`].filter(Boolean)
  return (
    <section aria-label="结果">
      <h3 class="verdict">{resultLine(b)}</h3>
      {!!b.w && <p class="how">{isDecision(b) ? `打满${ROUND[b.r ?? 0]}个回合` : `${roundName(b.r)} ${b.t}`}，{methodLabel(b)}{b.m === 'KO' && !b.md ? '终结' : ''}</p>}
      {bonus.length > 0 && <p class="bonus">{bonus.join('；')}</p>}
      {b.note?.map(([who, words]) => <p class="after" key={who}>{b.note!.length > 1 && <strong>{nameOf(who)}：</strong>}{words}</p>)}
      {stats?.judges && <Judges b={b} judges={stats.judges} />}
      {stats?.total?.[b.a] && stats.total[b.b] && <Compare b={b} stats={stats} />}
    </section>
  )
}

function Judges({ b, judges }: { b: Bout; judges: NonNullable<Stats['judges']> }) {
  return (
    <table class="judges">
      <caption>裁判打分</caption>
      <thead><tr><th scope="col">裁判</th><th scope="col">{nameOf(b.a)}</th><th scope="col">{nameOf(b.b)}</th></tr></thead>
      <tbody>{judges.map((x) => <tr key={x.j}><th scope="row">{x.j}</th>{[b.a, b.b].map((id) => <td key={id} class={x.s[id] > x.s[id === b.a ? b.b : b.a] ? 'ahead' : ''}>{x.s[id]}</td>)}</tr>)}</tbody>
    </table>
  )
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
const ROWS: [string, (r: StatRow) => number, (r: StatRow) => string][] = [
  ['有效重击', (r) => r.sl, (r) => `${r.sl}/${r.sa}`],
  ['击倒', (r) => r.kd, (r) => String(r.kd)],
  ['抱摔', (r) => r.tl, (r) => `${r.tl}/${r.ta}`],
  ['控制时间', (r) => r.ct, (r) => clock(r.ct)],
  ['降服尝试', (r) => r.sub, (r) => String(r.sub)],
]

/** 两人对比：每行数值直接写出来，条形从中线往两边长。 */
function Compare({ b, stats }: { b: Bout; stats: Stats }) {
  const x = stats.total![b.a], y = stats.total![b.b]
  const rounds = (stats.rounds ?? []).filter((r) => r[b.a] && r[b.b])
  const peak = Math.max(1, ...rounds.flatMap((r) => [r[b.a].sl, r[b.b].sl]))
  return (
    <div class="compare">
      <div class="compare-names"><span><i class="dot dot-a" />{nameOf(b.a)}</span><span>{nameOf(b.b)}<i class="dot dot-b" /></span></div>
      {ROWS.filter(([, value]) => value(x) + value(y) > 0).map(([label, value, text]) => {
        const most = Math.max(value(x), value(y))
        return (
          <div class="compare-row" key={label} title={`${label}：${nameOf(b.a)} ${text(x)}，${nameOf(b.b)} ${text(y)}`}>
            <span class="num">{text(x)}</span><span class="track left"><i class="bar-a" style={{ width: `${(value(x) / most) * 100}%` }} /></span>
            <span class="what">{label}</span>
            <span class="track"><i class="bar-b" style={{ width: `${(value(y) / most) * 100}%` }} /></span><span class="num">{text(y)}</span>
          </div>
        )
      })}
      {rounds.length > 1 && (
        <div class="by-round">
          <p>每回合命中的有效重击</p>
          <div class="round-bars">{rounds.map((r, i) => (
            <div key={i} title={`第 ${i + 1} 回合：${nameOf(b.a)} ${r[b.a].sl}，${nameOf(b.b)} ${r[b.b].sl}`}>
              <div class="pairs">{([[r[b.a].sl, 'bar-a'], [r[b.b].sl, 'bar-b']] as const).map(([n, c]) => <span key={c}><em>{n}</em><i class={c} style={{ height: `${(n / peak) * 72}px` }} /></span>)}</div>
              <span class="round-no">第 {i + 1} 回合</span>
            </div>
          ))}</div>
        </div>
      )}
    </div>
  )
}

function ShelfSwitch({ b }: { b: Bout }) {
  const [sent, setSent] = useState(false)
  const flip = async () => {
    try {
      await api('/override', 'PUT', { kind: 'shelf', key: b.id, value: b.s ? '0' : '1' })
      setSent(true)
      say(b.s ? '一分钟内会从片架拿下' : '一分钟内会放上片架')
    } catch (error) { say(problem(error)) }
  }
  return <p class="manage"><button class="link" type="button" disabled={sent} onClick={flip}>{b.s ? '从片架拿下这盘' : '把这场放上片架'}</button></p>
}
