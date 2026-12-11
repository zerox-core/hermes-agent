import { useState } from 'react'

import type { AssistantSession, CloudEnvMode, ThemeMode } from '../types/assistant'

interface TopBarProps {
  localGatewayWarm: boolean
  cloudEnvMode: CloudEnvMode
  theme: ThemeMode
  sidebarOpen: boolean
  activeTasks: AssistantSession[]
  onSelectTheme: (theme: ThemeMode) => void
  onToggleSidebar: () => void
  onToggleMobileSidebar: () => void
  onOpenCommand: () => void
  onOpenSettings: () => void
  onOpenConnectionSettings: () => void
  onReconnectGateway: () => Promise<void>
  onJumpSession: (id: string) => void
  onApproveTask: (id: string) => void
  onPauseTask: (id: string) => void
}

export function TopBar(props: TopBarProps) {
  const [openMenu, setOpenMenu] = useState<'task' | null>(null)
  const envLabel =
    props.cloudEnvMode === 'local_only'
      ? props.localGatewayWarm
        ? '开发隔离 · 本地在线'
        : '本地待机 · 点击重连'
      : props.cloudEnvMode === 'sandbox'
        ? props.localGatewayWarm
          ? '测试沙盒 · 双端就绪'
          : '测试沙盒 · 本地待机'
        : props.localGatewayWarm
          ? '生产模式 · 双端就绪'
          : '生产模式 · 本地待机'

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button className="mobile-menu-btn" onClick={props.onToggleMobileSidebar} type="button" aria-label="展开会话列表">
          ☰
        </button>

        <button
          className={`icon-sq-btn desktop-sidebar-btn ${props.sidebarOpen ? 'active' : ''}`}
          onClick={props.onToggleSidebar}
          data-tooltip={props.sidebarOpen ? '收起左侧栏 (Ctrl+B)' : '展开左侧栏 (Ctrl+B)'}
          type="button"
          aria-label="开关左侧栏"
        >
          ◧
        </button>

        <button
          className={`pill-btn ${props.cloudEnvMode === 'sandbox' ? 'env-pill sandbox' : ''}`}
          onClick={() => {
            if (props.localGatewayWarm) props.onOpenConnectionSettings()
            else void props.onReconnectGateway()
          }}
          data-tooltip="点击配置本地网关与云端 Hub 双端连接"
          type="button"
        >
          <span className={`dot ${props.localGatewayWarm ? 'dot-green' : 'dot-amber'}`} />
          <span>{envLabel}</span>
        </button>
      </div>

      <div className="topbar-right">
        <button className="pill-btn" onClick={() => setOpenMenu(prev => (prev === 'task' ? null : 'task'))} data-tooltip="查看后台运行中的任务与待审批项" type="button">
          <span>任务</span>
          {props.activeTasks.length > 0 && <span className="task-badge">{props.activeTasks.length}</span>}
        </button>

        <div className="theme-switch-pill" role="group" aria-label="深色与浅色主题">
          <button className={`theme-dot theme-dot-dark ${props.theme === 'dark' ? 'active' : ''}`} onClick={() => props.onSelectTheme('dark')} data-tooltip="深空暗色主题" type="button" aria-label="深空暗色" />
          <button className={`theme-dot theme-dot-light ${props.theme === 'light' ? 'active' : ''}`} onClick={() => props.onSelectTheme('light')} data-tooltip="暖象牙浅色主题" type="button" aria-label="暖象牙浅色" />
        </div>

        <button className="icon-sq-btn" onClick={props.onOpenCommand} data-tooltip="命令面板 (Ctrl+K)" type="button" aria-label="命令面板">⌘</button>

        <button className="user-avatar" onClick={props.onOpenSettings} data-tooltip="模型与能力控制中心" type="button" aria-label="模型与能力配置">J</button>
      </div>

      {openMenu === 'task' && (
        <div className="popover" style={{ right: 56, minWidth: 288 }}>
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
