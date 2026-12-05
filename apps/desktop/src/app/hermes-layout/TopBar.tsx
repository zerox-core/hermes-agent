// Hermes 桌面 §1.1 — 顶栏：双端滑动切换 + 连接状态 + 模型选择器。
//
// 模型状态来自 Phase 2 的 src/api/hub-config.ts：
// - 读：readHubConfigValueDual('model.name' / 'model.provider')，
//   Hub 生效值优先，查不到回退 gateway（getGlobalModelInfo）；
// - 写：setHubModelDual(provider, model)，先写 Hub 再写 gateway
//   POST /api/model/set；Hub 写失败即抛错，gateway 不写。
// 只做开关 UI 与状态展示，不做租约逻辑本身；连接状态由调用方
// 从租约/连接状态机传入（本层不猜连接态）。

import { useCallback, useEffect, useState } from 'react'

import {
  getHubConfigStatus,
  onHubConfigChanged,
  readHubConfigValueDual,
  setHubModelDual
} from '@/api/hub-config'
import { $connectionStatus, $endpoint, setEndpoint } from './layout-store'
import type { ConnectionStatus, Endpoint } from './types'
import { useStore } from '@nanostores/react'

export interface ModelOption {
  label: string
  model: string
  provider: string
}

export interface HubModelState {
  /** 'hub' | 'gateway'：当前模型值来自哪边（双读口径透明化）。 */
  source: 'gateway' | 'hub' | 'unknown'
  model: string | null
  provider: string | null
  /** 'unconfigured' = 未配 Hub 连接（getHubConfigStatus 报告），读走 gateway。 */
  status: 'error' | 'ready' | 'unconfigured'
  error?: string
}

export async function readHubModel(): Promise<HubModelState> {
  try {
    const status = await getHubConfigStatus().catch(() => null)
    const configured = Boolean(status?.configured)
    const [name, provider] = await Promise.all([
      readHubConfigValueDual('model.name'),
      readHubConfigValueDual('model.provider')
    ])

    return {
      model: typeof name.value === 'string' ? name.value : null,
      provider: typeof provider.value === 'string' ? provider.value : null,
      source: name.source === 'hub' || provider.source === 'hub' ? 'hub' : 'gateway',
      status: configured ? 'ready' : 'unconfigured'
    }
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
      model: null,
      provider: null,
      source: 'unknown',
      status: 'error'
    }
  }
}

/** 顶栏模型选择器的 Hub 化 hook：读双读、写双写、SSE 变化后刷新。 */
export function useHubModel() {
  const [state, setState] = useState<HubModelState>({
    model: null,
    provider: null,
    source: 'unknown',
    status: 'ready'
  })
  const [saving, setSaving] = useState(false)

  const refresh = useCallback(() => {
    let alive = true
    void readHubModel().then(next => {
      if (alive) {
        setState(next)
      }
    })

    return () => {
      alive = false
    }
  }, [])

  useEffect(refresh, [refresh])
  useEffect(() => onHubConfigChanged(() => void refresh()), [refresh])

  const selectModel = useCallback(
    async (option: ModelOption) => {
      setSaving(true)

      try {
        const result = await setHubModelDual(option.provider, option.model)
        setState(prev => ({
          ...prev,
          model: option.model,
          provider: option.provider,
          source: 'hub',
          status: 'ready'
        }))

        return result
      } catch (error) {
        setState(prev => ({
          ...prev,
          error: error instanceof Error ? error.message : String(error),
          status: 'error'
        }))
        throw error
      } finally {
        setSaving(false)
      }
    },
    []
  )

  return { refresh, saving, selectModel, state }
}

const ENDPOINT_LABEL: Record<Endpoint, string> = {
  cloud: '云端',
  local: '本地'
}

const CONNECTION_LABEL: Record<ConnectionStatus, string> = {
  connected: 'Hub 已连接',
  connecting: '连接中…',
  disconnected: '未连接',
  standby: '本地待命'
}

/** 双端滑动切换（原型 .seg：滑块 translateX(100%) 切到云端）。 */
export function EndpointSwitch() {
  const endpoint = useStore($endpoint)

  return (
    <div
      aria-label="本地 / 云端切换"
      className="hl-seg"
      data-value={endpoint}
      role="group"
    >
      <span aria-hidden="true" className="hl-seg-thumb" />
      {(['local', 'cloud'] as const).map(value => (
        <button
          key={value}
          aria-pressed={endpoint === value}
          onClick={() => setEndpoint(value)}
          type="button"
        >
          <span
            aria-hidden="true"
            className={`hl-dot ${endpoint === value ? 'hl-dot-pulse' : 'hl-dot-idle'}`}
          />
          {ENDPOINT_LABEL[value]}
        </button>
      ))}
    </div>
  )
}

/** 连接状态行（原型 .statusline）：主状态 + 待命端。 */
export function ConnectionStatus() {
  const endpoint = useStore($endpoint)
  const status = useStore($connectionStatus)
  const active = endpoint === 'cloud' ? CONNECTION_LABEL[status] : '本地运行中'
  const standby = endpoint === 'cloud' ? '本地待命' : 'Hub 待命'

  return (
    <div aria-live="polite" className="hl-statusline">
      <span className="hl-status">
        <span
          aria-hidden="true"
          className={`hl-dot ${status === 'connected' || endpoint === 'local' ? 'hl-dot-pulse' : 'hl-dot-idle'}`}
        />
        {active}
      </span>
      <span className="hl-status">
        <span aria-hidden="true" className="hl-dot hl-dot-idle" />
        {standby}
      </span>
    </div>
  )
}

export interface ModelSelectorProps {
  /** 可选模型（调用方从 gateway 模型目录取；本层不硬编码模型清单）。 */
  models: ModelOption[]
  /** 外部受控值；不传则用 useHubModel 的读值。 */
  value?: ModelOption | null
  onSelect?: (option: ModelOption) => Promise<unknown> | unknown
}

/**
 * 模型选择器（原型 #modelChip 位置与样式：圆角 chip + 下拉）。
 * 默认走 Hub 双写；调用方也可受控传入 value/onSelect（例如测试）。
 */
export function ModelSelector({ models, onSelect, value }: ModelSelectorProps) {
  const hub = useHubModel()
  const [open, setOpen] = useState(false)
  const current =
    value ??
    models.find(
      option => option.model === hub.state.model && option.provider === hub.state.provider
    ) ??
    null

  const label = current
    ? current.label
    : (hub.state.model ?? (hub.state.status === 'unconfigured' ? '未配置模型' : '选择模型'))

  const choose = async (option: ModelOption) => {
    setOpen(false)

    if (onSelect) {
      await onSelect(option)
    } else {
      await hub.selectModel(option)
    }
  }

  return (
    <div className="hl-model">
      <button
        aria-expanded={open}
        aria-label="当前模型，点击切换"
        className="hl-chip"
        onClick={() => setOpen(next => !next)}
        type="button"
      >
        <span>{label}</span>
        <span aria-hidden="true">▾</span>
      </button>
      {hub.state.source !== 'unknown' && (
        <span className="hl-model-source" title="模型值来源：Hub 生效值优先，回退 gateway">
          {hub.state.source === 'hub' ? 'Hub' : 'Gateway'}
        </span>
      )}
      {hub.state.status === 'error' && hub.state.error && (
        <span className="hl-model-error" role="alert">
          模型同步失败：{hub.state.error}
        </span>
      )}
      {open && (
        <div className="hl-model-menu" role="menu">
          {models.length === 0 && <div className="hl-model-empty">暂无可选模型</div>}
          {models.map(option => (
            <button
              key={`${option.provider}/${option.model}`}
              aria-pressed={current?.model === option.model}
              onClick={() => void choose(option)}
              role="menuitem"
              type="button"
            >
              {option.label}
              <span className="hl-model-provider">{option.provider}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
