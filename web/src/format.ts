import type { Bout, CardBout, Division } from './data'
import { nameOf } from './data'

interface DivisionInfo { zh: string; short: string; color: string; art: string; limit: string }
/** 从轻到重排，图案也越来越沉：草、蝇、雏、羽、火柴、皮鞭、铁锤、铁球、铁砧。 */
export const DIVISIONS: Record<Division, DivisionInfo> = {
  FLW: { zh: '蝇量级', short: '蝇', color: '#f7c81e', art: 'fly', limit: '56.7 公斤' },
  BW: { zh: '雏量级', short: '雏', color: '#f5942b', art: 'bantam', limit: '61.2 公斤' },
  FTW: { zh: '羽量级', short: '羽', color: '#f0734e', art: 'feather', limit: '65.8 公斤' },
  LW: { zh: '轻量级', short: '轻', color: '#eb5a5f', art: 'light', limit: '70.3 公斤' },
  WW: { zh: '次中量级', short: '次中', color: '#d974bc', art: 'welter', limit: '77.1 公斤' },
  MW: { zh: '中量级', short: '中', color: '#a392ee', art: 'middle', limit: '83.9 公斤' },
  LHW: { zh: '轻重量级', short: '轻重', color: '#6aa5f2', art: 'lheavy', limit: '93.0 公斤' },
  HW: { zh: '重量级', short: '重', color: '#35bdbb', art: 'heavy', limit: '120.2 公斤' },
  WSW: { zh: '女子草量级', short: '女草', color: '#f6a6c1', art: 'straw', limit: '52.2 公斤' },
  WFLW: { zh: '女子蝇量级', short: '女蝇', color: '#8ccbef', art: 'fly', limit: '56.7 公斤' },
  WBW: { zh: '女子雏量级', short: '女雏', color: '#74ce8e', art: 'bantam', limit: '61.2 公斤' },
  WFTW: { zh: '女子羽量级', short: '女羽', color: '#c3d94e', art: 'feather', limit: '65.8 公斤' },
  CW: { zh: '约定体重', short: '约定', color: '#c4cacd', art: 'middle', limit: '双方约定' },
}
export const DIVISION_ORDER = Object.keys(DIVISIONS) as Division[]
export const RATINGS = ['一般', '还行', '好看', '精彩', '封神']

const METHODS: Record<string, string> = {
  KO: '击倒', DOC: '医生叫停', SUB: '降服', UD: '一致判定', SD: '分歧判定', MD: '多数判定', DEC: '判定',
  OT: '结果取消', CNC: '意外中止', DQ: '犯规', OTH: '其他',
}
type AnyBout = Bout | CardBout

export function titleLabel(b: AnyBout) {
  if ('lb' in b && b.lb) return b.lb
  if (b.ti === 'TITLE') return '冠军战'
  if (b.ti === 'INTERIM') return '临时冠军战'
  if (b.ti === 'BMF') return 'BMF 腰带战'
  if (b.ti === 'TOURNAMENT') return '真人秀决赛'
  return b.o === 1 ? '头条主赛' : ''
}
export function methodLabel(b: AnyBout) {
  const base = METHODS[b.m ?? ''] ?? ''
  return b.md ? (b.m === 'SUB' || b.m === 'KO' ? `${b.md}${b.m === 'KO' ? '终结' : '降服'}` : `${base}（${b.md}）`) : base
}
/** 一句话说清结果。 */
export function resultLine(b: AnyBout) {
  if (b.m === 'OT') return '结果后来被取消，没有胜者'
  if (b.draw) return `平局，${methodLabel(b)}`
  if (!b.w) return '没有胜者'
  return `${nameOf(b.w)}胜`
}
export const isDecision = (b: AnyBout) => ['UD', 'SD', 'MD', 'DEC'].includes(b.m ?? '')
export const ROUND = ['', '一', '二', '三', '四', '五']
export const roundName = (r?: number | null) => (r ? `第${ROUND[r] ?? r}回合` : '')

export function seconds(b: AnyBout) {
  if (!b.r || !b.t) return 0
  const [m, s] = b.t.split(':').map(Number)
  return (b.r - 1) * 300 + m * 60 + s
}
export function duration(total: number) {
  const minutes = Math.round(total / 60)
  return minutes < 60 ? `${minutes} 分钟` : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
}
export function dateZh(iso: string) {
  const [y, m, d] = iso.split('-').map(Number)
  return `${y}年${m}月${d}日`
}
const beijing = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', ...options })
const DAY = beijing({ month: 'numeric', day: 'numeric' }), WEEK = beijing({ weekday: 'short' }), TIME = beijing({ hour: '2-digit', minute: '2-digit', hour12: false })
export function beijingTime(iso: string) {
  const at = new Date(iso)
  return { day: DAY.format(at).replace('/', '月') + '日', week: WEEK.format(at), time: TIME.format(at) }
}
export const stampDate = (at: number) => new Date(at * 1000 + 8 * 3600_000).toISOString().slice(0, 10)
export function daysUntil(iso: string) {
  const day = (t: number) => Math.floor((t + 8 * 3600_000) / 86400_000)
  return day(new Date(iso).getTime()) - day(Date.now())
}
export function ago(iso: string | null) {
  if (!iso) return '还没有更新过'
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (minutes < 2) return '刚刚更新'
  if (minutes < 60) return `${minutes} 分钟前更新`
  if (minutes < 60 * 48) return `${Math.round(minutes / 60)} 小时前更新`
  return `${Math.round(minutes / 1440)} 天前更新`
}
export const recordText = (rec: number[] | null) => (rec ? `${rec[0]} 胜 ${rec[1]} 负${rec[2] ? ` ${rec[2]} 平` : ''}${rec[3] ? ` ${rec[3]} 无结果` : ''}` : '')
export const cm = (inches: number | null) => (inches ? `${Math.round(inches * 2.54)} 厘米` : '')
export function age(dob: string | null) {
  if (!dob) return ''
  const born = new Date(dob), now = new Date()
  const passed = now.getMonth() > born.getMonth() || (now.getMonth() === born.getMonth() && now.getDate() >= born.getDate())
  return `${now.getFullYear() - born.getFullYear() - (passed ? 0 : 1)} 岁`
}
export function fold(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f·\s]/g, '')
}
