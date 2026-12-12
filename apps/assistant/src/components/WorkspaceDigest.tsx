import { useEffect, useRef, useState } from 'react'
import type { ProjectItem } from '../types/assistant'
import { invokeNative, isTauriRuntime } from '../services/tauri-bridge'
import { priority, summarize, type ProjectReport, type ReportRow } from '../services/workspace-digest'
import { IconBranch, IconClose, IconFolder, IconPlus, IconRefresh } from './Icons'
import './workspace-digest.css'

interface Props {
  projects: ProjectItem[]
  home: string
  onClose: () => void
  onAdd: () => void
}

function clock(unix: number) {
  return new Date(unix * 1000).toLocaleString('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
  })
}

function ProjectResult({ row, codex }: { row: ReportRow; codex: boolean }) {
  const g = row.git
  return <article>
    <header><strong>{row.name}</strong>
      {g && <span><IconBranch />{g.branch || '分离 HEAD'}</span>}
    </header>
    {!g ? <p>Git 数据不可用</p> : <>
      <div className="digest-stats">
        <span><b>{g.recent > 100 ? '100+' : g.recent}</b>近期提交</span>
        <span><b>{g.staged}</b>已暂存</span>
        <span><b>{g.modified}</b>估计未暂存</span>
        <span className={g.conflicts ? 'attention' : ''}><b>{g.conflicts}</b>冲突</span>
      </div>
      <p>{g.last ? '最新提交 · ' + clock(g.last) : '尚无提交'}</p>
    </>}
    {codex && <p>{row.codex ? 'Codex · ' + row.codex.sessions + ' 个会话更新' +
      (row.codex.last ? ' · 最近 ' + clock(row.codex.last) : '') : 'Codex 数据不可用'}</p>}
  </article>
}

export function WorkspaceDigest({ projects, home, onClose, onAdd }: Props) {
  const [selection, choose] = useState<string[]>([])
  const [hours, setHours] = useState(24)
  const [codex, include] = useState(false)
  const [rows, setRows] = useState<ReportRow[]>([])
  const [running, setRunning] = useState(false)
  const generation = useRef(0)
  useEffect(() => () => { generation.current++ }, [])
  const available = projects.filter(p => !p.archived)
  const selected = available.filter(p => selection.includes(p.id))
  const busy = running || !!rows.length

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
        projectId: p.id, expectedPath: p.path, hours, codex, expectedHome: home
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
            {[24, 168].map(n => <button className={'mode-seg-btn' + (hours === n ? ' active' : '')}
              disabled={running} type="button" key={n} aria-pressed={hours === n}
              onClick={() => { reset(); setHours(n) }}>{n === 24 ? '近 24 小时' : '近 7 天'}</button>)}
          </div>
          <label><input type="checkbox" disabled={running} checked={codex}
            onChange={e => { reset(); include(e.target.checked) }} />计入 Codex 活动</label>
        </div>
        {busy ? <>
          <div role="status" className="digest-summary">{running
            ? '正在检查 ' + (selected[rows.length]?.name ?? '') + ' · ' + rows.length + '/' + selected.length
            : summarize(rows, codex)}</div>
          <div className="digest-list">
            {[...rows].sort((a, b) => priority(a) - priority(b)).map(row =>
              <ProjectResult row={row} key={row.id} codex={codex} />)}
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
          <p>{busy ? '仅统计已跟踪文件 · 未暂存为估计值' : '仅本机 · 本次已选 ' + selected.length + ' 个项目'}</p>
          {busy && <button type="button" onClick={reset}>{running ? '取消' : '重新选择'}</button>}
          {!running && <button className="btn-primary" type="button" onClick={() => void run()} disabled={!selected.length}>
            {busy ? <><IconRefresh />刷新</> : '生成摘要'}
          </button>}
        </footer>
      </>}
    </section>
  </div>
}
