import './font.css'
import '@fontsource/zcool-qingke-huangyou/400.css'
import './styles.css'
import { render } from 'preact'
import { airState, failed, guard, keepFresh, library, live, loadSession, logout, nameOf, status, user } from './data'
import { ago, roundName } from './format'
import { LoginDialog, loginOpen, say, Toast } from './parts'
import { FighterPage, FightersPage, LogPage, SchedulePage } from './pages'
import { page } from './route'
import { ShelfPage } from './shelf'
import { TapeDialog } from './tape'

const TABS = [['', '片架'], ['fighters', '选手'], ['schedule', '赛程'], ['log', '记录']] as const

function Header() {
  const here = page.value.name === 'f' ? 'fighters' : page.value.name
  return (
    <header class="top">
      <a class="mark" href="#/">名将重温</a>
      <nav aria-label="主导航">{TABS.map(([key, text]) => <a key={key} href={`#/${key}`} aria-current={here === key ? 'page' : undefined}>{text}</a>)}</nav>
      <div class="top-tools">
        <button class="guard" type="button" role="switch" aria-checked={guard.value} onClick={() => { guard.value = !guard.value; say(guard.value ? '没看过的比赛，结果都封起来了' : '所有结果都直接显示') }}>
          <span>防剧透</span><i />
        </button>
        {user.value
          ? <button class="link" type="button" onClick={() => logout().then(() => say('退出了')).catch(() => say('没退成，稍后再试'))}>退出</button>
          : <button class="link" type="button" onClick={() => { loginOpen.value = true }}>登录</button>}
      </div>
    </header>
  )
}

function OnAir() {
  const event = live.value?.events.find(airState)
  if (!event) return null
  const now = event.f.find((x) => x.id === event.live?.f)
  return <a class="air-strip" href={`#/schedule/${event.id}`}><b class="on-air">{airState(event)}</b> {event.l} {now ? `${nameOf(now.a)} 对 ${nameOf(now.b)} ${roundName(event.live!.r)}` : ''}</a>
}

function App() {
  if (!library.value) {
    return <><Header /><main>{failed.value ? <section class="page"><h1>数据没加载出来</h1><p>检查网络，然后<button class="link" type="button" onClick={() => location.reload()}>重新加载</button>。</p></section> : <div class="loading" role="status">正在把带子摆上架</div>}</main></>
  }
  const { name, id } = page.value
  return (
    <>
      <Header />
      <OnAir />
      <main>
        {name === 'fighters' ? <FightersPage /> : name === 'f' ? <FighterPage key={id} id={id} /> : name === 'schedule' ? <SchedulePage id={id} /> : name === 'log' ? <LogPage /> : <ShelfPage />}
      </main>
      <footer class="foot"><p>赛程、赛果、排名和技术统计来自 UFC 官方数据，{ago(status.value?.checked ?? null)}。{failed.value && '刚才没连上，稍后会自动再试。'}</p></footer>
      <TapeDialog />
      <LoginDialog />
      <Toast />
    </>
  )
}

render(<App />, document.getElementById('app')!)
keepFresh()
loadSession()
