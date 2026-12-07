import { useEffect, useState } from 'react'

import { ChatView } from './components/ChatView'
import { Inspector } from './components/Inspector'
import { type ActiveModal, Modals } from './components/Modals'
import { Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import { useAssistantStore } from './store/useAssistantStore'

export function App() {
  const store = useAssistantStore()
  const [modal, setModal] = useState<ActiveModal>(null)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setModal('command')
      } else if (e.key === 'Escape') {
        setModal(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const activeTasks = store.sessions.filter(s => s.status === 'running' || s.status === 'waiting')

  return (
    <div className="app-shell">
      <TopBar
        endpoint={store.activeEndpoint}
        lease={store.lease}
        localGatewayWarm={store.localGatewayWarm}
        model={store.model}
        models={store.models}
        theme={store.theme}
        inspectorOpen={store.inspectorOpen}
        activeTasks={activeTasks}
        onSwitchEndpoint={store.switchEndpointIntent}
        onSelectModel={id => { store.setModel(id); store.notify(`已切换模型为 ${id}`) }}
        onSelectTheme={store.setTheme}
        onToggleInspector={() => store.setInspectorOpen(v => !v)}
        onToggleMobileSidebar={() => setMobileSidebarOpen(v => !v)}
        onOpenCommand={() => setModal('command')}
        onOpenSettings={() => setModal('settings')}
        onJumpSession={id => { store.selectSession(id); setMobileSidebarOpen(false) }}
        onApproveTask={store.approveTask}
        onPauseTask={store.pauseTask}
      />

      <div className={`workbench ${store.inspectorOpen ? '' : 'inspector-closed'}`}>
        <Sidebar
          mobileOpen={mobileSidebarOpen}
          todayTasks={store.todayTasks}
          sessions={store.sessions}
          activeSessionId={store.activeSessionId}
          searchQuery={store.searchQuery}
          collapsedGroups={store.collapsedGroups}
          devices={store.devices}
          deviceFilter={store.deviceFilter}
          onToggleToday={store.toggleTodayTask}
          onJumpSession={id => { store.selectSession(id); setMobileSidebarOpen(false) }}
          onNewSession={() => { store.selectSession(null); setMobileSidebarOpen(false) }}
          onSearchChange={store.setSearchQuery}
          onToggleGroup={store.toggleGroup}
          onSelectDeviceFilter={store.setDeviceFilter}
        />

        <ChatView
          session={store.activeSession}
          theme={store.theme}
          endpoint={store.activeEndpoint}
          draftEndpoint={store.draftEndpoint}
          lease={store.lease}
          onToggleDraftEndpoint={() => store.setDraftEndpoint(prev => (prev === 'cloud' ? 'local' : 'cloud'))}
          onTakeoverLease={() => void store.takeoverCloudLease()}
          onSendMessage={store.sendMessage}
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
          memoryCount={store.memories.length}
          skills={store.skills}
          permissions={store.permissions}
          outlineDoc={store.outlineDoc}
          onChangeRightMode={store.setRightMode}
          onChangeAssistantTab={store.setAssistantTab}
          onChangeWorkbenchTab={store.setWorkbenchTab}
          onOpenPersona={() => setModal('persona')}
          onOpenMemory={() => setModal('memory')}
          onToggleSkill={store.toggleSkill}
          onTogglePermission={store.togglePermission}
          onChangeOutline={store.setOutlineDoc}
          onSaveOutline={() => store.notify('项目大纲.md 已保存')}
        />
      </div>

      <Modals
        modal={modal}
        persona={store.persona}
        memories={store.memories}
        hubConfig={store.hubConfig}
        lease={store.lease}
        onClose={() => setModal(null)}
        onSavePersona={store.savePersona}
        onArchiveMemory={store.archiveMemory}
        onSaveHubConnection={store.saveHubConnection}
        onToggleReadOnlyDemo={() => store.setLease(prev => ({ ...prev, readOnly: !prev.readOnly, heldByMe: prev.readOnly }))}
        onRunCommand={cmd => {
          if (cmd === 'main') store.selectSession('main')
          else if (cmd === 'new') { store.selectSession(null); store.setDraftEndpoint('cloud') }
          else if (cmd === 'new-local') { store.selectSession(null); store.setDraftEndpoint('local') }
          else if (cmd === 'toggle-theme') store.setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))
        }}
      />

      {store.toast && <div className="toast">{store.toast}</div>}
    </div>
  )
}
