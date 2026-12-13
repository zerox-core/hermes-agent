import { useEffect, useState } from 'react'
import type { HermesHarnessClient, LocalMemoryEntry } from '../services/hermes-harness'
import type { HubClient } from '../services/hub-client'
import { canAccessHub, noteProjects, projectExcerpt } from '../services/private-memory'
import { sanitizeForCloudMemory } from '../services/memory-sync'
import type { AssistantSession, CloudEnvMode, HubConnectionConfig, MemoryItem, ProjectItem } from '../types/assistant'
import iconMemory from '../assets/icons/icon-memory.webp'
import { IconClose, IconCloud, IconFolder, IconMonitor, IconRefresh, IconSparkle } from './Icons'
import { BotHomes } from './BotHomes'
import { IconLayers, IconPlus, IconChevronRight } from './Icons'
import './memory-panel.css'

export interface MemoryContext {
  project: ProjectItem | null
  session: AssistantSession | null
  home: string
  harness: HermesHarnessClient
  hub: HubClient
  connection: HubConnectionConfig
  mode: CloudEnvMode
  revision: number
}

const sections = [
  ['native', '本机记忆', IconMonitor],
  ['project', '项目笔记', IconFolder],
  ['hub', '跨端收藏', IconCloud],
  ['bots', 'Bot 档案', IconLayers]
] as const
type Section = typeof sections[number][0]
type Listing = { local: LocalMemoryEntry[]; cloud: MemoryItem[] }

type PanelProps = {
  context: MemoryContext
  projects: ProjectItem[]
  onAddProject: () => void
  onClose: () => void
}

export function MemoryPanel({ context, projects, onAddProject, onClose }: PanelProps) {
  const [tab, select] = useState<Section>('native')
  const { project, session, home, connection, mode, revision } = context
  const scope = JSON.stringify([tab, project?.id, session?.id, home, connection.baseUrl, mode, revision])
  return <>
    <div className="mem-header">
      <div className="mem-title-group">
        <img className="mem-title-icon" alt="" src={iconMemory} />
        <span className="mem-title">我的记忆</span>
      </div>
      <button className="icon-sq-btn" type="button" aria-label="关闭记忆" onClick={onClose}><IconClose /></button>
    </div>
    <div className="mem-tabs" role="group" aria-label="保存位置">
      {sections.map(([id, label, Icon]) =>
        <button className={tab === id ? 'mem-tab active' : 'mem-tab'} type="button" key={id}
          aria-pressed={tab === id} onClick={() => select(id)}><Icon size={14} />{label}</button>)}
    </div>
    {tab === 'bots' ? <BotHomes key={scope} />
      : tab === 'project' ? <ProjectNotes key={scope} context={context}
        projects={noteProjects(projects)} onAddProject={onAddProject} />
      : <MemorySection key={scope} context={context} tab={tab} />}
  </>
}

function ProjectNotes({ context, projects, onAddProject }: Omit<PanelProps, 'onClose'>) {
  const [selected, choose] = useState(context.project?.id)
  const [drafts, setDrafts] = useState(() => new Map<string, string>())
  const target = projects.find(p => p.id === selected)
  if (!target) return <div className="private-memory">
    <header>
      <strong>{projects.length ? '选择笔记所属项目' : '暂无本机项目'}</strong>
      <button type="button" className="mem-ghost-btn" onClick={onAddProject}><IconPlus />添加项目</button>
    </header>
    <div className="mem-feed">
      {projects.map(p => <button type="button" key={p.id} className="note-choice" onClick={() => choose(p.id)}>
        <IconFolder /><span>{p.name}<small title={p.path}><bdi>{p.path}</bdi></small></span><IconChevronRight />
      </button>)}
    </div>
  </div>

  const bound = context.project?.id === target.id
  const key = JSON.stringify([target.id, target.path])
  return <MemorySection key={key} tab="project"
    context={{ ...context, project: target, session: bound ? context.session : null }}
    picker={{ projects, choose, bound, draft: drafts.get(key) ?? '', edit: text => setDrafts(prev => {
      const next = new Map(prev)
      if (text) next.set(key, text)
      else next.delete(key)
      return next
    }) }} />
}

type NotePicker = {
  projects: ProjectItem[]
  choose: (id: string) => void
  bound: boolean
  draft: string
  edit: (text: string) => void
}

function MemorySection({ context, tab, picker }: { context: MemoryContext; tab: Section; picker?: NotePicker }) {
  const { harness, hub, project, session, connection, mode } = context
  const cloud = tab === 'hub'
  const notes = tab === 'project'
  const [data, setData] = useState<Listing | null>(null)
  const [failed, setFailed] = useState(false)
  const [refresh, reload] = useState(0)
  const [cloudDraft, editCloud] = useState('')
  const draft = picker?.draft ?? cloudDraft
  const edit = picker?.edit ?? editCloud
  const [clientId, setClientId] = useState(() => crypto.randomUUID())
  const [feedback, report] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)
  const unavailable = !harness.isAvailable() ? '浏览器预览未连接桌面服务'
    : notes && !project ? '未选择项目'
    : cloud && mode === 'local_only' ? '仅本机模式，未连接 Hub'
    : cloud && !canAccessHub(mode, connection) ? '当前环境未配置匹配的 Hub 连接' : ''
  const slug = notes ? project?.id : undefined
  const content = cloud ? sanitizeForCloudMemory(draft) : draft.trim()

  useEffect(() => {
    if (unavailable) return
    let active = true
    async function load() {
      setFailed(false)
      setData(null)
      try {
        const result = cloud ? await hub.listMemories(50) : null
        if (cloud && !result) throw new Error()
        const local = cloud ? [] : await harness.listLocalMemories(slug)
        if (active) setData({ local, cloud: result ?? [] })
      } catch {
        if (active) setFailed(true)
      }
    }
    void load()
    return () => { active = false }
  }, [unavailable, cloud, slug, refresh, harness, hub])

  function change(text: string) {
    edit(text)
    setClientId(crypto.randomUUID())
    report('')
  }

  async function save() {
    if (!content || busy || unavailable || !data) return
    setBusy(true)
    try {
      if (cloud) {
        const result = await hub.saveMemory({ scope: 'global', content, clientId, source: 'desktop' })
        if (!result.ok || !result.entryId) throw new Error()
      } else if (notes && slug) {
        await harness.appendLocalMemory('project', content, slug)
      } else return
      change('')
      report(cloud ? '已保存到跨端收藏' : '已写入本机项目笔记')
      reload(v => v + 1)
    } catch {
      report('保存失败，草稿已保留')
    } finally { setBusy(false) }
  }

  async function archive(id: string) {
    if (confirm !== id) { setConfirm(id); return }
    setBusy(true)
    try {
      if (!await hub.archiveMemory(id)) throw new Error()
      setData(prev => prev && ({ ...prev, cloud: prev.cloud.filter(item => item.id !== id) }))
      report('已归档，原对话保留')
    } catch { report('归档失败，请重试') }
    finally { setBusy(false); setConfirm(null) }
  }

  return <div className="private-memory">
    <header>
      {picker && project ? <div className="note-target">
        <select aria-label="笔记所属项目" value={project.id} disabled={busy}
          onChange={e => picker.choose(e.target.value)}>
          {picker.projects.map(p => <option key={p.id} value={p.id}>
            {p.name}{picker.projects.some(other => other.id !== p.id && other.name === p.name)
              ? ' · ' + p.path.split(/[\\/]/).filter(Boolean).pop() : ''}
          </option>)}
        </select>
        <p>{picker.bound ? '当前对话项目' : '仅本机'} · <span title={project.path}><bdi>{project.path}</bdi></span></p>
      </div> : <div>
        <strong>{cloud ? (mode === 'sandbox' ? '测试 Hub' : '私人 Hub') : 'Hermes 原生档案'}</strong>
        <p>{cloud ? '手动收藏 · 最近 50 条' : '当前档案 · 只读 · 不自动上传'}</p>
      </div>}
      {!unavailable && <button className="mem-ghost-btn" type="button" disabled={busy || (!failed && !data)}
        onClick={() => { report(''); setConfirm(null); reload(v => v + 1) }}>
        <IconRefresh />{failed ? '重试' : '刷新'}
      </button>}
    </header>
    <div className="mem-feed">
      {tab === 'native' && ['USER.md', 'MEMORY.md'].map((title, i) => {
        const row = data?.local.find(m => m.title === title)
        return <details key={title + refresh} name="native-entries">
          <summary>
            <span><b>{i === 0 ? '关于你' : '长期记忆'}</b><small>{title}</small></span>
            <span>{row?.content.trim() ? new Date(row.updatedAt * 1000).toLocaleDateString('zh-CN') : data ? '暂无记录' : '未读取'}</span>
          </summary>
          {row?.content.trim() && <p>{row.content}</p>}
        </details>
      })}
      {unavailable || failed || !data ?
        <div className="mem-empty" role="status">{unavailable || (failed ? '读取失败，请检查连接或访问权限' : '正在读取…')}</div>
        : notes ? <p>{data.local[0]?.content || '当前项目暂无笔记'}</p>
        : cloud && (data.cloud.length === 0 ? <div className="mem-empty">还没有跨端收藏</div>
        : data.cloud.map(item => <article key={item.id}>
          <p>{item.text}</p>
          <footer><span>{item.source} · {item.time}</span>
            {confirm === item.id && <button type="button" disabled={busy} onClick={() => setConfirm(null)}>取消</button>}
            <button type="button" disabled={busy} onClick={() => void archive(item.id)}>{confirm === item.id ? '确认归档' : '归档'}</button>
          </footer>
        </article>))}
    </div>
    <div role="status">{feedback}</div>
    {(notes || cloud) && !unavailable && <div className="private-compose">
      <textarea disabled={busy} aria-label={cloud ? '收藏内容' : '项目笔记内容'} placeholder={cloud ? '写下想在其他私人设备上记住的事…' : '写一条项目笔记…'}
        value={draft} onChange={e => change(e.target.value)} rows={3} maxLength={2000} />
      {cloud && content !== draft.trim() && <p>脱敏后将保存「{content}」</p>}
      <footer>
        {notes && project && session && <button type="button" disabled={busy || !!draft.trim()} onClick={() => {
          const text = projectExcerpt(session, project)
          if (text) change(text)
          else report('当前没有可摘录的完整回复')
        }}><IconSparkle />摘录最近回复</button>}
        <button className="mem-composer-submit" type="button" disabled={!content || !data || busy}
          onClick={() => void save()}>{busy ? '保存中…' : cloud ? '收藏到 Hub' : '保存到本机'}</button>
      </footer>
    </div>}
  </div>
}
