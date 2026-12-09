import { useEffect, useState } from 'react'

import { ChatView } from './components/ChatView'
import { Inspector } from './components/Inspector'
import { type ActiveModal, type ControlCenterTab, Modals } from './components/Modals'
import { ModelPickerModal } from './components/ModelPickerModal'
import { Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import type { NativeSkillItem } from './services/hermes-harness'
import { useAssistantStore } from './store/useAssistantStore'
import type { ProjectItem } from './types/assistant'

export function App() {
  const store = useAssistantStore()
  const [modal, setModal] = useState<ActiveModal>(null)
  const [settingsTab, setSettingsTab] = useState<ControlCenterTab>('gateway')
  const [editingSkillName, setEditingSkillName] = useState<string | null>(null)
  const [editingProject, setEditingProject] = useState<ProjectItem | null>(null)
  const [modelPickerOpen, setModelPickerOpen] = useState(false)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)

  const editingSkill: NativeSkillItem | null = editingSkillName
    ? store.nativeSkills.find(s => s.name === editingSkillName) ?? { name: editingSkillName }
    : null

  const draftProject: ProjectItem | null = store.draftProjectId
    ? store.projects.find(p => p.id === store.draftProjectId) ?? null
    : null

  const openControlCenter = (tab: ControlCenterTab = 'gateway') => {
    setSettingsTab(tab)
    setModal('settings')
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
        setModelPickerOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store.setInspectorOpen, store.setSidebarOpen])

  const activeTasks = store.sessions.filter(s => s.status === 'running' || s.status === 'waiting')
  const windowLabel = store.activeSession ? store.activeSession.title : draftProject ? `新会话 · ${draftProject.name}` : '新会话'
  const totalMemoryCount = store.localMemories.length > 0 ? store.localMemories.length : store.memories.length

  return (
    <div className="app-shell">
      <TopBar
        endpoint={store.activeEndpoint}
        cloudEnvMode={store.cloudEnvMode}
        localBridgeEnabled={store.localBridgeEnabled}
        lease={store.lease}
        localGatewayWarm={store.localGatewayWarm}
        theme={store.theme}
        sidebarOpen={store.sidebarOpen}
        inspectorOpen={store.inspectorOpen}
        activeTasks={activeTasks}
        onToggleLocalBridge={() => void store.togglePermission('localBridge')}
        onSelectTheme={store.setTheme}
        onToggleSidebar={() => store.setSidebarOpen(v => !v)}
        onToggleInspector={() => store.setInspectorOpen(v => !v)}
        onToggleMobileSidebar={() => setMobileSidebarOpen(v => !v)}
        onOpenCommand={() => setModal('command')}
        onOpenSettings={() => openControlCenter('gateway')}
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
          onOpenCronSettings={() => openControlCenter('cron')}
          onJumpSession={id => { store.selectSession(id); setMobileSidebarOpen(false) }}
          onDeleteSession={store.deleteSession}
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
          endpoint={store.activeEndpoint}
          draftEndpoint={store.draftEndpoint}
          cloudEnvMode={store.cloudEnvMode}
          draftProject={draftProject}
          onClearDraftProject={() => store.startSessionInProject(null)}
          lease={store.lease}
          isStreaming={store.streamingSessionId !== null && store.streamingSessionId === store.activeSessionId}
          effectiveModel={store.effectiveModel}
          isWindowModelOverride={store.isWindowModelOverride}
          effectiveReasoning={store.effectiveReasoning}
          isWindowReasoningOverride={store.isWindowReasoningOverride}
          onOpenModelPicker={() => {
            setModelPickerOpen(true)
            if (store.models.length === 0 && !store.modelsLoading) {
              void store.refreshModels()
            }
          }}
          onSelectReasoning={store.applyReasoningSelection}
          onOpenControlCenter={openControlCenter}
          onSavePastedAttachment={store.savePastedAttachment}
          onSaveArchiveDoc={async (name, content) => {
            await store.saveArchiveDoc(name, content)
            store.setInspectorOpen(true)
            store.setRightMode('workbench')
            store.setWorkbenchTab('preview')
          }}
          onToggleDraftEndpoint={() => store.setDraftEndpoint(prev => (prev === 'cloud' ? 'local' : 'cloud'))}
          onTakeoverLease={() => void store.takeoverCloudLease()}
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
          endpoint={store.activeEndpoint}
          lease={store.lease}
          localGatewayWarm={store.localGatewayWarm}
          persona={store.persona}
          memoryCount={totalMemoryCount}
          nativeSkills={store.nativeSkills}
          skills={store.skills}
          permissions={store.permissions}
          archiveDocs={store.archiveDocs}
          activeDocName={store.activeDocName}
          activeDocContent={store.activeDocContent}
          cronJobs={store.cronJobs}
          onChangeRightMode={store.setRightMode}
          onChangeAssistantTab={store.setAssistantTab}
          onChangeWorkbenchTab={store.setWorkbenchTab}
          onOpenPersona={() => setModal('persona')}
          onOpenMemory={() => setModal('memory')}
          onOpenSkillEditor={sk => {
            setEditingSkillName(sk ? sk.name : null)
            setModal('skill')
          }}
          onLockNativeSkill={store.lockNativeSkill}
          onToggleNativeSkill={store.toggleNativeSkill}
          onToggleSkill={store.toggleSkill}
          onTogglePermission={store.togglePermission}
          onSelectArchiveDoc={store.selectArchiveDoc}
          onChangeActiveDocContent={store.setActiveDocContent}
          onSaveActiveDoc={store.saveArchiveDoc}
          onTriggerCronJob={store.triggerCronJob}
          onToggleCronJob={store.toggleCronJob}
          onOpenCronModal={() => openControlCenter('cron')}
          onCollapseInspector={() => store.setInspectorOpen(false)}
        />
      </div>

      <ModelPickerModal
        open={modelPickerOpen}
        windowLabel={windowLabel}
        models={store.models}
        loading={store.modelsLoading}
        error={store.modelsError}
        globalModel={store.globalModel}
        effectiveModel={store.effectiveModel}
        isWindowOverride={store.isWindowModelOverride}
        onClose={() => setModelPickerOpen(false)}
        onSelectModel={store.applyModelSelection}
        onResetWindowOverride={store.resetWindowModelOverride}
        onRefreshModels={store.refreshModels}
        onReconnectGateway={store.reconnectLocalGateway}
      />

      <Modals
        modal={modal}
        initialSettingsTab={settingsTab}
        editingSkill={editingSkill}
        editingProject={editingProject}
        activeSessionTitle={store.activeSession?.title ?? null}
        cloudEnvMode={store.cloudEnvMode}
        sandboxHub={store.sandboxHub}
        persona={store.persona}
        soulMd={store.soulMd}
        memories={store.memories}
        localMemories={store.localMemories}
        projectCloudMemoryEnabled={store.currentProjectCloudMemoryEnabled}
        onToggleProjectCloudMemory={store.toggleProjectCloudMemoryRecall}
        devices={store.devices}
        minimizeToTray={store.minimizeToTray}
        hubConfig={store.hubConfig}
        gatewayConfig={store.gatewayConfig}
        customEndpoints={store.customEndpoints}
        rawGatewayConfig={store.rawGatewayConfig}
        cronJobs={store.cronJobs}
        lease={store.lease}
        onClose={() => setModal(null)}
        onSavePersona={store.savePersona}
        onSaveSoulMd={store.saveSoulMd}
        onAppendLocalMemory={store.appendLocalMemory}
        onArchiveMemory={store.archiveMemory}
        onSaveGatewayConfig={store.saveLocalGatewayConfig}
        onReconnectGateway={store.reconnectLocalGateway}
        onChangeCloudEnvMode={store.setCloudEnvMode}
        onSaveSandboxHub={store.saveSandboxHub}
        onSaveHubConnection={store.saveHubConnection}
        onSaveProject={store.upsertProject}
        onLoadControlCenterData={store.loadControlCenterData}
        onSaveCustomEndpoint={store.saveCustomEndpoint}
        onDeleteCustomEndpoint={store.deleteCustomEndpoint}
        onSaveCapabilities={store.saveCapabilities}
        onCreateCronJob={store.createCronJob}
        onTriggerCronJob={store.triggerCronJob}
        onToggleCronJob={store.toggleCronJob}
        onToggleMinimizeToTray={store.toggleMinimizeToTray}
        onGetSkillContent={store.getNativeSkillContent}
        onCreateSkill={store.createNativeSkill}
        onUpdateSkillContent={store.updateNativeSkillContent}
        onLockSkill={store.lockNativeSkill}
        onToggleReadOnlyDemo={() => store.setLease(prev => ({ ...prev, readOnly: !prev.readOnly, heldByMe: prev.readOnly }))}
        onRunCommand={cmd => {
          if (cmd === 'main') store.selectSession('main')
          else if (cmd === 'new') { store.selectSession(null); store.setDraftEndpoint('cloud') }
          else if (cmd === 'new-local') { store.selectSession(null); store.setDraftEndpoint('local') }
          else if (cmd === 'settings-providers') openControlCenter('providers')
          else if (cmd === 'settings-capabilities') openControlCenter('capabilities')
          else if (cmd === 'settings-cron') openControlCenter('cron')
          else if (cmd === 'toggle-theme') store.setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))
        }}
      />

      {store.toast && <div className="toast">{store.toast}</div>}
    </div>
  )
}
