import { useEffect, useState } from 'react'

import { ChatView } from './components/ChatView'
import { Inspector } from './components/Inspector'
import { type ActiveModal, type ControlCenterTab, Modals } from './components/Modals'
import { Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import type { NativeSkillItem } from './services/hermes-harness'
import { useAssistantStore } from './store/useAssistantStore'
import type { ProjectItem } from './types/assistant'

export function App() {
  const store = useAssistantStore()
  const [modal, setModal] = useState<ActiveModal>(null)
  const [settingsTab, setSettingsTab] = useState<ControlCenterTab>('providers')
  const [editingSkillName, setEditingSkillName] = useState<string | null>(null)
  const [editingProject, setEditingProject] = useState<ProjectItem | null>(null)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)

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
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store.setInspectorOpen, store.setSidebarOpen])

  const activeTasks = store.sessions.filter(s => s.status === 'running' || s.status === 'waiting')
  const totalMemoryCount = store.localMemories.length > 0 ? store.localMemories.length : store.memories.length

  return (
    <div className="app-shell">
      <TopBar
        localGatewayWarm={store.localGatewayWarm}
        theme={store.theme}
        sidebarOpen={store.sidebarOpen}
        activeTasks={activeTasks}
        onSelectTheme={store.setTheme}
        onToggleSidebar={() => store.setSidebarOpen(v => !v)}
        onToggleMobileSidebar={() => setMobileSidebarOpen(v => !v)}
        onOpenCommand={() => setModal('command')}
        onOpenSettings={() => openControlCenter('providers')}
        onReconnectGateway={store.reconnectLocalGateway}
        onJumpSession={id => { store.selectSession(id); setMobileSidebarOpen(false) }}
        onApproveTask={store.approveTask}
        onPauseTask={store.pauseTask}
      />

      <div className={`workbench ${store.sidebarOpen ? '' : 'sidebar-closed'} ${store.inspectorOpen ? '' : 'inspector-closed'}`}>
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
          onDeleteSession={store.deleteSession}
          onDeleteSessionGroup={store.deleteSessionsBulk}
          onNewSession={() => { store.startSessionInProject(null); setMobileSidebarOpen(false) }}
          onCreateProject={() => { setEditingProject(null); setModal('project') }}
          onEditProject={p => { setEditingProject(p); setModal('project') }}
          onDeleteProject={store.deleteProject}
          onNewSessionInProject={pid => { store.startSessionInProject(pid); setMobileSidebarOpen(false) }}
          onSearchChange={store.setSearchQuery}
          onToggleGroup={store.toggleGroup}
          onSelectDeviceFilter={store.setDeviceFilter}
        />

        <ChatView
          session={store.activeSession}
          sessions={store.sessions}
          theme={store.theme}
          draftProject={draftProject}
          onClearDraftProject={() => store.startSessionInProject(null)}
          isStreaming={store.streamingSessionId !== null && store.streamingSessionId === store.activeSessionId}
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
          onSendMessage={store.sendMessage}
          onInterrupt={store.interruptTurn}
          onOpenArtifact={() => { store.setInspectorOpen(true); store.setRightMode('workbench'); store.setWorkbenchTab('preview') }}
          onApproveBrief={store.approveTask}
          onDeferBrief={store.deferTask}
        />

        <Inspector
          rightMode={store.rightMode}
          assistantTab={store.assistantTab}
          workbenchTab={store.workbenchTab}
          localGatewayWarm={store.localGatewayWarm}
          activeModelLabel={store.effectiveModel.model}
          persona={store.persona}
          memoryCount={totalMemoryCount}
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

      <Modals
        modal={modal}
        initialSettingsTab={settingsTab}
        editingSkill={editingSkill}
        editingProject={editingProject}
        activeSessionTitle={store.activeSession?.title ?? null}
        persona={store.persona}
        soulMd={store.soulMd}
        memories={store.memories}
        localMemories={store.localMemories}
        projectCloudMemoryEnabled={store.currentProjectCloudMemoryEnabled}
        onToggleProjectCloudMemory={store.toggleProjectCloudMemoryRecall}
        gatewayConfig={store.gatewayConfig}
        customEndpoints={store.customEndpoints}
        rawGatewayConfig={store.rawGatewayConfig}
        onClose={() => setModal(null)}
        onSavePersona={store.savePersona}
        onSaveSoulMd={store.saveSoulMd}
        onAppendLocalMemory={store.appendLocalMemory}
        onArchiveMemory={store.archiveMemory}
        onSaveGatewayConfig={store.saveLocalGatewayConfig}
        onReconnectGateway={store.reconnectLocalGateway}
        onPickProjectFolder={store.pickProjectFolder}
        onSaveProject={store.upsertProject}
        onLoadControlCenterData={store.loadControlCenterData}
        onSaveCustomEndpoint={store.saveCustomEndpoint}
        onActivateCustomEndpoint={store.activateCustomEndpoint}
        onDeleteCustomEndpoint={store.deleteCustomEndpoint}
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

      {store.toast && <div className="toast">{store.toast}</div>}
    </div>
  )
}
