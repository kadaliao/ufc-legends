import { useState } from 'preact/hooks'
import { exportedAt, exportLog, importLog, log, markExported } from './data'
import { stampDate } from './format'
import { attempt, Dialog, problem, say } from './parts'

const day = (at: number) => { const [, m, d] = stampDate(at).split('-').map(Number); return `${m}月${d}日` }

function download() {
  const url = URL.createObjectURL(new Blob([exportLog()], { type: 'application/json' }))
  Object.assign(document.createElement('a'), { href: url, download: `名将重温记录-${stampDate(Date.now() / 1000)}.json` }).click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  markExported()
  say('导出好了，把文件存到别处，或者发到新设备')
}

/** 微信这类内置浏览器不能下载文件，用复制文字代替。 */
async function copy() {
  try {
    await navigator.clipboard.writeText(exportLog())
    markExported()
    say('复制好了，到新设备上点“导入记录”粘贴进去')
  } catch { say('没复制上，改用“导出文件”') }
}

export function ImportButton() {
  const [open, setOpen] = useState(false), [text, setText] = useState(''), [error, setError] = useState('')
  const close = () => { setOpen(false); setText(''); setError('') }
  const take = (content: string) => {
    let result: ReturnType<typeof importLog>
    try { result = importLog(content) } catch (e) {
      setError(e instanceof DOMException ? problem() : '认不出这份记录。要用这个网站导出的文件，或者完整粘贴导出的文字')
      return
    }
    const { added, updated, same, undo } = result
    close()
    if (!added && !updated) say(`这 ${same} 场本来就有，没有变化`)
    else say([added && `新增 ${added} 场`, updated && `更新 ${updated} 场`, same && `${same} 场本来就有`].filter(Boolean).join('，'), () => attempt(undo))
  }
  return (
    <>
      <button class="button" type="button" onClick={() => setOpen(true)}>导入记录</button>
      <Dialog open={open} onClose={close} label="导入记录" class="small-dialog">
        <h2>导入记录</h2>
        <p>会和现有的记录合并，不会删掉现有的。同一场两边都有时，留后改的那份。</p>
        <label>选导出的文件<input type="file" accept=".json,application/json,text/plain" onChange={(e) => { e.currentTarget.files?.[0]?.text().then(take) }} /></label>
        <label>或者粘贴导出的文字<textarea rows={4} value={text} onInput={(e) => { setText(e.currentTarget.value); setError('') }} /></label>
        <p class="form-error" role="alert">{error}</p>
        <div class="row"><button class="button main" type="button" disabled={!text.trim()} onClick={() => take(text)}>导入文字</button><button class="button quiet" type="button" onClick={close}>取消</button></div>
      </Dialog>
    </>
  )
}

export function Backup() {
  const newer = [...log.value.values()].filter((x) => x.edited > exportedAt.value).length
  return (
    <div class="backup">
      <p>记录只存在这个浏览器里，清除浏览数据会丢。{exportedAt.value ? `上次导出是${day(exportedAt.value)}${newer ? `，之后又改动了 ${newer} 场` : ''}。` : '还没导出过，建议存一份。'}</p>
      <div class="row">
        <button class="button main" type="button" onClick={download}>导出文件</button>
        <button class="button" type="button" onClick={copy}>复制成文字</button>
        <ImportButton />
      </div>
    </div>
  )
}
