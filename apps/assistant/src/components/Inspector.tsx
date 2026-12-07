import type { AssistantTab, EndpointKind, LeaseSnapshot, PersonaConfig, RightPanelMode, WorkbenchTab } from '../types/assistant'

interface InspectorProps {
  rightMode: RightPanelMode
  assistantTab: AssistantTab
  workbenchTab: WorkbenchTab
  endpoint: EndpointKind
  lease: LeaseSnapshot
  localGatewayWarm: boolean
  persona: PersonaConfig
  memoryCount: number
  skills: Record<string, boolean>
  permissions: Record<string, boolean>
  outlineDoc: string
  onChangeRightMode: (m: RightPanelMode) => void
  onChangeAssistantTab: (t: AssistantTab) => void
  onChangeWorkbenchTab: (t: WorkbenchTab) => void
  onOpenPersona: () => void
  onOpenMemory: () => void
  onToggleSkill: (k: string) => void
  onTogglePermission: (k: string) => void
  onChangeOutline: (val: string) => void
  onSaveOutline: () => void
}

export function Inspector(props: InspectorProps) {
  return (
    <aside className="inspector">
      <div className="mode-seg" role="tablist">
        <button className={`mode-seg-btn ${props.rightMode === 'assistant' ? 'active' : ''}`} onClick={() => props.onChangeRightMode('assistant')} type="button">助手</button>
        <button className={`mode-seg-btn ${props.rightMode === 'workbench' ? 'active' : ''}`} onClick={() => props.onChangeRightMode('workbench')} type="button">工作台</button>
      </div>

      {props.rightMode === 'assistant' ? (
        <>
          <div className="assistant-hero">
            <div className="hermes-orb"><span style={{ fontSize: 24, color: '#c95b38' }}>✦</span></div>
            <div style={{ fontSize: 17, fontWeight: 700 }}>{props.persona.shortName}</div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)' }}>
              <span className={`dot ${props.endpoint === 'cloud' && props.lease.readOnly ? 'dot-amber' : 'dot-green'}`} />
              <span>{props.endpoint === 'cloud' ? (props.lease.readOnly ? '云端只读' : '云端 Hub 同步中') : '本地网关模式'}</span>
            </div>
          </div>

          <div className="tool-seg" role="tablist">
            {([['identity', '身份'], ['skills', '技能'], ['permissions', '权限']] as const).map(([id, label]) => (
              <button key={id} className={`tool-seg-btn ${props.assistantTab === id ? 'active' : ''}`} onClick={() => props.onChangeAssistantTab(id)} type="button">
                <span>{id === 'identity' ? '👤' : id === 'skills' ? '✦' : '🛡'}</span>
                <span>{label}</span>
              </button>
            ))}
          </div>

          {props.assistantTab === 'identity' && (
            <>
              <div className="widget-grid">
                <button className="widget-tile widget-persona" onClick={props.onOpenPersona} type="button">
                  <div>
                    <div style={{ fontSize: 16, fontWeight: 700 }}>人设</div>
                    <div style={{ fontSize: 11, opacity: 0.88, marginTop: 3 }}>性格 · 语气 · 边界</div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 600 }}><span>已同步</span><span>›</span></div>
                </button>
                <button className="widget-tile widget-memory" onClick={props.onOpenMemory} type="button">
                  <div>
                    <div style={{ fontSize: 16, fontWeight: 700 }}>记忆</div>
                    <div style={{ fontSize: 11, opacity: 0.88, marginTop: 3 }}>跨端 · 自动沉淀</div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 600 }}><span>{props.memoryCount} 条</span><span>›</span></div>
                </button>
              </div>
              <div className="kv-card">
                <div className="kv-row"><span style={{ color: 'var(--text-secondary)' }}>当前人设</span><span style={{ fontWeight: 500 }}>{props.persona.name}</span></div>
                <div className="kv-row"><span style={{ color: 'var(--text-secondary)' }}>记忆联通</span><span style={{ color: 'var(--accent-green)', display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="dot dot-green" />四端已同步</span></div>
              </div>
            </>
          )}

          {props.assistantTab === 'skills' && (
            <div className="panel-card">
              {[['dailyBrief', '每日飞书简报', '早 08:00 汇总日程并待审批'], ['webDigest', '网页与长文速读', '自动提炼核心结论与待办'], ['fileOrganize', '本机文件归档', '仅本地会话按需调用'], ['reminder', '跨端定时提醒', '同步推送到桌面与手机']].map(([key, title, desc]) => (
                <div key={key} className="perm-row">
                  <div><div style={{ fontWeight: 500 }}>{title}</div><div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{desc}</div></div>
                  <button className={`switch ${props.skills[key] ? 'on' : ''}`} onClick={() => props.onToggleSkill(key)} type="button" aria-label={title} />
                </div>
              ))}
            </div>
          )}

          {props.assistantTab === 'permissions' && (
            <div className="panel-card">
              {[['localFiles', '本地文件读写', '仅在本地会话按需启用'], ['webSearch', '联网检索', '查询实时资料与网页摘要'], ['crossMemory', '跨端记忆写入', '同步至 Android / 飞书 / Web'], ['autoBrief', '免审批自动推送', '关闭时飞书简报需你确认']].map(([key, title, desc]) => (
                <div key={key} className="perm-row">
                  <div><div style={{ fontWeight: 500 }}>{title}</div><div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{desc}</div></div>
                  <button className={`switch ${props.permissions[key] ? 'on' : ''}`} onClick={() => props.onTogglePermission(key)} type="button" aria-label={title} />
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <button onClick={() => props.onChangeRightMode('assistant')} style={{ alignSelf: 'flex-start', fontSize: 12, color: 'var(--text-secondary)' }} type="button">← 返回助手面板</button>
          <div className="wb-tabs">
            {([['files', '文件'], ['preview', '预览'], ['status', '状态']] as const).map(([id, label]) => (
              <button key={id} className={`wb-tab ${props.workbenchTab === id ? 'active' : ''}`} onClick={() => props.onChangeWorkbenchTab(id)} type="button">{label}</button>
            ))}
          </div>
          {props.workbenchTab === 'files' && (
            <div className="panel-card">
              {['项目大纲.md', '评审反馈清单.md', '每日简报模板.md'].map(file => (
                <button key={file} className="pop-item" onClick={() => props.onChangeWorkbenchTab('preview')} type="button">
                  <span>📄 {file}</span><span style={{ fontSize: 11, color: 'var(--accent-clay)' }}>预览</span>
                </button>
              ))}
            </div>
          )}
          {props.workbenchTab === 'preview' && (
            <div className="panel-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 600 }}>项目大纲.md</span>
                <button className="btn-primary" onClick={props.onSaveOutline} type="button">保存</button>
              </div>
              <textarea className="wb-editor" value={props.outlineDoc} onChange={e => props.onChangeOutline(e.target.value)} />
            </div>
          )}
          {props.workbenchTab === 'status' && (
            <div className="panel-card" style={{ background: '#0d0d0f', color: '#c8f5d4', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 11.5 }}>
              <div>$ hermes status --light</div>
              <div style={{ color: '#8b949e' }}>session-endpoint: {props.endpoint}</div>
              <div style={{ color: '#8b949e' }}>local-gateway: {props.endpoint === 'local' || props.localGatewayWarm ? 'running (lazy)' : 'standby (0 MB)'}</div>
              <div>✓ 按需挂载，切走即释放占用</div>
            </div>
          )}
        </>
      )}
    </aside>
  )
}
