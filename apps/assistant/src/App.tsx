import { workQuestion, type Period } from './services/workspace-digest'
import { WorkspaceDigest } from './components/WorkspaceDigest'
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react'

import { ChatView } from './components/ChatView'
import { GlobalTooltip } from './components/GlobalTooltip'
import { Inspector } from './components/Inspector'
import { type ActiveModal, type ControlCenterTab, Modals } from './components/Modals'
import { Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import type { NativeSkillItem } from './services/hermes-harness'
import { useAssistantStore } from './store/useAssistantStore'
import type { ProjectItem } from './types/assistant'

export function App() {
  const store = useAssistantStore()
  const [requestedPeriod, setRequestedPeriod] = useState<Period | null>(null)
  const [modal, setModal] = useState<ActiveModal | 'digest'>(null)
  const [settingsTab, setSettingsTab] = useState<ControlCenterTab>('providers')
  const [editingSkillName, setEditingSkillName] = useState<string | null>(null)
  const [editingProject, setEditingProject] = useState<ProjectItem | null>(null)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  useEffect(() => {
    const compact = window.matchMedia('(max-width: 1040px)')
    const narrow = window.matchMedia('(max-width: 760px)')
    const collapse = () => {
      if (compact.matches) store.setInspectorOpen(false)
      setMobileSidebarOpen(false)
    }
    collapse()
    compact.addEventListener('change', collapse)
    narrow.addEventListener('change', collapse)
    return () => {
      compact.removeEventListener('change', collapse)
      narrow.removeEventListener('change', collapse)
    }
  }, [store.setInspectorOpen])
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = Number(window.localStorage.getItem('hermes_sidebar_w'))
    return Number.isFinite(saved) && saved >= 210 && saved <= 420 ? saved : 268
  })
  const [inspectorWidth, setInspectorWidth] = useState<number>(() => {
    const saved = Number(window.localStorage.getItem('hermes_inspector_w'))
    return Number.isFinite(saved) && saved >= 260 && saved <= 480 ? saved : 304
  })
  const [resizingPane, setResizingPane] = useState<'left' | 'right' | null>(null)
  const dragRef = useRef<{ pane: 'left' | 'right'; startX: number; startW: number } | null>(null)

  useEffect(() => {
    if (!resizingPane) return
    const onMove = (e: MouseEvent) => {
      const ctx = dragRef.current
      if (!ctx) return
      const dx = e.clientX - ctx.startX
      if (ctx.pane === 'left') {
        const next = Math.min(420, Math.max(210, Math.round(ctx.startW + dx)))
        setSidebarWidth(next)
        window.localStorage.setItem('hermes_sidebar_w', String(next))
      } else {
        const next = Math.min(480, Math.max(260, Math.round(ctx.startW - dx)))
        setInspectorWidth(next)
        window.localStorage.setItem('hermes_inspector_w', String(next))
      }
    }
    const onUp = () => {
      dragRef.current = null
      setResizingPane(null)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [resizingPane])

  const startResize = (pane: 'left' | 'right', e: ReactMouseEvent) => {
    e.preventDefault()
    dragRef.current = {
      pane,
      startX: e.clientX,
      startW: pane === 'left' ? sidebarWidth : inspectorWidth
    }
    setResizingPane(pane)
  }

  const editingSkill: NativeSkillItem | null = editingSkillName
    ? store.nativeSkills.find(s => s.name === editingSkillName) ?? { name: editingSkillName }
    : null

  const draftProject: ProjectItem | null = store.draftProjectId
    ? store.projects.find(p => p.id === store.draftProjectId) ?? null
    : null

  const openControlCenter = (tab: ControlCenterTab = 'providers') => {
    setSettingsTab(tab)
    setModal('settings')
  }

  const openCronInAssistant = () => {
    store.setInspectorOpen(true)
    store.setRightMode('assistant')
    store.setAssistantTab('cron')
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setModal('command')
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        store.setSidebarOpen(v => !v)
      } else if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault()
        store.setInspectorOpen(v => !v)
      } else if (e.key === 'Escape') {
        setModal(null)
        setMobileSidebarOpen(false)
        if (window.matchMedia('(max-width: 1040px)').matches) store.setInspectorOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store.setInspectorOpen, store.setSidebarOpen])

  const activeTasks = store.sessions.filter(s => s.status === 'running' || s.status === 'waiting')
  const shellStyle = {
    '--sidebar-w': `${sidebarWidth}px`,
    '--inspector-w': `${inspectorWidth}px`
  } as CSSProperties

  return (
    <div
      className={`app-shell ${store.inspectorOpen ? '' : 'inspector-closed'} ${resizingPane ? 'is-resizing' : ''}`}
      style={shellStyle}
    >
      <div className="main-stage">
        <TopBar
          localGatewayWarm={store.localGatewayWarm}
          cloudEnvMode={store.cloudEnvMode}
          theme={store.theme}
          sidebarOpen={store.sidebarOpen}
          activeTasks={activeTasks}
          onSelectTheme={store.setTheme}
          onToggleSidebar={() => store.setSidebarOpen(v => !v)}
          onToggleMobileSidebar={() => { store.setInspectorOpen(false); setMobileSidebarOpen(v => !v) }}
          onOpenCommand={() => setModal('command')}
          onOpenSettings={() => openControlCenter('providers')}
          onOpenConnectionSettings={() => openControlCenter('advanced')}
          onReconnectGateway={store.reconnectLocalGateway}
          onJumpSession={id => { store.selectSession(id); setMobileSidebarOpen(false) }}
          onApproveTask={store.approveTask}
          onPauseTask={store.pauseTask}
        />

        <div className={`workbench ${store.sidebarOpen ? '' : 'sidebar-closed'}`}>
          <Sidebar
            mobileOpen={mobileSidebarOpen}
            todayTasks={store.todayTasks}
            projects={store.projects}
            draftProjectId={store.draftProjectId}
            sessions={store.sessions}
            activeSessionId={store.activeSessionId}
            searchQuery={store.searchQuery}
            collapsedGroups={store.collapsedGroups}
            devices={store.devices}
            deviceFilter={store.deviceFilter}
            onToggleToday={store.toggleTodayTask}
            onOpenCronSettings={openCronInAssistant}
            onJumpSession={id => { store.selectSession(id); setMobileSidebarOpen(false) }}
            onArchiveSession={store.archiveSession}
            onRenameSession={store.renameSession}
            onExportSession={store.exportSessionMarkdown}
            onBranchSessionById={store.branchSessionById}
            onDeleteSession={store.deleteSession}
            onDeleteSessionGroup={store.deleteSessionsBulk}
            onNotify={store.notify}
            onNewSession={() => { store.startSessionInProject(null); setMobileSidebarOpen(false) }}
            onCreateProject={() => { setEditingProject(null); setModal('project') }}
            onEditProject={p => { setEditingProject(p); setModal('project') }}
            onArchiveProject={store.archiveProject}
            onDeleteProject={store.deleteProject}
            onNewSessionInProject={pid => { store.startSessionInProject(pid); setMobileSidebarOpen(false) }}
            onSearchChange={store.setSearchQuery}
            onToggleGroup={store.toggleGroup}
            onSelectDeviceFilter={store.setDeviceFilter}
          />

          {store.sidebarOpen && (
            <div
              className={`split-resizer split-resizer-left ${resizingPane === 'left' ? 'active' : ''}`}
              onMouseDown={e => startResize('left', e)}
              onDoubleClick={() => {
                setSidebarWidth(268)
                window.localStorage.setItem('hermes_sidebar_w', '268')
              }}
              title="拖动调节左侧栏宽度（双击重置）"
              role="separator"
              aria-orientation="vertical"
            />
          )}

          <ChatView
            session={store.activeSession}
            onOpenDigest={() => { setRequestedPeriod(null); setModal('digest') }}
            onOpenMemory={() => setModal('memory')}
            sessions={store.sessions}
            theme={store.theme}
            draftProject={draftProject}
            onClearDraftProject={() => store.startSessionInProject(null)}
            isStreaming={store.streamingSessionId !== null && store.streamingSessionId === store.activeSessionId}
            queuedItems={store.activeSession ? store.queuedMessages[store.activeSession.id] ?? [] : []}
            onRemoveQueued={id => {
              if (store.activeSession) store.removeQueuedMessage(store.activeSession.id, id)
            }}
            onSteerQueued={id => {
              if (store.activeSession) void store.steerQueuedMessage(store.activeSession.id, id)
            }}
            activeEndpoint={store.activeEndpoint}
            isProjectBoundSession={store.isProjectBoundSession}
            cloudEnvMode={store.cloudEnvMode}
            autoLocalRoute={store.autoLocalRoute}
            localBridgeEnabled={store.localBridgeEnabled}
            lease={store.lease}
            onSwitchEndpoint={store.switchEndpointIntent}
            onToggleAutoLocalRoute={store.toggleAutoLocalRoute}
            onToggleLocalBridge={() => void store.togglePermission('localBridge')}
            onOpenConnectionSettings={() => openControlCenter('advanced')}
            onTakeoverLease={store.takeoverCloudLease}
            models={store.models}
            modelsLoading={store.modelsLoading}
            modelsError={store.modelsError}
            globalModel={store.globalModel}
            effectiveModel={store.effectiveModel}
            isWindowModelOverride={store.isWindowModelOverride}
            effectiveReasoning={store.effectiveReasoning}
            isWindowReasoningOverride={store.isWindowReasoningOverride}
            onSelectModel={store.applyModelSelection}
            onResetWindowModel={store.resetWindowModelOverride}
            onRefreshModels={store.refreshModels}
            onReconnectGateway={store.reconnectLocalGateway}
            onOpenModelManager={() => openControlCenter('providers')}
            onSelectReasoning={store.applyReasoningSelection}
            onSavePastedAttachment={store.savePastedAttachment}
            onSaveArchiveDoc={async (name, content) => {
              await store.saveArchiveDoc(name, content)
              store.setInspectorOpen(true)
              store.setRightMode('workbench')
              store.setWorkbenchTab('preview')
            }}
            onSendMessage={async (text, mode) => {
              const period = workQuestion(text)
              if (period === null) return store.sendMessage(text, mode)
              setRequestedPeriod(period)
              setModal('digest')
            }}
            onInterrupt={store.interruptTurn}
            onRetryMessage={store.retryMessage}
            onEditAndResend={store.editAndResend}
            onBranchSession={store.branchSession}
            onOpenArtifact={() => { store.setInspectorOpen(true); store.setRightMode('workbench'); store.setWorkbenchTab('preview') }}
            onApproveBrief={store.approveTask}
            onDeferBrief={store.deferTask}
          />
        </div>

        {!store.inspectorOpen && (
          <div className="inspector-edge-dock">
            <button
              className="inspector-edge-tab"
              onClick={() => store.setInspectorOpen(true)}
              title="展开右侧助手栏 (Ctrl+\)"
              type="button"
              aria-label="展开右侧助手栏"
            >
              <span className="inspector-edge-grip" aria-hidden="true" />
              <span className="inspector-edge-label">‹ 助手</span>
            </button>
          </div>
        )}
      </div>

      {store.inspectorOpen && (
        <div
          className={`split-resizer split-resizer-right ${resizingPane === 'right' ? 'active' : ''}`}
          onMouseDown={e => startResize('right', e)}
          onDoubleClick={() => {
            setInspectorWidth(304)
            window.localStorage.setItem('hermes_inspector_w', '304')
          }}
          title="拖动调节右侧栏宽度（双击重置）"
          role="separator"
          aria-orientation="vertical"
        />
      )}

      {store.inspectorOpen && (
        <Inspector
          rightMode={store.rightMode}
          assistantTab={store.assistantTab}
          workbenchTab={store.workbenchTab}
          localGatewayWarm={store.localGatewayWarm}
          cloudEnvMode={store.cloudEnvMode}
          localBridgeEnabled={store.localBridgeEnabled}
          activeModelLabel={store.effectiveModel.model}
          persona={store.persona}
          nativeSkills={store.nativeSkills}
          skills={store.skills}
          permissions={store.permissions}
          devices={store.devices}
          minimizeToTray={store.minimizeToTray}
          archiveDocs={store.archiveDocs}
          activeDocName={store.activeDocName}
          activeDocContent={store.activeDocContent}
          cronJobs={store.cronJobs}
          onChangeRightMode={store.setRightMode}
          onChangeAssistantTab={store.setAssistantTab}
          onChangeWorkbenchTab={store.setWorkbenchTab}
          onOpenPersona={() => setModal('persona')}
          onOpenDigest={() => { setRequestedPeriod(null); setModal('digest') }}
          onOpenMemory={() => setModal('memory')}
          onOpenModelManager={() => openControlCenter('providers')}
          onOpenCapabilities={() => openControlCenter('capabilities')}
          onOpenSkillEditor={sk => {
            setEditingSkillName(sk ? sk.name : null)
            setModal('skill')
          }}
          onLockNativeSkill={store.lockNativeSkill}
          onToggleNativeSkill={store.toggleNativeSkill}
          onToggleSkill={store.toggleSkill}
          onTogglePermission={store.togglePermission}
          onToggleMinimizeToTray={store.toggleMinimizeToTray}
          onSelectArchiveDoc={store.selectArchiveDoc}
          onChangeActiveDocContent={store.setActiveDocContent}
          onSaveActiveDoc={store.saveArchiveDoc}
          onCreateCronJob={store.createCronJob}
          onTriggerCronJob={store.triggerCronJob}
          onToggleCronJob={store.toggleCronJob}
          onCollapseInspector={() => store.setInspectorOpen(false)}
        />
      )}

      {modal === 'digest' && <WorkspaceDigest
        key={JSON.stringify([store.gatewayConfig.hermesHome, store.projects.map(p => [p.id, p.path, p.archived])])}
        projects={store.projects} home={store.gatewayConfig.hermesHome}
        requestedPeriod={requestedPeriod}
        onClose={() => setModal(null)}
        onAdd={() => { setEditingProject(null); setModal('project') }}
      />}
      <Modals
        modal={modal === 'digest' ? null : modal}
        initialSettingsTab={settingsTab}
        editingSkill={editingSkill}
        editingProject={editingProject}
        activeSessionTitle={store.activeSession?.title ?? null}
        persona={store.persona}
        soulMd={store.soulMd}
        memoryContext={store.memoryContext}
        noteProjects={store.projects}
        onAddNoteProject={() => { setEditingProject(null); setModal('project') }}
        gatewayConfig={store.gatewayConfig}
        cloudEnvMode={store.cloudEnvMode}
        sandboxHub={store.sandboxHub}
        hubConfig={store.hubConfig}
        autoLocalRoute={store.autoLocalRoute}
        localBridgeEnabled={store.localBridgeEnabled}
        onSelectCloudEnvMode={store.setCloudEnvMode}
        onSaveSandboxHub={store.saveSandboxHub}
        onSaveHubConnection={store.saveHubConnection}
        onTestHubConnection={store.testHubConnection}
        onToggleAutoLocalRoute={store.toggleAutoLocalRoute}
        onToggleLocalBridge={() => void store.togglePermission('localBridge')}
        gatewayStatus={store.gatewayStatus}
        messagingPlatforms={store.messagingPlatforms}
        mcpServers={store.mcpServers}
        customEndpoints={store.customEndpoints}
        rawGatewayConfig={store.rawGatewayConfig}
        onTestMessagingPlatform={store.testMessagingPlatform}
        onToggleMcpServer={store.toggleMcpServer}
        onTestMcpServer={store.testMcpServer}
        onClose={() => setModal(null)}
        onSavePersona={store.savePersona}
        onSaveSoulMd={store.saveSoulMd}
        onSaveGatewayConfig={store.saveLocalGatewayConfig}
        onReconnectGateway={store.reconnectLocalGateway}
        onPickProjectFolder={store.pickProjectFolder}
        onSaveProject={store.upsertProject}
        onLoadControlCenterData={store.loadControlCenterData}
        onSaveCustomEndpoint={store.saveCustomEndpoint}
        onActivateCustomEndpoint={store.activateCustomEndpoint}
        onDeleteCustomEndpoint={store.deleteCustomEndpoint}
        onScanProviderModels={store.scanProviderModels}
        onSaveCapabilities={store.saveCapabilities}
        onGetSkillContent={store.getNativeSkillContent}
        onCreateSkill={store.createNativeSkill}
        onUpdateSkillContent={store.updateNativeSkillContent}
        onLockSkill={store.lockNativeSkill}
        onRunCommand={cmd => {
          if (cmd === 'main') store.selectSession('main')
          else if (cmd === 'new-local') { store.selectSession(null); store.setDraftEndpoint('local') }
          else if (cmd === 'settings-providers') openControlCenter('providers')
          else if (cmd === 'settings-capabilities') openControlCenter('capabilities')
          else if (cmd === 'open-cron') openCronInAssistant()
          else if (cmd === 'toggle-theme') store.setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))
        }}
      />

      {modal !== 'digest' && modal !== 'memory' && store.toast && <div className="toast">{store.toast}</div>}
      <GlobalTooltip />
    </div>
  )
}
