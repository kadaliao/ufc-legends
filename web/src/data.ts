import { computed, effect, signal } from '@preact/signals'

export type Division = 'FLW' | 'BW' | 'FTW' | 'LW' | 'WW' | 'MW' | 'LHW' | 'HW' | 'WSW' | 'WFLW' | 'WBW' | 'WFTW' | 'CW'

export interface Bout {
  id: number; e: number; d: string; v: Division; a: number; b: number; n: number
  ti?: 'TITLE' | 'INTERIM' | 'BMF' | 'TOURNAMENT'; o?: 1 | 2; lb?: string
  /** 打完才有：w 是胜者编号，0 表示没有胜者 */
  w?: number; draw?: 1; m?: string; md?: string; r?: number; t?: string; fotn?: 1; potn?: number[]
  s?: 1; auto?: 1; hook?: string; note?: [number, string][]; sr?: [number, number[]]
}
export interface Rank { v: Division; meta?: number; media?: number }
export interface Fighter {
  id: number; n: string; zh: string; short: string; nick: string; nickZh: string; nat: string; team: string; honors: string; style: string
  tags: string[]; order: number; rec: number[] | null; dob: string | null; ht: number | null; rc: number | null; st: string | null
  v: Division; vs: Division[]; ranks: Rank[]; champ: Division | null; last: string | null; img: 0 | 1; title: [number, number]
}
export interface Person { n: string; zh?: string; full?: string; nk?: string; img?: 1 }
export interface EventInfo { n: string; l: string; s: string; c: string }
export interface Library { fighters: Fighter[]; people: Record<string, Person>; events: Record<string, EventInfo>; bouts: Bout[]; rankDate: string | null }
export interface CardBout extends Omit<Bout, 'e' | 'd'> { seg: string; st: string; mine?: 1 }
export interface CardEvent extends EventInfo { id: number; main: string | null; venue: string; st: string; live?: { f: number; r: number | null; t: string | null } | null; f: CardBout[] }
export interface Live { events: CardEvent[]; people: Record<string, Person> }
export interface Status { checked: string | null; library: string; live: string }
/** 一条观看记录。at 是看的日子，edited 是最后改动的时间，合并两份记录时新的为准。 */
export interface Entry { bout: number; at: number; rating: number | null; note: string; edited: number }
export interface StatRow { kd: number; sl: number; sa: number; tl: number; ta: number; sub: number; ct: number }
export interface Stats { total?: Record<string, StatRow>; rounds?: Record<string, StatRow>[]; judges?: { j: string; s: Record<string, number> }[]; ref?: string }

export const library = signal<Library | null>(null)
export const live = signal<Live | null>(null)
export const status = signal<Status | null>(null)
export const failed = signal(false)

const versions = { library: '', live: '' }

async function getJson<T>(path: string): Promise<T> {
  const reply = await fetch(`./data/${path}`, { cache: 'no-cache' })
  if (!reply.ok) throw new Error(`${path} ${reply.status}`)
  return reply.json()
}

/** 先问一个很小的状态文件，版本变了才重新下载数据。 */
export async function refresh() {
  try {
    const next = await getJson<Status>('status.json')
    const jobs: Promise<unknown>[] = []
    if (next.library !== versions.library) jobs.push(getJson<Library>('library.json').then((x) => { library.value = x; versions.library = next.library }))
    if (next.live !== versions.live) jobs.push(getJson<Live>('live.json').then((x) => { live.value = withScores(x); versions.live = next.live }))
    await Promise.all(jobs)
    status.value = next
    failed.value = false
    await readScores()
  } catch {
    failed.value = true
  }
}

export function keepFresh() {
  let timer = 0
  const loop = async () => {
    clearTimeout(timer)
    if (!document.hidden) await refresh()
    timer = window.setTimeout(loop, live.value?.events.some(airState) ? 15_000 : 60_000)
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loop() })
  loop()
}

// ---- 直播比分 ----
// 网站数据每小时更新一次，比赛日等不了，所以由页面直接读 UFC 官方接口，把比分叠加到赛程上。
const FEED = 'https://d29dxerjsp82wz.cloudfront.net/api/v3/event/live/'
const METHODS: Record<string, string> = {
  'KO/TKO': 'KO', "TKO - Doctor's Stoppage": 'DOC', Submission: 'SUB', 'Decision - Unanimous': 'UD', 'Decision - Split': 'SD', 'Decision - Majority': 'MD',
  Decision: 'DEC', Overturned: 'OT', 'Could Not Continue': 'CNC', DQ: 'DQ',
}
interface FeedFight { FightId: number; Status: string; Result: { Method: string | null; EndingRound: number | null; EndingTime: string | null } | null; Fighters: { FighterId: number; Outcome: { Outcome: string | null } | null }[] }
interface FeedEvent { EventId: number; Status: string; LiveFightId: number | null; LiveRoundNumber: number | null; LiveRoundElapsedTime: string | null; FightCard: FeedFight[] }
const scores = new Map<number, FeedEvent>()

function withScores(data: Live): Live {
  return { ...data, events: data.events.map((e) => {
    const now = scores.get(e.id)
    if (!now || e.st === 'Final') return e
    const fights = new Map(now.FightCard.map((x) => [x.FightId, x]))
    return {
      ...e, st: now.Status, live: now.LiveFightId ? { f: now.LiveFightId, r: now.LiveRoundNumber, t: now.LiveRoundElapsedTime } : null,
      f: e.f.map((b) => {
        const x = fights.get(b.id)
        if (x?.Status !== 'Final') return b
        const won = (outcome: string) => x.Fighters.find((f) => f.Outcome?.Outcome === outcome)?.FighterId
        return { ...b, st: 'Final', w: won('Win') ?? 0, ...(won('Win') === undefined && won('Draw') !== undefined ? { draw: 1 as const } : {}), m: METHODS[x.Result?.Method ?? ''] ?? 'OTH', r: x.Result?.EndingRound ?? undefined, t: x.Result?.EndingTime ?? undefined }
      }),
    }
  }) }
}

async function readScores() {
  const started = live.value?.events.filter((e) => { const past = Date.now() - new Date(e.s).getTime(); return e.st !== 'Final' && past > -900_000 && past < 36 * 3_600_000 }) ?? []
  if (!started.length) return
  await Promise.all(started.map(async (e) => {
    try {
      const reply = await fetch(`${FEED}${e.id}.json`)
      const detail: FeedEvent | undefined = (await reply.json()).LiveEventDetail
      if (detail?.EventId === e.id) scores.set(e.id, detail)
    } catch { /* 这次没连上，下一轮再试 */ }
  }))
  live.value = withScores(live.value!)
}

const statCache = new Map<number, Promise<Stats>>()
export function boutStats(id: number): Promise<Stats> {
  let job = statCache.get(id)
  if (!job) {
    job = getJson<Stats>(`s/${id}.json`).catch(() => { statCache.delete(id); return {} })
    statCache.set(id, job)
  }
  return job
}

export const boutById = computed(() => new Map(library.value?.bouts.map((b) => [b.id, b])))
export const fighterById = computed(() => new Map(library.value?.fighters.map((f) => [f.id, f])))
export const tapes = computed(() => library.value?.bouts.filter((b) => b.s && b.w !== undefined) ?? [])

/** 开赛前 15 分钟算“马上开始”；过了 14 小时官方还没收尾的不再当直播。 */
export function airState(e: CardEvent): '' | '马上开始' | '正在打' {
  const past = Date.now() - new Date(e.s).getTime()
  if (e.st === 'Final' || past < -900_000 || past > 14 * 3_600_000) return ''
  return past < 0 && !e.live ? '马上开始' : '正在打'
}

export function person(id: number): Person {
  return library.value?.people[id] ?? live.value?.people[id] ?? { n: '待定' }
}
export const nameOf = (id: number) => person(id).zh ?? person(id).n
export const fullOf = (id: number) => person(id).full ?? nameOf(id)
/** 全名加国内叫法，用在只能放纯文字的地方。 */
export const calledOf = (id: number) => `${person(id).nk ? `“${person(id).nk}”` : ''}${fullOf(id)}`

// ---- 防剧透 ----
const readFlag = (key: string, fallback: boolean) => { try { return (localStorage.getItem(key) ?? (fallback ? '1' : '0')) === '1' } catch { return fallback } }
export const guard = signal(readFlag('ufc-guard', true))
effect(() => { try { localStorage.setItem('ufc-guard', guard.value ? '1' : '0') } catch { /* 隐私模式下不记也没关系 */ } })
export const peeked = signal<ReadonlySet<number>>(new Set())
export const peek = (ids: number[]) => { peeked.value = new Set([...peeked.value, ...ids]) }

// ---- 观看记录 ----
// 只存在这个浏览器里，没有服务器。换设备靠导出和导入。
const LOG_KEY = 'ufc-legends-log', EXPORT_KEY = 'ufc-legends-exported'
const seconds = () => Math.floor(Date.now() / 1000)

/** 只收下格式对的记录；导入的文件可能被改过，不能直接相信。 */
function cleanEntry(x: Partial<Entry> | null): Entry | null {
  const whole = (v: unknown, low: number, high: number): v is number => Number.isInteger(v) && (v as number) >= low && (v as number) <= high
  const latest = seconds() + 86400
  if (!x || !whole(x.bout, 1, 1e9) || !whole(x.at, 0, latest)) return null
  return { bout: x.bout, at: x.at, rating: whole(x.rating, 1, 5) ? x.rating : null, note: typeof x.note === 'string' ? x.note.slice(0, 500) : '', edited: whole(x.edited, 0, latest) ? x.edited : x.at }
}

function readLog(): Map<number, Entry> {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(LOG_KEY)
    return new Map((JSON.parse(raw ?? '[]') as Entry[]).map(cleanEntry).filter((x) => x !== null).map((x) => [x.bout, x]))
  } catch {
    if (raw) try { localStorage.setItem(`${LOG_KEY}-broken`, raw) } catch { /* 存不下就算了 */ }  // 读不懂的内容留一份，别被后面的保存盖掉
    return new Map()
  }
}
export const log = signal<ReadonlyMap<number, Entry>>(readLog())
/** 改动前重新读一遍，免得盖掉另一个标签页刚存的。浏览器不让保存时会抛错。 */
function change(edit: (next: Map<number, Entry>) => void) {
  const next = readLog()
  edit(next)
  localStorage.setItem(LOG_KEY, JSON.stringify([...next.values()]))
  log.value = next
}
addEventListener('storage', (e) => { if (e.key === LOG_KEY || e.key === null) log.value = readLog() })

export const revealed = (id: number) => !guard.value || log.value.has(id) || peeked.value.has(id)
export const saveEntry = (entry: Omit<Entry, 'edited'>) => change((next) => next.set(entry.bout, { ...entry, edited: seconds() }))
export const removeEntry = (bout: number) => change((next) => next.delete(bout))

export const exportedAt = signal(Number((() => { try { return localStorage.getItem(EXPORT_KEY) } catch { return 0 } })()) || 0)
export function exportLog(): string {
  const entries = [...log.value.values()].sort((a, b) => a.at - b.at).map((x) => {
    const b = boutById.value.get(x.bout)
    return { ...x, name: b ? `${nameOf(b.a)} 对 ${nameOf(b.b)}` : undefined }  // name 只是方便人看，导入时不用
  })
  return JSON.stringify({ app: 'ufc-legends', entries }, null, 1)
}
export function markExported() {
  exportedAt.value = seconds()
  try { localStorage.setItem(EXPORT_KEY, String(exportedAt.value)) } catch { /* 记不住也不影响导出 */ }
}

/** 把一份导出的记录并进来：没有的补上，两边都有的以后改的为准，不会删掉现有的。 */
export function importLog(text: string) {
  const data = JSON.parse(text)
  const entries = (Array.isArray(data?.entries) ? data.entries as Entry[] : []).map(cleanEntry).filter((x) => x !== null)
  if (!entries.length) throw new Error('里面没有记录')
  const before = log.value
  let added = 0, updated = 0
  change((next) => {
    for (const x of entries) {
      const mine = next.get(x.bout)
      if (!mine) added++
      else if (x.edited > mine.edited) updated++
      else continue
      next.set(x.bout, x)
    }
  })
  return { added, updated, same: entries.length - added - updated, undo: () => change((next) => { next.clear(); before.forEach((x) => next.set(x.bout, x)) }) }
}
