import { useState } from 'react'

import type { HubConnectionConfig, LeaseSnapshot, MemoryItem, PersonaConfig } from '../types/assistant'

export type ActiveModal = 'persona' | 'memory' | 'command' | 'settings' | null

interface ModalsProps {
  modal: ActiveModal
  persona: PersonaConfig
  memories: MemoryItem[]
  hubConfig: HubConnectionConfig
  lease: LeaseSnapshot
  onClose: () => void
  onSavePersona: (next: PersonaConfig) => Promise<void>
  onArchiveMemory: (id: string) => void
  onSaveHubConnection: (input: { baseUrl: string; token?: string; deviceName?: string }) => Promise<void>
  onToggleReadOnlyDemo: () => void
  onRunCommand: (cmd: 'main' | 'new' | 'new-local' | 'toggle-theme') => void
}

export function Modals(props: ModalsProps) {
  const [pName, setPName] = useState(props.persona.name)
  const [pTone, setPTone] = useState(props.persona.tone)
  const [pBound, setPBound] = useState(props.persona.boundary)
  const [hubUrl, setHubUrl] = useState(props.hubConfig.baseUrl)
  const [hubToken, setHubToken] = useState('')
  const [deviceName, setDeviceName] = useState(props.hubConfig.deviceName)

  if (!props.modal) return null

  return (
    <div className="modal-backdrop" onClick={props.onClose}>
      <div className="modal-card" onClick={e => e.stopPropagation()}>
        {props.modal === 'persona' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>编辑人设（同步至 Hub）</strong>
              <button className="icon-sq-btn" onClick={props.onClose} type="button">×</button>
            </div>
            <input className="field-input" value={pName} onChange={e => setPName(e.target.value)} placeholder="助手名称" />
            <textarea className="field-textarea" value={pTone} onChange={e => setPTone(e.target.value)} placeholder="性格与语气" />
            <textarea className="field-textarea" value={pBound} onChange={e => setPBound(e.target.value)} placeholder="安全边界" />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn-secondary" onClick={props.onClose} type="button">取消</button>
              <button className="btn-primary" onClick={() => { void props.onSavePersona({ name: pName.trim() || props.persona.name, shortName: (pName.trim().split('·')[0] || 'Hermes').trim(), tone: pTone.trim(), boundary: pBound.trim() }); props.onClose() }} type="button">保存并同步</button>
            </div>
          </>
        )}

        {props.modal === 'memory' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>跨端记忆（四端已同步）</strong>
              <button className="icon-sq-btn" onClick={props.onClose} type="button">×</button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {props.memories.map(m => (
                <div key={m.id} style={{ padding: '10px 12px', borderRadius: 12, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-tertiary)', marginBottom: 4 }}>
                    <span>[{m.source} · {m.time}]</span>
                    <button onClick={() => props.onArchiveMemory(m.id)} type="button">归档</button>
                  </div>
                  <div style={{ fontSize: 13 }}>{m.text}</div>
                </div>
              ))}
            </div>
          </>
        )}

        {props.modal === 'command' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>快捷命令（⌘K）</strong>
              <button className="icon-sq-btn" onClick={props.onClose} type="button">×</button>
            </div>
            {([['main', '✦ 回到「主助手 · 跨端」'], ['new', '＋ 新建云端空白会话'], ['new-local', '🖥 新建本地隐私会话'], ['toggle-theme', '◐ 切换深空 / 暖象牙主题']] as const).map(([cmd, label]) => (
              <button key={cmd} className="pop-item" onClick={() => { props.onRunCommand(cmd); props.onClose() }} type="button">
                <span>{label}</span>
              </button>
            ))}
          </>
        )}

        {props.modal === 'settings' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>Hub 连接与多端设置</strong>
              <button className="icon-sq-btn" onClick={props.onClose} type="button">×</button>
            </div>
            <input className="field-input" value={hubUrl} onChange={e => setHubUrl(e.target.value)} placeholder="Hub 地址（例如 https://hub.example.com）" />
            <input className="field-input" type="password" value={hubToken} onChange={e => setHubToken(e.target.value)} placeholder="Desktop Owner Token（仅存于原生安全层）" />
            <input className="field-input" value={deviceName} onChange={e => setDeviceName(e.target.value)} placeholder="设备展示名（如 Windows 桌面）" />
            <div className="perm-row">
              <div>
                <div style={{ fontWeight: 500 }}>演示“主助手只读横幅”</div>
                <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>模拟他端占用租约时的接管体验</div>
              </div>
              <button className={`switch ${props.lease.readOnly ? 'on' : ''}`} onClick={props.onToggleReadOnlyDemo} type="button" aria-label="切换只读演示" />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn-secondary" onClick={props.onClose} type="button">关闭</button>
              <button className="btn-primary" onClick={() => { void props.onSaveHubConnection({ baseUrl: hubUrl, token: hubToken, deviceName }); setHubToken(''); props.onClose() }} type="button">保存配置</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
