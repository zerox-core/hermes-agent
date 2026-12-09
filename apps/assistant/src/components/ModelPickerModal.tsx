import { useMemo, useState } from 'react'

import type { ModelOption } from '../types/assistant'

export interface ModelSelection {
  provider: string
  model: string
}

const IMPORTED_MODELS_KEY = 'hermes_assistant_imported_models_v1'

function loadImportedModels(): ModelOption[] {
  try {
    const raw = window.localStorage.getItem(IMPORTED_MODELS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as ModelOption[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveImportedModels(list: ModelOption[]): void {
  try {
    window.localStorage.setItem(IMPORTED_MODELS_KEY, JSON.stringify(list))
  } catch {
    // ignore storage errors
  }
}

interface ModelPickerModalProps {
  open: boolean
  windowLabel: string
  models: ModelOption[]
  loading?: boolean
  error?: string | null
  globalModel: ModelSelection
  effectiveModel: ModelSelection
  isWindowOverride: boolean
  onClose: () => void
  onSelectModel: (choice: ModelSelection, scope: 'window' | 'global') => Promise<void>
  onResetWindowOverride: () => Promise<void>
  onRefreshModels: () => Promise<void>
  onReconnectGateway?: () => Promise<void>
}

export function ModelPickerModal(props: ModelPickerModalProps) {
  const [scope, setScope] = useState<'window' | 'global'>('window')
  const [query, setQuery] = useState('')
  const [selectedProvider, setSelectedProvider] = useState<string>('all')
  const [refreshing, setRefreshing] = useState(false)
  const [applyingKey, setApplyingKey] = useState<string | null>(null)
  const [importedModels, setImportedModels] = useState<ModelOption[]>(() => loadImportedModels())
  const [importMode, setImportMode] = useState(false)
  const [manualId, setManualId] = useState('')

  const importedKeys = useMemo(
    () => new Set(importedModels.map(m => `${m.provider}/${m.model}`)),
    [importedModels]
  )

  const displayPool = useMemo(() => {
    if (importMode) {
      // Merge gateway catalog + any manually imported custom IDs
      const map = new Map<string, ModelOption>()
      for (const m of props.models) map.set(`${m.provider}/${m.model}`, m)
      for (const m of importedModels) map.set(`${m.provider}/${m.model}`, m)
      return Array.from(map.values())
    }
    return importedModels.length > 0 ? importedModels : props.models
  }, [importMode, importedModels, props.models])

  const providers = useMemo(() => {
    const counts = new Map<string, number>()
    for (const m of displayPool) {
      counts.set(m.provider, (counts.get(m.provider) ?? 0) + 1)
    }
    return Array.from(counts.entries()).map(([slug, count]) => ({ slug, count }))
  }, [displayPool])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return displayPool.filter(m => {
      if (selectedProvider !== 'all' && m.provider !== selectedProvider) return false
      if (!q) return true
      return (
        m.model.toLowerCase().includes(q) ||
        m.provider.toLowerCase().includes(q) ||
        m.desc.toLowerCase().includes(q)
      )
    })
  }, [displayPool, selectedProvider, query])

  if (!props.open) return null

  const activeTarget = scope === 'window' ? props.effectiveModel : props.globalModel

  const toggleImportItem = (m: ModelOption) => {
    const key = `${m.provider}/${m.model}`
    const exists = importedModels.some(item => `${item.provider}/${item.model}` === key)
    const next = exists
      ? importedModels.filter(item => `${item.provider}/${item.model}` !== key)
      : [...importedModels, m]
    setImportedModels(next)
    saveImportedModels(next)
  }

  const handleManualImport = () => {
    const raw = manualId.trim()
    if (!raw) return
    const slash = raw.indexOf('/')
    const provider = slash > 0 ? raw.slice(0, slash).trim() : (props.globalModel.provider || 'custom')
    const model = slash > 0 ? raw.slice(slash + 1).trim() : raw
    if (!model) return
    const key = `${provider}/${model}`
    const next = importedModels.some(item => `${item.provider}/${item.model}` === key)
      ? importedModels
      : [{ id: key, provider, model, desc: '手动导入模型 ID' }, ...importedModels]
    setImportedModels(next)
    saveImportedModels(next)
    setManualId('')
  }

  const handlePick = async (m: ModelOption) => {
    if (importMode) {
      toggleImportItem(m)
      return
    }
    const key = `${m.provider}/${m.model}`
    setApplyingKey(key)
    try {
      await props.onSelectModel({ provider: m.provider, model: m.model }, scope)
      props.onClose()
    } finally {
      setApplyingKey(null)
    }
  }

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      await props.onRefreshModels()
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget) props.onClose() }}>
      <div className="modal model-picker-modal">
        <div className="modal-head">
          <div>
            <div style={{ fontWeight: 700, fontSize: 15 }}>
              {importMode ? '精选 / 按需导入模型 ID' : '模型配置'}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              {importMode
                ? `已导入 ${importedModels.length} 个常用模型（勾选或手动输入 ID，不强制全量展示）`
                : `当前窗口：${props.windowLabel} · ${props.isWindowOverride ? '已使用窗口专属模型' : '跟随全局默认'}`}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              className={`btn-secondary ${importMode ? 'active-pill' : ''}`}
              style={{ padding: '4px 10px', fontSize: 12 }}
              onClick={() => {
                setImportMode(v => !v)
                setSelectedProvider('all')
              }}
              type="button"
            >
              {importMode ? '完成挑选' : `按需导入 (${importedModels.length || '全部'})`}
            </button>
            <button
              className="btn-secondary"
              style={{ padding: '4px 10px', fontSize: 12 }}
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              type="button"
            >
              {refreshing ? '刷新中…' : '拉取目录'}
            </button>
            <button onClick={props.onClose} type="button" aria-label="关闭">✕</button>
          </div>
        </div>

        {!importMode ? (
          <div className="model-scope-row">
            <div className="model-scope-seg" role="group" aria-label="模型生效范围">
              <button
                className={`model-scope-btn ${scope === 'window' ? 'active' : ''}`}
                onClick={() => setScope('window')}
                type="button"
              >
                仅当前窗口
              </button>
              <button
                className={`model-scope-btn ${scope === 'global' ? 'active' : ''}`}
                onClick={() => setScope('global')}
                type="button"
              >
                设为全局默认
              </button>
            </div>

            {props.isWindowOverride && (
              <button
                className="btn-secondary"
                style={{ padding: '5px 10px', fontSize: 12 }}
                onClick={() => {
                  void props.onResetWindowOverride().then(() => props.onClose())
                }}
                type="button"
              >
                恢复跟随默认
              </button>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              className="field-input"
              value={manualId}
              onChange={e => setManualId(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') handleManualImport() }}
              placeholder="手动输入模型 ID 导入（如 zx-gpt/gpt-6-luna 或 gemini-4-hydrogen）"
            />
            <button className="btn-primary" style={{ flexShrink: 0 }} disabled={!manualId.trim()} onClick={handleManualImport} type="button">
              导入 ID
            </button>
          </div>
        )}

        <div className="model-picker-controls">
          <input
            className="field-input"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="搜索模型或提供商，例如 gpt-6、gemini…"
            autoFocus={!importMode}
          />

          <div className="provider-tabs" role="tablist" aria-label="提供商筛选">
            <button
              className={`provider-tab ${selectedProvider === 'all' ? 'active' : ''}`}
              onClick={() => setSelectedProvider('all')}
              type="button"
            >
              全部 <span className="provider-count">{displayPool.length}</span>
            </button>
            {providers.map(p => (
              <button
                key={p.slug}
                className={`provider-tab ${selectedProvider === p.slug ? 'active' : ''}`}
                onClick={() => setSelectedProvider(p.slug)}
                type="button"
              >
                {p.slug} <span className="provider-count">{p.count}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="model-picker-list">
          {(props.loading || refreshing) && displayPool.length === 0 ? (
            <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-secondary)', fontSize: 13 }}>
              正在从本地网关拉取模型目录…
            </div>
          ) : props.error && displayPool.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-secondary)', fontSize: 13, display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' }}>
              <div>未能从本地网关拉取模型：{props.error}</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn-secondary" style={{ padding: '5px 12px', fontSize: 12 }} onClick={() => void handleRefresh()} type="button">
                  重试拉取
                </button>
                {props.onReconnectGateway && (
                  <button className="btn-primary" style={{ padding: '5px 12px', fontSize: 12 }} onClick={() => void props.onReconnectGateway!()} type="button">
                    重连本地网关
                  </button>
                )}
              </div>
            </div>
          ) : filtered.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 13 }}>
              没有匹配的模型
            </div>
          ) : (
            filtered.map(m => {
              const key = `${m.provider}/${m.model}`
              const isImported = importedKeys.has(key)
              const isSelected = importMode
                ? isImported
                : activeTarget.model === m.model && (!activeTarget.provider || activeTarget.provider === m.provider)
              const isGlobal = props.globalModel.model === m.model && (!props.globalModel.provider || props.globalModel.provider === m.provider)
              return (
                <button
                  key={key}
                  className={`model-row-btn ${isSelected ? 'active' : ''}`}
                  onClick={() => void handlePick(m)}
                  disabled={applyingKey !== null}
                  type="button"
                >
                  <div className="model-row-main">
                    <div className="model-row-title">
                      <span>{m.model}</span>
                      {isGlobal && <span className="model-tag-pill">全局默认</span>}
                      {props.isWindowOverride && props.effectiveModel.model === m.model && (
                        <span className="model-tag-pill window">本窗口</span>
                      )}
                    </div>
                    <div className="model-row-sub">{m.provider}{m.desc && m.desc !== m.provider ? ` · ${m.desc}` : ''}</div>
                  </div>
                  <div className="model-row-right">
                    {importMode ? (isImported ? '已导入 ✓' : '＋ 导入') : applyingKey === key ? '切换中…' : isSelected ? '✓' : ''}
                  </div>
                </button>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
