import { useState } from 'react'

import type { AssistantSession, EndpointKind, LeaseSnapshot, ModelOption, ThemeMode } from '../types/assistant'

interface TopBarProps {
  endpoint: EndpointKind
  lease: LeaseSnapshot
  localGatewayWarm: boolean
  model: string
  models: ModelOption[]
  theme: ThemeMode
  inspectorOpen: boolean
  activeTasks: AssistantSession[]
  onSwitchEndpoint: (ep: EndpointKind) => void
  onSelectModel: (id: string) => void
  onSelectTheme: (theme: ThemeMode) => void
  onToggleInspector: () => void
  onToggleMobileSidebar: () => void
  onOpenCommand: () => void
  onOpenSettings: () => void
  onJumpSession: (id: string) => void
  onApproveTask: (id: string) => void
  onPauseTask: (id: string) => void
}

export function TopBar(props: TopBarProps) {
  const [openMenu, setOpenMenu] = useState<'model' | 'task' | null>(null)

  const statusText =
    props.endpoint === 'cloud'
      ? props.lease.readOnly
        ? 'Hub 只读（他端持有）'
        : props.localGatewayWarm
          ? 'Hub 已连接 · 本地已就绪'
          : 'Hub 已连接 · 本地 0 占用'
      : '本地网关运行中 · 数据仅留本机'

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button className="mobile-menu-btn" onClick={props.onToggleMobileSidebar} type="button" aria-label="展开会话列表">
          ☰
        </button>

        <div className="endpoint-seg" role="group" aria-label="执行端切换">
          <button className={`endpoint-btn ${props.endpoint === 'local' ? 'active' : ''}`} onClick={() => props.onSwitchEndpoint('local')} type="button">
            本地
          </button>
          <button className={`endpoint-btn ${props.endpoint === 'cloud' ? 'active' : ''}`} onClick={() => props.onSwitchEndpoint('cloud')} type="button">
            云端
          </button>
        </div>

        <button className="status-pill" onClick={props.onOpenSettings} type="button">
          <span className={`dot ${props.endpoint === 'cloud' && props.lease.readOnly ? 'dot-amber' : 'dot-green'}`} />
          <span>{statusText}</span>
        </button>
      </div>

      <div className="topbar-right">
        <button className="pill-btn" onClick={() => setOpenMenu(prev => (prev === 'model' ? null : 'model'))} type="button">
          <span style={{ color: 'var(--accent-blue)' }}>✦</span>
          <span>{props.model}</span>
          <span>▾</span>
        </button>

        <button className="pill-btn" onClick={() => setOpenMenu(prev => (prev === 'task' ? null : 'task'))} type="button">
          <span>任务</span>
          {props.activeTasks.length > 0 && <span className="task-badge">{props.activeTasks.length}</span>}
        </button>

        <div className="theme-switch-pill" role="group" aria-label="深色与浅色主题">
          <button className={`theme-dot theme-dot-dark ${props.theme === 'dark' ? 'active' : ''}`} onClick={() => props.onSelectTheme('dark')} type="button" aria-label="深空暗色" />
          <button className={`theme-dot theme-dot-light ${props.theme === 'light' ? 'active' : ''}`} onClick={() => props.onSelectTheme('light')} type="button" aria-label="暖象牙浅色" />
        </div>

        <button className="icon-sq-btn" onClick={props.onOpenCommand} type="button" aria-label="命令面板">⌘</button>

        <button className={`icon-sq-btn ${props.inspectorOpen ? 'active' : ''}`} onClick={props.onToggleInspector} type="button" aria-label="开关右侧面板">◫</button>

        <button className="user-avatar" onClick={props.onOpenSettings} type="button" aria-label="连接与设置">J</button>
      </div>

      {openMenu === 'model' && (
        <div className="popover" style={{ right: 170 }}>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', padding: '4px 8px 8px' }}>选择模型（Hub 同步）</div>
          {props.models.map(m => (
            <button key={m.id} className={`pop-item ${props.model === m.id ? 'active' : ''}`} onClick={() => { props.onSelectModel(m.id); setOpenMenu(null) }} type="button">
              <div>
                <div>{m.id}</div>
                <div style={{ fontSize: 11, color: 'var(--text-tertiary)', fontWeight: 400 }}>{m.desc}</div>
              </div>
              {props.model === m.id && <span>✓</span>}
            </button>
          ))}
        </div>
      )}

      {openMenu === 'task' && (
        <div className="popover" style={{ right: 96, minWidth: 288 }}>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', padding: '4px 8px 8px' }}>Agent 后台任务与审批（{props.activeTasks.length}）</div>
          {props.activeTasks.length === 0 ? (
            <div style={{ padding: 12, textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 12 }}>全部后台任务与审批已处理完毕</div>
          ) : (
            props.activeTasks.map(t => (
              <div key={t.id} className="pop-item" style={{ cursor: 'default' }}>
                <button style={{ textAlign: 'left', flex: 1 }} onClick={() => { props.onJumpSession(t.id); setOpenMenu(null) }} type="button">
                  <div style={{ fontWeight: 600 }}>{t.title}</div>
                  <div style={{ fontSize: 11, color: t.status === 'waiting' ? 'var(--accent-amber)' : 'var(--text-tertiary)' }}>{t.subtitle}</div>
                </button>
                {t.status === 'waiting' ? (
                  <button className="btn-approve" style={{ padding: '4px 9px', fontSize: 11 }} onClick={() => props.onApproveTask(t.id)} type="button">批准</button>
                ) : (
                  <button className="btn-secondary" style={{ padding: '4px 9px', fontSize: 11 }} onClick={() => props.onPauseTask(t.id)} type="button">暂停</button>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </header>
  )
}
