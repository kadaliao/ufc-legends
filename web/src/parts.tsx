import type { ComponentChildren, CSSProperties } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Bout, CardBout, Division } from './data'
import { calledOf, fullOf, library, log, nameOf, peek, person, removeEntry, revealed, saveEntry } from './data'
import { DIVISIONS, titleLabel } from './format'
import { signal } from '@preact/signals'

export const tint = (v: Division) => ({ '--c': DIVISIONS[v].color }) as CSSProperties

/** 全名，后面跟国内叫法。 */
export const Name = ({ id }: { id: number }) => <>{fullOf(id)}{person(id).nk && <i class="alias">{person(id).nk}</i>}</>

/** 大标题里的名字：姓用大字，名和国内叫法放在上面的小字里。 */
export function BigName({ id }: { id: number }) {
  const full = fullOf(id), nick = person(id).nk, dot = full.lastIndexOf('·')
  let short = nameOf(id), given = ''
  if (short === full && dot > 0 && full.length - dot > 2) short = full.slice(dot + 1)  // “约书亚·万”这种单字的姓不拆
  if (full.endsWith(`·${short}`)) given = full.slice(0, -short.length - 1)
  else if (full !== short) given = full
  const tag = nick && !short.includes(nick) && nick
  return <span class="big-name">{(given || tag) && <small>{given && <span>{given}</span>}{tag && <i class="alias">{tag}</i>}</small>}{short}</span>
}

export function Face({ id, size = 44 }: { id: number; size?: number }) {
  const p = person(id)
  return p.img
    ? <img class="face" src={`./p/${id}-f.webp`} width={size} height={size} alt="" loading="lazy" />
    : <span class="face face-none" style={{ width: `${size}px`, height: `${size}px` }} aria-hidden="true">{nameOf(id).slice(0, 1)}</span>
}

const phone = matchMedia('(max-width: 760px)')
/** 量级插画。small 用在分隔牌和选手卡片上，滚到附近才下载；手机上的大图用中等尺寸。 */
export function Motif({ v, small }: { v: Division; small?: boolean }) {
  return <img class="motif" loading={small ? 'lazy' : 'eager'} src={`./art/${small ? 's/' : phone.matches ? 'm/' : ''}${DIVISIONS[v].art}.webp`} alt="" aria-hidden="true" />
}

/** 两位选手的套色海报，首页大图和带子封面共用。 */
export function Poster({ b }: { b: Bout }) {
  return (
    <div class="poster" aria-hidden="true">
      <Motif v={b.v} />
      {person(b.a).img && <img class="cut cut-a" src={`./p/${b.a}.webp`} alt="" />}
      {person(b.b).img && <img class="cut cut-b" src={`./p/${b.b}.webp`} alt="" />}
    </div>
  )
}

/** 名字越长字越小，保证七个字的“沃尔卡诺夫斯基”也能放进带脊。 */
const spineSize = (b: Bout) => Math.min(30, Math.floor(184 / (nameOf(b.a).length + nameOf(b.b).length)))

export function Spine({ b, first, pulled }: { b: Bout; first?: number; pulled?: boolean }) {
  const [a, c] = first === b.b ? [b.b, b.a] : [b.a, b.b]
  const seen = log.value.has(b.id)
  const event = library.value!.events[b.e]
  const number = event.l.match(/^UFC (\d+)$/)?.[1]
  const title = titleLabel(b)
  return (
    <a class={`spine${seen ? ' seen' : ''}${b.ti ? ' belt' : ''}${pulled ? ' pulled' : ''}`} href={`#/t/${b.id}`} data-spine={b.id} style={{ ...tint(b.v), fontSize: `${spineSize(b)}px` }}
      aria-label={`${calledOf(a)}对${calledOf(c)}，${event.l}，${b.d.slice(0, 4)}年${title ? '，' + title : ''}，${seen ? '看过' : '没看过'}`} title={`${calledOf(a)} 对 ${calledOf(c)}　${event.l}　${b.d.slice(0, 4)}`}>
      <span class="spine-names"><span>{nameOf(a)}</span><span>{nameOf(c)}</span></span>
      <span class="spine-no">{number ?? "'" + b.d.slice(2, 4)}</span>
    </a>
  )
}

/** 封条：结果藏在下面，拆开时从中间撕成两半。 */
export function Sealed({ b, children, small }: { b: Bout | CardBout; children: ComponentChildren; small?: boolean }) {
  const open = revealed(b.id)
  const [tearing, setTearing] = useState(false)
  const before = useRef(open)
  useEffect(() => {
    if (open && !before.current) {
      setTearing(true)
      const timer = setTimeout(() => setTearing(false), 700)
      before.current = open
      return () => clearTimeout(timer)
    }
    before.current = open
  }, [open])
  if (small) return open ? <>{children}</> : <button class="seal-small" type="button" onClick={() => peek([b.id])}>看结果</button>
  return (
    <div class="sealed">
      {open && <div class={tearing ? 'result arriving' : 'result'}>{children}</div>}
      {(!open || tearing) && (
        <div class={`seal${tearing ? ' torn' : ''}`} aria-hidden={tearing}>
          <span class="seal-half" /><span class="seal-half" />
          <span class="seal-words"><strong>结果封着</strong><span>看完再拆，或者<button type="button" onClick={() => peek([b.id])}>现在就看</button></span></span>
        </div>
      )}
    </div>
  )
}

// ---- 提示条 ----
export const toast = signal<{ text: string; undo?: () => void } | null>(null)
let toastTimer = 0
export function say(text: string, undo?: () => void) {
  toast.value = { text, undo }
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => { toast.value = null }, undo ? 6000 : 3500)
}
export function Toast() {
  const t = toast.value
  return (
    <div class="toast-slot" role="status" aria-live="polite">
      {t && <div class="toast">{t.text}{t.undo && <button type="button" onClick={() => { t.undo!(); toast.value = null }}>撤销</button>}</div>}
    </div>
  )
}

// ---- 标记看过 ----
export const problem = () => '没存上：这个浏览器不让网页保存数据，可能开了无痕模式'
/** 改动记录，存不进去时提示。 */
export function attempt(work: () => void) {
  try { work() } catch { say(problem()) }
}

export function toggleWatched(id: number) {
  const old = log.value.get(id)
  attempt(() => {
    if (old) {
      removeEntry(id)
      say('已改回没看过', () => attempt(() => saveEntry(old)))
    } else {
      saveEntry({ bout: id, at: Math.floor(Date.now() / 1000), rating: null, note: '' })
      say('记下了，这盘亮了', () => attempt(() => removeEntry(id)))
    }
  })
}

export function WatchButton({ id, big }: { id: number; big?: boolean }) {
  const seen = log.value.has(id)
  return (
    <button type="button" class={big ? `button ${seen ? 'quiet' : 'main'}` : `tick${seen ? ' on' : ''}`} aria-pressed={seen} onClick={() => toggleWatched(id)}
      aria-label={big ? undefined : seen ? '看过，点一下改回没看' : '标记为看过'}>
      {big ? (seen ? '改回没看过' : '看完了') : <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10.5l4 4 8-9" /></svg>}
    </button>
  )
}

// ---- 弹窗 ----
export function Dialog({ open, onClose, label, class: extra, children }: { open: boolean; onClose: () => void; label: string; class?: string; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const box = ref.current!
    if (open && !box.open) box.showModal()
    if (!open && box.open) box.close()
  }, [open])
  return (
    <dialog ref={ref} class={extra} aria-label={label} onCancel={(e) => { e.preventDefault(); onClose() }} onClose={() => { if (open) onClose() }}
      onMouseDown={(e) => { if (e.target === ref.current) onClose() }}>
      {open && children}
    </dialog>
  )
}
