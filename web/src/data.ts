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
export interface Person { n: string; zh?: string; img?: 1 }
export interface EventInfo { n: string; l: string; s: string; c: string }
export interface Library { fighters: Fighter[]; people: Record<string, Person>; events: Record<string, EventInfo>; bouts: Bout[]; rankDate: string | null }
export interface CardBout extends Omit<Bout, 'e' | 'd'> { seg: string; st: string; mine?: 1 }
export interface CardEvent extends EventInfo { id: number; main: string | null; venue: string; st: string; live?: { f: number; r: number | null; t: string | null } | null; f: CardBout[] }
export interface Live { events: CardEvent[]; people: Record<string, Person> }
export interface Status { checked: string | null; on: boolean; library: number; live: number }
export interface Entry { bout: number; at: number; rating: number | null; note: string }
export interface StatRow { kd: number; sl: number; sa: number; tl: number; ta: number; sub: number; ct: number }
export interface Stats { total?: Record<string, StatRow>; rounds?: Record<string, StatRow>[]; judges?: { j: string; s: Record<string, number> }[]; ref?: string }

export const library = signal<Library | null>(null)
export const live = signal<Live | null>(null)
export const status = signal<Status | null>(null)
export const failed = signal(false)

const versions = { library: 0, live: 0 }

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
    if (next.live !== versions.live) jobs.push(getJson<Live>('live.json').then((x) => { live.value = x; versions.live = next.live }))
    await Promise.all(jobs)
    status.value = next
    failed.value = false
  } catch {
    failed.value = true
  }
}

export function keepFresh() {
  let timer = 0
  const loop = async () => {
    clearTimeout(timer)
    if (!document.hidden) await refresh()
    timer = window.setTimeout(loop, status.value?.on ? 15_000 : 60_000)
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loop() })
  loop()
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

// ---- 防剧透 ----
const readFlag = (key: string, fallback: boolean) => { try { return (localStorage.getItem(key) ?? (fallback ? '1' : '0')) === '1' } catch { return fallback } }
export const guard = signal(readFlag('ufc-guard', true))
effect(() => { try { localStorage.setItem('ufc-guard', guard.value ? '1' : '0') } catch { /* 隐私模式下不记也没关系 */ } })
export const peeked = signal<ReadonlySet<number>>(new Set())
export const peek = (ids: number[]) => { peeked.value = new Set([...peeked.value, ...ids]) }

// ---- 登录和观看记录 ----
export const user = signal<string | null>(null)
export const authReady = signal(false)
export const log = signal<ReadonlyMap<number, Entry>>(new Map())

export const watched = (id: number) => log.value.has(id)
export const revealed = (id: number) => !guard.value || log.value.has(id) || peeked.value.has(id)

export class ApiError extends Error { constructor(public status: number) { super(String(status)) } }
export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const reply = await fetch(`./api${path}`, {
    method, credentials: 'same-origin',
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
  })
  if (!reply.ok) {
    if (reply.status === 401 && path !== '/login') { user.value = null; log.value = new Map() }
    throw new ApiError(reply.status)
  }
  return reply.json()
}

export async function loadSession() {
  try {
    const session = await api<{ authenticated: boolean; username: string | null }>('/session')
    if (session.authenticated) {
      const { entries } = await api<{ entries: Entry[] }>('/log')
      log.value = new Map(entries.map((x) => [x.bout, x]))
      user.value = session.username
    }
  } catch { /* 接口暂时不可用时按访客显示 */ }
  authReady.value = true
}

export async function login(username: string, password: string) {
  await api('/login', 'POST', { username, password })
  await loadSession()
}
export async function logout() {
  await api('/logout', 'POST', {})
  user.value = null
  log.value = new Map()
}

export async function saveEntry(entry: Entry) {
  const saved = await api<{ entry: Entry }>('/log', 'PUT', { ...entry, watched: true })
  log.value = new Map(log.value).set(entry.bout, saved.entry)
}
export async function removeEntry(bout: number) {
  await api('/log', 'PUT', { bout, watched: false })
  const next = new Map(log.value)
  next.delete(bout)
  log.value = next
}
