import { useEffect, useState } from 'react'
import { invokeNative, isTauriRuntime } from '../services/tauri-bridge'
import { IconCheck, IconCopy, IconPlus, IconRefresh } from './Icons'

interface Home {
  kind: 'current' | 'named' | 'independent'
  name: string
  reports: 'reported' | 'empty' | 'missing' | 'invalid'
  channels: string[]
  directory?: string
}

const labels = {
  current: '当前档案',
  named: 'Hermes 子档案',
  independent: '独立目录'
}

export function BotHomes() {
  const [rows, setRows] = useState<Home[] | null>(null)
  const [version, refresh] = useState(0)
  const [message, report] = useState('')
  const [failed, fail] = useState(false)
  const [busy, setBusy] = useState('')
  const [name, edit] = useState('')
  const [creating, toggle] = useState(false)
  const [checks, setChecks] = useState<Record<string, string>>({})
  const valid = /^[a-z0-9][a-z0-9_-]{0,47}$/.test(name)
    && !rows?.some(row => row.name.toLowerCase() === name)
    && !/^(default|current|profiles|con|prn|aux|nul|com\d*|lpt\d*)$/.test(name)

  useEffect(() => {
    if (!isTauriRuntime()) return
    let live = true
    setRows(null)
    fail(false)
    setChecks({})
    void invokeNative<Home[]>('list_bot_homes').then(result => {
      if (live) setRows(result)
    }).catch(() => { if (live) fail(true) })
    return () => { live = false }
  }, [version])

  async function verify(id: string) {
    setBusy(id)
    try {
      const ok = await invokeNative<boolean>('check_bot_home', { name: id })
      setChecks(prev => ({ ...prev, [id]: ok ? '独立根目录 · 无主档案登录回退' : '未通过 · 检查路径和登录来源' }))
    } catch {
      setChecks(prev => ({ ...prev, [id]: '暂时无法核验' }))
    } finally { setBusy('') }
  }

  async function create() {
    if (!valid || busy) return
    setBusy('create')
    try {
      await invokeNative('create_bot_home', { name })
      report('已创建 ' + name + ' · 尚未绑定渠道')
      toggle(false)
      edit('')
      refresh(n => n + 1)
    } catch {
      report('创建失败，请检查名称或目录权限')
    } finally { setBusy('') }
  }

  if (!isTauriRuntime()) return <div className="mem-empty">浏览器预览未连接桌面服务</div>
  return <div className="private-memory bot-homes">
    <header>
      <div><strong>档案与渠道</strong><p>网关上次记录 · 同一档案共用原生记忆</p></div>
      <button type="button" className="mem-ghost-btn" disabled={!!busy || (!rows && !failed)}
        onClick={() => { report(''); refresh(n => n + 1) }}><IconRefresh />{failed ? '重试' : '刷新'}</button>
    </header>
    {failed ? <div className="mem-empty">档案读取失败</div> : !rows ? <div className="mem-empty">正在读取…</div> : <>
      <div className="mem-feed">
        {rows.map(row => <article key={row.kind + row.name}>
          <div className="bot-name"><strong>{row.kind === 'current' ? '本机助手' : row.name}</strong><small>{labels[row.kind]}</small></div>
          <p>{row.channels.join('　') || (row.reports === 'invalid' ? '网关记录不可用' :
            row.reports === 'empty' ? '上次未报告渠道' : '暂无网关记录')}</p>
          {row.kind === 'named' && <small>原生记忆单独存放，登录可能回退到主档案</small>}
          {row.directory && <footer>
            <span role="status">{checks[row.name] ?? '尚未核验'}</span>
            <button type="button" disabled={!!busy} onClick={() => void verify(row.name)}>
              <IconCheck />{busy === row.name ? '核验中…' : '核验'}
            </button>
            <button type="button" aria-label={'复制 ' + row.name + ' 的目录'} data-tooltip="复制 HERMES_HOME"
              onClick={() => void navigator.clipboard.writeText(row.directory!).then(() => report('已复制档案目录')).catch(() => report('目录复制失败'))}>
              <IconCopy />
            </button>
          </footer>}
        </article>)}
      </div>
      {creating ? <form onSubmit={event => { event.preventDefault(); void create() }}>
        <input className="field-input" aria-label="新档案名称" placeholder="档案名称，例如 work-feishu" maxLength={48}
          value={name} disabled={!!busy} onChange={event => edit(event.target.value)} />
        <footer>
          <span>{name && !valid ? '名称已占用或格式无效' : '仅新建空目录'}</span>
          <button type="button" disabled={!!busy} onClick={() => toggle(false)}>取消</button>
          <button className="mem-composer-submit" disabled={!valid || !!busy} type="submit">创建</button>
        </footer>
      </form> : <button className="mem-ghost-btn" type="button" disabled={!!busy}
        onClick={() => { report(''); toggle(true) }}><IconPlus />新建独立档案</button>}
    </>}
    <div role="status">{message}</div>
  </div>
}
