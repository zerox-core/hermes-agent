import { useEffect, useRef, useState } from 'react'
import type { ProjectItem } from '../types/assistant'
import { invokeNative, isTauriRuntime } from '../services/tauri-bridge'
import { briefing, type Period, priority, summarize, type ProjectReport, type ReportRow } from '../services/workspace-digest'
import { IconBranch, IconClose, IconFolder, IconPlus, IconRefresh } from './Icons'
import './workspace-digest.css'

interface Props {
  projects: ProjectItem[]
  home: string
  requestedPeriod: Period | null
  onClose: () => void
  onAdd: () => void
}

function clock(unix: number) {
  return new Date(unix * 1000).toLocaleString('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
  })
}

function TaskList({ row }: { row: ReportRow }) {
  const items = briefing(row)
  if (!row.codex) return null
  const { unavailable, omitted } = row.codex
  return <>
    {items.map((item, index) =>
      <div key={index} className="task-line">
        <header>
          <b className={item.action ? 'needs-attention' : ''}>{item.label}</b>
          <span>Codex · {clock(item.time)}</span>
        </header>
        {item.action && <div>{item.action}</div>}
        {item.summary && <div>{item.summary}</div>}
        {item.text && item.text !== item.summary && item.text !== item.action &&
          <details><summary>回报摘录</summary><p>{item.text}</p></details>}
      </div>)}
    {!!unavailable && <p>{unavailable} 个会话未能核验本时段回报</p>}
    {!!omitted && <p>另有 {omitted} 个会话未展开</p>}
  </>
}

function ProjectResult({ row, codex, tasks }: { row: ReportRow; codex: boolean; tasks: boolean }) {
  const g = row.git
  return <article>
    <header><strong>{row.name}</strong>
      {g && <span><IconBranch />{g.branch || '分离 HEAD'}</span>}
    </header>
    {tasks && <TaskList row={row} />}
    <details className="git-report" open={!tasks}>
      <summary>Git 变化</summary>
    {!g ? <p>Git 数据不可用</p> : <>
      <div className="digest-stats">
        <span><b>{g.recent > 100 ? '100+' : g.recent}</b>近期提交</span>
        <span><b>{g.staged}</b>已暂存</span>
        <span><b>{g.modified}</b>估计未暂存</span>
        <span className={g.conflicts ? 'attention' : ''}><b>{g.conflicts}</b>冲突</span>
      </div>
      <p>{g.last ? '最新提交 · ' + clock(g.last) : '尚无提交'}</p>
    </>}
    </details>
    {codex && <p>{row.codex ? 'Codex · ' + row.codex.sessions + ' 个会话更新' +
      (row.codex.last ? ' · 最近 ' + clock(row.codex.last) : '') : 'Codex 数据不可用'}</p>}
  </article>
}

export function WorkspaceDigest({ projects, home, requestedPeriod, onClose, onAdd }: Props) {
  const [selection, choose] = useState<string[]>([])
  const [hours, setHours] = useState<Period>(requestedPeriod ?? 24)
  const [codex, include] = useState(false)
  const [tasks, readTasks] = useState(false)
  const [rows, setRows] = useState<ReportRow[]>([])
  const [running, setRunning] = useState(false)
  const generation = useRef(0)
  useEffect(() => () => { generation.current++ }, [])
  const available = projects.filter(p => !p.archived)
  const selected = available.filter(p => selection.includes(p.id))
  const busy = running || !!rows.length
  const ranked = [...rows].sort((a, b) => {
    const action = (row: ReportRow) => briefing(row).some(item => item.action)
    return Number(action(b)) - Number(action(a)) || priority(a) - priority(b)
  })
  const items = rows.flatMap(briefing)
  const attention = items.filter(item => item.action).length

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

  return <div className="modal-backdrop" onClick={onClose}>
    <section className="modal-card workspace-digest" role="dialog" aria-modal="true" aria-label="工作动态"
      onClick={e => e.stopPropagation()}>
      <header><h2><IconBranch size={17} />工作动态</h2>
        <button className="icon-sq-btn" aria-label="关闭工作动态" type="button" onClick={onClose}><IconClose /></button>
      </header>
      {!isTauriRuntime() ? <p>浏览器预览未连接桌面服务</p> : <>
        <div className="digest-controls">
          <div className="mode-seg" role="group" aria-label="时间范围">
            {([0, 24, 168] as const).map(n => <button className={'mode-seg-btn' + (hours === n ? ' active' : '')}
              disabled={running} type="button" key={n} aria-pressed={hours === n}
              onClick={() => { reset(); setHours(n) }}>{n === 0 ? '今天' : n === 24 ? '近 24 小时' : '近 7 天'}</button>)}
          </div>
          <div className="digest-sources">
            <label><input type="checkbox" disabled={running} checked={codex}
              onChange={e => { reset(); include(e.target.checked); readTasks(false) }} />计入 Codex 活动</label>
            <label><input type="checkbox" disabled={running} checked={tasks}
              onChange={e => { reset(); readTasks(e.target.checked); if (e.target.checked) include(true) }} />读取任务回报</label>
          </div>
        </div>
        {!busy && requestedPeriod !== null && <p>本机问答 · {tasks ? '已选择最新一轮 Codex 回报' : '本次仅统计变化'}</p>}
        {busy ? <>
          <div role="status" className="digest-summary">{running
            ? '正在检查 ' + (selected[rows.length]?.name ?? '') + ' · ' + rows.length + '/' + selected.length
            : summarize(rows, codex)}</div>
          {!running && tasks && <p>{attention ? `回报中有 ${attention} 条可能需要跟进` : items.some(item => item.state === 'report') ? '可用回报中未识别出待确认事项' : '本时段暂无可用的任务结论'}</p>}
          <div className="digest-list">
            {ranked.map(row =>
              <ProjectResult row={row} key={row.id} codex={codex} tasks={tasks} />)}
          </div>
        </> : <>
          <header><strong>本机项目</strong>
            <button type="button" onClick={onAdd}><IconPlus />添加项目</button>
          </header>
          <div className="digest-list">
            {!available.length && <p>当前档案还没有本机项目</p>}
            {available.map(p => <label className="digest-project" key={p.id}>
              <input type="checkbox" checked={selection.includes(p.id)} onChange={e =>
                choose(e.target.checked ? [...selection, p.id] : selection.filter(id => id !== p.id))} />
              <IconFolder /><span>{p.name}<small>{p.path}</small></span>
            </label>)}
          </div>
        </>}
        <footer>
          <p>{busy && tasks ? '本机摘录 · 以实际验收为准' : busy ? '仅统计已跟踪文件 · 未暂存为估计值' : '仅本机 · 本次已选 ' + selected.length + ' 个项目'}</p>
          {busy && <button type="button" onClick={reset}>{running ? '取消' : '重新选择'}</button>}
          {!running && <button className="btn-primary" type="button" onClick={() => void run()} disabled={!selected.length}>
            {busy ? <><IconRefresh />刷新</> : '生成摘要'}
          </button>}
        </footer>
      </>}
    </section>
  </div>
}
