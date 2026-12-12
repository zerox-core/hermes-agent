import { useEffect, useRef, useState } from 'react'
import planet from '../assets/icons/hermes-orb.webp'
import type { ProjectItem } from '../types/assistant'
import { invokeNative, isTauriRuntime } from '../services/tauri-bridge'
import { briefing, type Period, priority, summarize, type ProjectReport, type ReportRow } from '../services/workspace-digest'
import {
  IconBranch, IconCheck, IconChevronRight, IconClose, IconFolder,
  IconLock, IconPlus, IconRefresh, IconSliders, IconSparkle
} from './Icons'
import './workspace-digest.css'

interface Props {
  projects: ProjectItem[]
  home: string
  requestedPeriod: Period | null
  onClose: () => void
  onAdd: () => void
}

const periods = [[0, '今天'], [24, '近 24 小时'], [168, '近 7 天']] as const
type Filter = 'all' | 'action' | 'interrupted'
type Items = ReturnType<typeof briefing>

function clock(unix: number) {
  const date = new Date(unix * 1000)
  const sameDay = date.toDateString() === new Date().toDateString()
  return date.toLocaleString('zh-CN', {
    ...(sameDay ? {} : { month: 'numeric', day: 'numeric' }), hour: '2-digit', minute: '2-digit', hour12: false
  })
}

function ProjectMark({ index }: { index: number }) {
  return <span className={'wd-mark wd-tint-' + index % 4}><IconFolder size={19} /></span>
}

function TaskList({ items }: { items: Items }) {
  return items.map((item, index) => {
    const tone = item.action ? 'action' : item.state === 'report' ? 'report' : 'neutral'
    const lead = item.action || item.summary
    const extra = item.text.replace(item.action, '').replace(item.summary, '').trim()
    return <div key={index} className={'wd-task' + (item.action ? ' wd-callout' : '')}>
      <div className="wd-line">
        <span className={'wd-status wd-' + tone}>{item.label}</span>
        <time>{clock(item.time)}</time>
      </div>
      {lead && <p className="wd-lead">{lead}</p>}
      {item.summary && item.action && <p className="wd-note">{item.summary}</p>}
      {extra && <details>
        <summary><IconChevronRight />回报摘录</summary>
        <p className="wd-excerpt">{item.text}</p>
      </details>}
    </div>
  })
}

function ProjectResult({ row, items, index, codex, tasks }: {
  row: ReportRow; items: Items; index: number; codex: boolean; tasks: boolean
}) {
  const g = row.git
  const c = row.codex
  const gitStats = g && [
    [g.recent > 100 ? '100+' : g.recent, '近期提交'],
    [g.staged, '已暂存'], [g.modified, '估计未暂存'], [g.conflicts, '冲突']
  ]
  return <article className="wd-result">
    <ProjectMark index={index} />
    <div className="wd-content">
      <header className="wd-line">
        <h3>{row.name}</h3>
        {g && <span className="wd-branch"><IconBranch /><bdi>{g.branch || '分离 HEAD'}</bdi></span>}
      </header>
      {tasks && <TaskList items={items} />}
      {tasks && !!c?.unavailable && <p className="wd-note">{c.unavailable} 个会话未能核验本时段回报</p>}
      {tasks && !!c?.omitted && <p className="wd-note">另有 {c.omitted} 个会话未展开</p>}
      <div className="wd-meta">
        {codex && <span>{c ? 'Codex · ' + c.sessions + ' 个会话更新' +
          (!items.length && c.last ? ' · ' + clock(c.last) : '') : 'Codex 数据不可用'}</span>}
        {!g ? <span>Git 数据不可用</span> : <details className="wd-git" open={!tasks}>
          <summary><IconChevronRight />Git 变化
            {!!g.conflicts && <b className="wd-warning">{g.conflicts} 项冲突</b>}
          </summary>
          <dl>{gitStats?.map(([value, label]) =>
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          <p>{g.last ? '最新提交 · ' + clock(g.last) : '尚无提交'}</p>
        </details>}
      </div>
    </div>
  </article>
}

function Reports({ rows, codex, tasks, projects }: { rows: ReportRow[]; codex: boolean; tasks: boolean; projects: ProjectItem[] }) {
  const [filter, setFilter] = useState<Filter>('all')
  const results = rows.map(row => {
    const index = projects.findIndex(p => p.id === row.id)
    const items = briefing(row)
    return { row, items, index, action: !!row.git?.conflicts || items.some(i => !!i.action),
      interrupted: items.some(i => i.state === 'interrupted') }
  }).sort((a, b) => Number(b.action) - Number(a.action) || priority(a.row) - priority(b.row))
  const tabs = [
    ['all', '全部项目', results.length],
    ['action', '待跟进', results.filter(r => r.action).length],
    ['interrupted', '已中断', results.filter(r => r.interrupted).length]
  ] as const
  const hasAction = tabs[1][2] > 0
  const hasReports = results.some(r => r.items.some(item => item.state === 'report'))
  return <>
    <div className="wd-overview" role="status">
      <h3>{hasAction ? <><em>{tabs[1][2]}</em> 个项目需要跟进</> :
        tasks && !hasReports ? '暂无可用的任务结论' : '项目概览'}</h3>
      <p>{summarize(rows, codex)}</p>
    </div>
    <nav className="wd-tabs" aria-label="筛选项目">
      {tabs.map(([key, title, count]) => (key === 'all' || count > 0) &&
        <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
          {title}<span>{count}</span>
        </button>)}
    </nav>
    <div key={filter} className="wd-scroll">
      {results.filter(r => filter === 'all' || r[filter]).map(result =>
        <ProjectResult key={result.row.id} {...result} codex={codex} tasks={tasks} />)}
    </div>
  </>
}

function Options({ codex, tasks, onCodex, onTasks }: {
  codex: boolean; tasks: boolean; onCodex: (value: boolean) => void; onTasks: (value: boolean) => void
}) {
  return <div className="wd-options">
    <label>
      <span>计入 Codex 活动<small>会话数量和更新时间</small></span>
      <input aria-label="计入 Codex 活动" type="checkbox" checked={codex}
        onChange={e => { onCodex(e.target.checked); if (!e.target.checked) onTasks(false) }} />
    </label>
    <label>
      <span>读取任务回报<small>最新结论和待确认事项</small></span>
      <input aria-label="读取任务回报" type="checkbox" checked={tasks}
        onChange={e => { onTasks(e.target.checked); if (e.target.checked) onCodex(true) }} />
    </label>
  </div>
}

export function WorkspaceDigest({ projects, home, requestedPeriod, onClose, onAdd }: Props) {
  const [selection, choose] = useState<string[]>([])
  const [hours, setHours] = useState<Period>(requestedPeriod ?? 24)
  const [codex, include] = useState(false)
  const [tasks, readTasks] = useState(false)
  const [rows, setRows] = useState<ReportRow[]>([])
  const [running, setRunning] = useState(false)
  const generation = useRef(0)
  const panel = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = panel.current!
    dialog.showModal()
    return () => { generation.current++; dialog.close() }
  }, [])
  const available = projects.filter(p => !p.archived)
  const selected = available.filter(p => selection.includes(p.id))
  const ready = !running && rows.length > 0

  function reset() {
    generation.current++
    setRunning(false)
    setRows([])
  }

  async function run() {
    if (running || !selected.length) return
    const request = ++generation.current
    setRows([])
    setRunning(true)
    for (const p of selected) {
      const data = await invokeNative<ProjectReport>('project_digest', {
        projectId: p.id, expectedPath: p.path, hours, codex, tasks, expectedHome: home
      }).catch(() => ({ git: null, codex: null }))
      if (request !== generation.current) return
      setRows(prev => [...prev, { ...data, id: p.id, name: p.name }])
    }
    setRunning(false)
  }

  return <dialog className="workspace-digest" ref={panel} aria-label="工作动态"
    onCancel={onClose} onClick={event => {
      if (event.target !== event.currentTarget) return
      const box = event.currentTarget.getBoundingClientRect()
      if (event.clientX < box.left || event.clientX > box.right ||
          event.clientY < box.top || event.clientY > box.bottom) onClose()
    }}>
    <header className="wd-top">
      <h2><img src={planet} alt="" />工作动态</h2>
      <div className="wd-period" role="group" aria-label="时间范围">
        {periods.map(([n, label]) => <button disabled={running} type="button" key={n}
          aria-pressed={hours === n} onClick={() => { if (hours !== n) { reset(); setHours(n) } }}>
          {label}
        </button>)}
      </div>
      <button className="wd-close" aria-label="关闭工作动态" type="button" onClick={onClose}><IconClose size={18} /></button>
    </header>
    {!isTauriRuntime() ? <p className="wd-empty">浏览器预览未连接桌面服务</p> : <>
      {running ? <div className="wd-progress" role="status">
        <p>正在检查 {selected[rows.length]?.name}</p>
        <progress value={rows.length} max={selected.length} />
        <small>{rows.length} / {selected.length}</small>
      </div> : ready ? <Reports rows={rows} codex={codex} tasks={tasks} projects={available} /> : <>
        <div className="wd-select-head">
          <h3>选择项目</h3>
          <button type="button" onClick={onAdd}><IconPlus size={15} />添加项目</button>
        </div>
        <div className="wd-scroll">
          {!available.length && <div className="wd-empty">
            <IconFolder size={28} />当前档案还没有本机项目
          </div>}
          {available.map((p, index) => <label className="digest-project" key={p.id}>
            <ProjectMark index={index} />
            <span>{p.name}<small>{p.path}</small></span>
            <input type="checkbox" checked={selection.includes(p.id)} onChange={e =>
              choose(e.target.checked ? [...selection, p.id] : selection.filter(id => id !== p.id))} />
            <IconCheck size={14} />
          </label>)}
        </div>
        <Options codex={codex} tasks={tasks} onCodex={include} onTasks={readTasks} />
      </>}
      <footer className="wd-footer">
        <span><IconLock size={13} />仅本机{!ready && !running && ' · 已选 ' + selected.length + ' 项'}</span>
        {(running || ready) && <button type="button" onClick={reset}>
          {!running && <IconSliders size={15} />}{running ? '取消' : '重新选择'}
        </button>}
        {!running && <button className="wd-primary" type="button" onClick={() => void run()} disabled={!selected.length}>
          {ready ? <><IconRefresh size={15} />刷新</> : <><IconSparkle size={16} />生成摘要</>}
        </button>}
      </footer>
    </>}
  </dialog>
}
