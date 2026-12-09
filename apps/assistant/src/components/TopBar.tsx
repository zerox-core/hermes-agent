import { useState } from 'react'

import type { AssistantSession, CloudEnvMode, EndpointKind, LeaseSnapshot, ThemeMode } from '../types/assistant'

interface TopBarProps {
  endpoint: EndpointKind
  cloudEnvMode: CloudEnvMode
  localBridgeEnabled: boolean
  lease: LeaseSnapshot
  localGatewayWarm: boolean
  theme: ThemeMode
  sidebarOpen: boolean
  inspectorOpen: boolean
  activeTasks: AssistantSession[]
  onToggleLocalBridge: () => void
  onSelectTheme: (theme: ThemeMode) => void
  onToggleSidebar: () => void
  onToggleInspector: () => void
  onToggleMobileSidebar: () => void
  onOpenCommand: () => void
  onOpenSettings: () => void
  onJumpSession: (id: string) => void
  onApproveTask: (id: string) => void
  onPauseTask: (id: string) => void
}

export function TopBar(props: TopBarProps) {
  const [openMenu, setOpenMenu] = useState<'task' | null>(null)

  const envLabel =
    props.cloudEnvMode === 'local_only'
      ? '本地开发'
      : props.cloudEnvMode === 'sandbox'
        ? '测试沙盒'
        : '生产云端'

  const statusText =
    props.cloudEnvMode === 'local_only'
      ? props.localGatewayWarm
        ? '本地网关在线 · 不触碰生产云端'
        : '本地网关待机 · 点击连接'
      : props.cloudEnvMode === 'sandbox'
        ? '测试沙盒隔离中 · 本地桥接就绪'
        : props.endpoint === 'cloud' && props.lease.readOnly
          ? 'Hub 只读（他端持有）'
          : '本地直连 + 云端已同步'

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button className="mobile-menu-btn" onClick={props.onToggleMobileSidebar} type="button" aria-label="展开会话列表">
          ☰
        </button>

        <button
          className={`icon-sq-btn desktop-sidebar-btn ${props.sidebarOpen ? 'active' : ''}`}
          onClick={props.onToggleSidebar}
          title={props.sidebarOpen ? '收起左侧栏 (Ctrl+B)' : '展开左侧栏 (Ctrl+B)'}
          type="button"
          aria-label="开关左侧栏"
        >
          ◧
        </button>

        <button
          className={`pill-btn env-pill ${props.cloudEnvMode === 'sandbox' ? 'sandbox' : ''}`}
          onClick={props.onOpenSettings}
          title="点击切换环境档位（本地开发 / 测试沙盒 / 生产云端）"
          type="button"
        >
          <span className={`dot ${props.cloudEnvMode === 'sandbox' ? 'dot-amber' : props.localGatewayWarm ? 'dot-green' : 'dot-muted'}`} />
          <span>{envLabel}</span>
        </button>

        <button className="status-pill" onClick={props.onOpenSettings} type="button">
          <span>{statusText}</span>
        </button>

        {props.cloudEnvMode !== 'local_only' && (
          <button
            className={`pill-btn ${props.localBridgeEnabled ? 'active-pill' : ''}`}
            onClick={props.onToggleLocalBridge}
            title="开启后，跨端/云端会话可直接按需调用本机桌面文件与工具，无需切换窗口"
            type="button"
          >
            <span>{props.localBridgeEnabled ? '本机桥接：开' : '本机桥接：关'}</span>
          </button>
        )}
      </div>

      <div className="topbar-right">
        <button className="pill-btn" onClick={() => setOpenMenu(prev => (prev === 'task' ? null : 'task'))} type="button">
          <span>任务</span>
          {props.activeTasks.length > 0 && <span className="task-badge">{props.activeTasks.length}</span>}
        </button>

        <div className="theme-switch-pill" role="group" aria-label="深色与浅色主题">
          <button className={`theme-dot theme-dot-dark ${props.theme === 'dark' ? 'active' : ''}`} onClick={() => props.onSelectTheme('dark')} type="button" aria-label="深空暗色" />
          <button className={`theme-dot theme-dot-light ${props.theme === 'light' ? 'active' : ''}`} onClick={() => props.onSelectTheme('light')} type="button" aria-label="暖象牙浅色" />
        </div>

        <button className="icon-sq-btn" onClick={props.onOpenCommand} title="命令面板 (Ctrl+K)" type="button" aria-label="命令面板">⌘</button>

        <button
          className={`icon-sq-btn ${props.inspectorOpen ? 'active' : ''}`}
          onClick={props.onToggleInspector}
          title={props.inspectorOpen ? '收起右侧面板 (Ctrl+\\)' : '展开右侧面板 (Ctrl+\\)'}
          type="button"
          aria-label="开关右侧面板"
        >
          ◫
        </button>

        <button className="user-avatar" onClick={props.onOpenSettings} title="连接与配置中心" type="button" aria-label="连接与设置">J</button>
      </div>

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
