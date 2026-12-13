import { useEffect, useRef, useState } from 'react'
import { invokeNative, isTauriRuntime } from '../services/tauri-bridge'
import { localDay, visibleEntries, type Daybook as Book, type Entry } from '../services/daybook'
import { IconBranch, IconCheck, IconClock, IconEdit, IconLock, IconPlus, IconRefresh, IconTrash } from './Icons'
import '../styles/daybook.css'

interface Props {
  onDigest: () => void
  onMemory: () => void
}

const tabs = { today: '待办', later: '明天以后', done: '已完成' }

export function Daybook({ onDigest, onMemory }: Props) {
  const [now, setNow] = useState(() => new Date())
  const [book, setBook] = useState<Book>({ version: 0, items: [] })
  const [tab, select] = useState<keyof typeof tabs>('today')
  const [input, change] = useState('')
  const [editing, edit] = useState<Entry | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, report] = useState('')
  const [removed, undo] = useState<Entry | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const today = localDay(now)
  const tomorrow = localDay(now, 1)
  const rows = visibleEntries(book.items, today, tab)
  const remaining = visibleEntries(book.items, today, 'today').length

  async function refresh() {
    setBusy(true)
    try {
      if (isTauriRuntime()) setBook(await invokeNative<Book>('load_daybook'))
      undo(null)
      edit(null)
      report('')
    } catch { report('清单暂时无法打开，请刷新重试') }
    finally { setBusy(false) }
  }

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => setNow(new Date()), 30000)
    return () => window.clearInterval(timer)
  }, [])

  async function save(items: Entry[], deleted: Entry | null = null) {
    if (busy) return false
    setBusy(true)
    try {
      const next = { version: book.version, items }
      setBook(isTauriRuntime() ? await invokeNative<Book>('save_daybook', { book: next }) : next)
      undo(deleted)
      report('')
      return true
    } catch (e) {
      report(typeof e === 'string' ? e : '暂时未能保存，请稍后重试')
      return false
    } finally { setBusy(false) }
  }

  function replace(item: Entry) {
    return save(book.items.map(row => row.id === item.id ? item : row))
  }

  async function submit() {
    const text = input.trim()
    if (!text || busy) return
    if (editing && !book.items.some(row => row.id === editing.id)) {
      report('原事项已移除，可取消编辑后重新添加')
      return
    }
    const ok = editing ? await replace({ ...editing, text }) : await save([
      { id: crypto.randomUUID(), text, due: tab === 'later' ? tomorrow : today, doneOn: null },
      ...book.items
    ])
    if (ok) {
      if (!editing && tab === 'done') select('today')
      change('')
      edit(null)
    }
  }

  const greeting = now.getHours() < 5 ? '夜深了' : now.getHours() < 11 ? '早上好'
    : now.getHours() < 14 ? '中午好' : now.getHours() < 18 ? '下午好' : '晚上好'

  return <section className="daybook" aria-label="私人助理首页">
    <header>
      <div><div className="day-date">{now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}</div>
        <h1>{greeting}<span>。</span></h1></div>
      <nav><button type="button" onClick={onDigest}><IconBranch />工作动态</button>
        <button type="button" onClick={onMemory}><IconLock />我的记忆</button></nav>
    </header>
    <div className="day-tabs">
      <strong>今日清单</strong>
      {Object.entries(tabs).map(([id, label]) => <button key={id} type="button" aria-pressed={tab === id}
        disabled={!!editing} onClick={() => select(id as keyof typeof tabs)}>
        {label}{id === 'today' && remaining > 0 ? ' ' + remaining : ''}</button>)}
      <button type="button" title="刷新清单" aria-label="刷新清单" disabled={busy} onClick={() => void refresh()}><IconRefresh /></button>
    </div>
    <form onSubmit={event => { event.preventDefault(); void submit() }}>
      <input ref={field} value={input} onChange={e => change(e.target.value)} maxLength={240} disabled={busy}
        aria-label="事项内容" placeholder={editing ? '编辑事项' : tab === 'later' ? '明天要做什么？' : '记一件今天想做的事…'} />
      {editing && <button type="button" onClick={() => { edit(null); change('') }}>取消</button>}
      <button className="day-add" type="submit" disabled={!input.trim() || busy} title={editing ? '保存' : '添加事项'}
        aria-label={editing ? '保存' : '添加事项'}>{editing ? <IconCheck /> : <IconPlus />}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {removed && <div role="status">已移除事项 <button onClick={() => void save([removed, ...book.items])} type="button">撤销</button></div>}
    {!rows.length && !busy && !error && <p>{tab === 'done' ? '还没有已完成的事项' : tab === 'later' ? '明天还没有安排' :
      book.items.some(e => e.doneOn === today) ? '今天的事情都办完了。' : '今天还没有待办。'}</p>}
    {rows.map(row => <div className="day-entry" key={row.id}>
      <button type="button" aria-pressed={!!row.doneOn} title={row.doneOn ? '恢复待办' : '标记完成'}
        aria-label={(row.doneOn ? '恢复 ' : '完成 ') + row.text} disabled={busy || !!editing}
        onClick={() => void replace({ ...row, doneOn: row.doneOn ? null : today })}>
        {row.doneOn && <IconCheck />}</button>
      <span>{row.text}{(row.doneOn || row.due !== today) && <small>{row.doneOn ? row.doneOn.slice(5) + ' 完成' : row.due < today ? '从 ' + row.due.slice(5) + ' 延续' : row.due.slice(5)}</small>}</span>
      {!row.doneOn && <button title={tab === 'later' ? '移到今天' : '移到明天'} disabled={busy || !!editing} type="button"
        onClick={() => void replace({ ...row, due: tab === 'later' ? today : tomorrow })}><IconClock /></button>}
      <button title="编辑" disabled={busy || !!editing} type="button" onClick={() => { edit(row); change(row.text); field.current?.focus() }}><IconEdit /></button>
      <button title="移除" disabled={busy || !!editing} type="button" onClick={() => void save(book.items.filter(item => item.id !== row.id), row)}><IconTrash /></button>
    </div>)}
  </section>
}
