import type { ComponentChildren, CSSProperties, TargetedSubmitEvent } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Bout, CardBout, Division } from './data'
import { ApiError, library, log, login, nameOf, peek, person, removeEntry, revealed, saveEntry, user } from './data'
import { DIVISIONS, titleLabel } from './format'
import { signal } from '@preact/signals'

export const tint = (v: Division) => ({ '--c': DIVISIONS[v].color }) as CSSProperties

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
      aria-label={`${nameOf(a)}对${nameOf(c)}，${event.l}，${b.d.slice(0, 4)}年${title ? '，' + title : ''}，${seen ? '看过' : '没看过'}`} title={`${nameOf(a)} 对 ${nameOf(c)}　${event.l}　${b.d.slice(0, 4)}`}>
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
export const loginOpen = signal(false)
/** 没登录时点了“看完了”的那场，登录后直接记上。 */
let waiting = 0
const now = () => Math.floor(Date.now() / 1000)
export const problem = (error: unknown) => {
  if (error instanceof ApiError && error.status === 401) { loginOpen.value = true; return '登录过期了，重新登录后再试一次' }
  return '没保存上，检查网络后再试一次'
}

export async function toggleWatched(id: number) {
  if (!user.value) { waiting = id; loginOpen.value = true; return }
  const old = log.value.get(id)
  try {
    if (old) {
      await removeEntry(id)
      say('已改回没看过', () => { saveEntry(old).catch((e) => say(problem(e))) })
    } else {
      await saveEntry({ bout: id, at: now(), rating: null, note: '' })
      say('记下了，这盘亮了', () => { removeEntry(id).catch((e) => say(problem(e))) })
    }
  } catch (error) { say(problem(error)) }
}

export function WatchButton({ id, big }: { id: number; big?: boolean }) {
  const [busy, setBusy] = useState(false)
  const seen = log.value.has(id)
  const press = async () => { setBusy(true); await toggleWatched(id); setBusy(false) }
  return (
    <button type="button" class={big ? `button ${seen ? 'quiet' : 'main'}` : `tick${seen ? ' on' : ''}`} aria-pressed={seen} disabled={busy} onClick={press}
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

export function LoginDialog() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const close = () => { loginOpen.value = false; waiting = 0; setError('') }
  const submit = async (event: TargetedSubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true); setError('')
    try {
      await login(String(form.get('username')), String(form.get('password')))
      const id = waiting
      close()
      if (id && !log.value.has(id)) await toggleWatched(id)
      else say('登录好了')
    } catch (e) {
      const code = e instanceof ApiError ? e.status : 0
      setError(code === 429 ? '试错次数太多，15 分钟后再试' : code === 401 ? '用户名或密码不对' : '连不上服务器，稍后再试')
    }
    setBusy(false)
  }
  return (
    <Dialog open={loginOpen.value} onClose={close} label="登录" class="small-dialog">
      <form onSubmit={submit}>
        <h2>登录后记录观看</h2>
        <p>用户名和密码跟以前一样，登录一次能管半年。</p>
        <label>用户名<input name="username" autocomplete="username" required autofocus /></label>
        <label>密码<input name="password" type="password" autocomplete="current-password" required /></label>
        <p class="form-error" role="alert">{error}</p>
        <div class="row"><button class="button main" disabled={busy}>登录</button><button class="button quiet" type="button" onClick={close}>取消</button></div>
      </form>
    </Dialog>
  )
}
