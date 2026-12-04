/**
 * hub-config-sync-settings.tsx — Hermes 配置同步 §5（桌面线）：设置页 UI。
 *
 * 挂在 ConfigSettings 的 advanced/desktop 子页（与 QuickEntrySettings、
 * OnboardingSettings 同款挂载方式，不新增子页注册与 i18n 键——桌面 i18n
 * 有多语言完整性测试，新增键需全语言补齐，留待后续单独处理；本组件
 * 的文案先用中文硬编码，目标用户即中文户主）。
 *
 * 能力：
 * - 填 Hub 地址 + owner token（set-connection；token 只在主进程经
 *   safeStorage 加密落盘，保存后输入框立即清空，不进渲染器 state 之外
 *   的任何地方、不进 localStorage、不进日志）；
 * - 看同步状态（是否已配置、token 是否已保存、上次同步、最后错误、
 *   离线队列条数）与立即同步；
 * - 每键“仅本端”（写 desktop 覆盖）/“恢复全局”（删覆盖），与网页
 *   ConfigSettings 同款按钮语义；memory.* 全局独占、persona.* 原则上
 *   不覆盖，按钮按映射表禁用；
 * - 409 横幅二选一：文案与网页 config-store.ts / ConfigSettings.tsx
 *   完全一致（“用我的覆盖”/“放弃我的修改”）；
 * - 修改历史：按 key 查看 Hub config_history，回滚是把旧值再写一次，
 *   走正常 put 流程（主进程写前对齐 base_version，冲突即 409）；
 * - 离线队列：只看主进程队列、手动重试发送、冲突条目手动清除。
 *
 * 渲染器从不直接发 HTTP：全部经 src/api/hub-config.ts 的桥
 * （window.hermesDesktop.hubConfigSync）。桥不存在时只显示一行说明，
 * 不阻塞设置页其余部分。
 */

import { useCallback, useEffect, useState } from 'react'

import {
  clearHubConnection,
  clearHubPendingWrite,
  deleteHubConfigOverride,
  discardHubConfigConflict,
  getHubConfigBridge,
  getHubConfigHistory,
  getHubConfigStatus,
  getHubEffectiveConfig,
  getHubPendingWrites,
  isHubConfigConflictError,
  isHubKeyOverridable,
  onHubConfigChanged,
  parseHubHistoryValue,
  putHubConfigValue,
  replayHubPendingWrites,
  resolveHubConfigConflictUseMine,
  rollbackHubConfigToHistory,
  setHubConnection,
  syncHubConfigNow,
  type HubConfigHistoryEntry,
  type HubConfigStatus,
  type HubConfigValue,
  type HubEffectiveConfig,
  type HubPendingReplayResult,
  type HubPendingWrite
} from '@/api/hub-config'

type ConflictState = {
  key: string
  myValue: HubConfigValue
  scope: 'channel' | 'global'
  serverValue: HubConfigValue
  serverVersion: number
  updatedBy: string
  updatedAt: number
}

function formatMillis(millis: number): string {
  if (!millis) {
    return '—'
  }

  return new Date(millis).toLocaleString()
}

function formatUnix(seconds: number): string {
  if (!seconds) {
    return '—'
  }

  return new Date(seconds * 1000).toLocaleString()
}

function shortValue(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value)

  return text.length > 80 ? `${text.slice(0, 80)}…` : text
}

export function HubConfigSyncSettings() {
  const bridgeAvailable = getHubConfigBridge() !== null
  const [status, setStatus] = useState<HubConfigStatus | null>(null)
  const [effective, setEffective] = useState<HubEffectiveConfig | null>(null)
  const [baseUrl, setBaseUrl] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [conflict, setConflict] = useState<ConflictState | null>(null)
  const [historyKey, setHistoryKey] = useState('model.name')
  const [history, setHistory] = useState<HubConfigHistoryEntry[]>([])
  const [historyBusy, setHistoryBusy] = useState(false)
  const [pending, setPending] = useState<HubPendingWrite[]>([])
  const [replayResult, setReplayResult] = useState<HubPendingReplayResult | null>(null)

  const refresh = useCallback(async () => {
    try {
      setStatus(await getHubConfigStatus())
    } catch {
      // 未配置时 getStatus 不抛错；这里只防桥异常，不阻塞其它行。
    }

    try {
      setEffective(await getHubEffectiveConfig())
    } catch {
      setEffective(null)
    }

    try {
      const queued = await getHubPendingWrites()

      setPending(queued.writes)
    } catch {
      setPending([])
    }
  }, [])

  useEffect(() => {
    if (!bridgeAvailable) {
      return
    }

    void refresh()
    const off = onHubConfigChanged(() => {
      void refresh()
    })

    return off
  }, [bridgeAvailable, refresh])

  useEffect(() => {
    if (status?.baseUrl) {
      setBaseUrl(status.baseUrl)
    }
  }, [status?.baseUrl])

  if (!bridgeAvailable) {
    return (
      <div className="grid gap-1">
        <h3 className="text-sm font-semibold">Hub 配置同步</h3>
        <p className="text-sm opacity-70">当前构建未提供 Hub 同步桥，配置同步不可用。</p>
      </div>
    )
  }

  const showConflict = async (key: string, myValue: HubConfigValue, scope: 'channel' | 'global', error: unknown) => {
    if (!isHubConfigConflictError(error)) {
      setNote(`保存失败：${error instanceof Error ? error.message : String(error)}`)
      return
    }

    try {
      const fresh = await getHubEffectiveConfig()

      setEffective(fresh)
      setConflict({
        key,
        myValue,
        scope,
        serverValue: fresh.config[key] ?? null,
        serverVersion: fresh.versions[key] ?? 0,
        updatedBy: '',
        updatedAt: fresh.updated_at[key] ?? 0
      })
    } catch {
      setNote('版本冲突：服务端值拉取失败，请先点“立即同步”再二选一。')
    }
  }

  const saveConnection = async () => {
    if (!baseUrl.trim() || !token.trim()) {
      setNote('请填写 Hub 地址与 owner token。')
      return
    }

    setBusy('connection')
    setNote(null)

    try {
      await setHubConnection(baseUrl.trim(), token.trim())
      // token 只粘贴一次：保存后立即清空输入框，不留在渲染器内存里。
      setToken('')
      setNote('已保存连接：Hub 地址已记下，token 已加密存入系统钥匙串。')
      await refresh()
    } catch (error) {
      setNote(`保存连接失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setBusy(null)
    }
  }

  const clearConnection = async () => {
    setBusy('connection')
    setNote(null)

    try {
      await clearHubConnection()
      setToken('')
      setNote('已清除连接：token 已删除，同步已停用；缓存的配置仍可离线读。')
      await refresh()
    } catch (error) {
      setNote(`清除连接失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setBusy(null)
    }
  }

  const syncNow = async () => {
    setBusy('sync')
    setNote(null)

    try {
      await syncHubConfigNow()
      const replay = await replayHubPendingWrites()

      setReplayResult(replay)
      setNote(
        replay.replayed > 0 || replay.conflicted > 0 || replay.failed > 0
          ? `已同步全量；离线队列重放：成功 ${replay.replayed} 条，冲突 ${replay.conflicted} 条，失败 ${replay.failed} 条，剩余 ${replay.remaining} 条。`
          : '已同步全量配置。'
      )
      await refresh()
    } catch (error) {
      setNote(`同步失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setBusy(null)
    }
  }

  const markOverride = async (key: string) => {
    const value = effective?.config[key] ?? null

    setBusy(`override:${key}`)
    setNote(null)

    try {
      const result = await putHubConfigValue(key, value, 'channel')

      setNote(result.queued ? 'Hub 不可达：已进离线队列，联网后自动重放。' : `已把 ${key} 标为仅本端。`)
      await refresh()
    } catch (error) {
      await showConflict(key, value, 'channel', error)
    } finally {
      setBusy(null)
    }
  }

  const restoreGlobal = async (key: string) => {
    setBusy(`restore:${key}`)
    setNote(null)

    try {
      await deleteHubConfigOverride(key)
      setNote(`已把 ${key} 恢复为全局值。`)
      await refresh()
    } catch (error) {
      setNote(`恢复全局失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setBusy(null)
    }
  }

  const loadHistory = async () => {
    setHistoryBusy(true)
    setNote(null)

    try {
      const result = await getHubConfigHistory(historyKey)

      setHistory(result.history)
    } catch (error) {
      setNote(`查看历史失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setHistoryBusy(false)
    }
  }

  const rollbackEntry = async (entry: HubConfigHistoryEntry) => {
    setBusy(`rollback:${entry.id}`)
    setNote(null)

    try {
      await rollbackHubConfigToHistory(entry)
      setNote(`已回滚 ${entry.key} 到 #${entry.id} 之前的旧值。`)
      await loadHistory()
      await refresh()
    } catch (error) {
      const value = (() => {
        try {
          return parseHubHistoryValue(entry.old_value)
        } catch {
          return null
        }
      })()

      await showConflict(entry.key, value, entry.scope === 'channel' ? 'channel' : 'global', error)
    } finally {
      setBusy(null)
    }
  }

  const replayPending = async () => {
    setBusy('replay')
    setNote(null)

    try {
      const result = await replayHubPendingWrites()

      setReplayResult(result)
      setNote(
        `离线队列重放：成功 ${result.replayed} 条，冲突 ${result.conflicted} 条，失败 ${result.failed} 条，剩余 ${result.remaining} 条。`
      )
      await refresh()
    } catch (error) {
      setNote(`重放失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setBusy(null)
    }
  }

  const keys = effective ? Object.keys(effective.config).sort() : []
  const statusText = !status
    ? '—'
    : !status.configured
      ? '未配置'
      : status.lastError
        ? '同步异常'
        : '已配置'

  return (
    <div className="grid gap-4">
      <div className="grid gap-1">
        <h3 className="text-sm font-semibold">Hub 配置同步</h3>
        <p className="text-sm opacity-70">
          改一处，四端跟着变。Hub 是唯一权威，本地只是缓存；在线时改动经 SSE 实时推送，断线重连后靠增量拉取补齐。
          桌面用 desktop 渠道，户主本人才能同步。
        </p>
      </div>

      <div className="grid gap-2">
        <label className="grid gap-1 text-sm" htmlFor="hub-config-base-url">
          Hub 地址
          <input
            className="rounded-md border px-2 py-1.5"
            id="hub-config-base-url"
            onChange={event => setBaseUrl(event.target.value)}
            placeholder="如 https://hub.example.com"
            type="text"
            value={baseUrl}
          />
        </label>
        <label className="grid gap-1 text-sm" htmlFor="hub-config-token">
          Owner token（只粘贴一次，加密存入系统钥匙串）
          <input
            autoComplete="off"
            className="rounded-md border px-2 py-1.5"
            id="hub-config-token"
            onChange={event => setToken(event.target.value)}
            placeholder="粘贴后点保存连接，输入框立即清空"
            type="password"
            value={token}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <button
            className="rounded-md border px-3 py-1.5 text-sm"
            disabled={busy === 'connection'}
            onClick={() => void saveConnection()}
            type="button"
          >
            {busy === 'connection' ? '保存中…' : '保存连接'}
          </button>
          <button
            className="rounded-md border px-3 py-1.5 text-sm"
            disabled={busy === 'connection' || !status?.configured}
            onClick={() => void clearConnection()}
            type="button"
          >
            清除连接
          </button>
        </div>
      </div>

      <div className="grid gap-1 text-sm">
        <span>
          状态：{statusText}
          {status?.hasToken ? ' · token 已保存' : ' · token 未保存'}
          {status?.lastSyncAt ? ` · 上次同步 ${formatMillis(status.lastSyncAt)}` : ''}
          {status ? ` · 离线队列 ${status.pendingCount} 条` : ''}
        </span>
        {status?.lastError ? <span className="opacity-70">{status.lastError}</span> : null}
        <div>
          <button
            className="rounded-md border px-3 py-1.5 text-sm"
            disabled={busy === 'sync'}
            onClick={() => void syncNow()}
            type="button"
          >
            {busy === 'sync' ? '同步中…' : '立即同步'}
          </button>
        </div>
        {note ? <span>{note}</span> : null}
      </div>

      {conflict ? (
        <div className="grid gap-2 rounded-md border px-3 py-2" role="alert">
          <strong>版本冲突：{conflict.key} 已在别处改过</strong>
          <p className="text-sm">
            服务端当前值：{shortValue(conflict.serverValue)}（版本 {conflict.serverVersion}，
            {conflict.updatedBy || '未知'} 于 {formatUnix(conflict.updatedAt)} 修改）
            ；你刚改的是 {shortValue(conflict.myValue)}。
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              className="rounded-md border px-3 py-1.5 text-sm"
              onClick={() => {
                const current = conflict

                setConflict(null)
                void resolveHubConfigConflictUseMine(current.key, current.myValue, current.scope)
                  .then(() => refresh())
                  .catch(error => void showConflict(current.key, current.myValue, current.scope, error))
              }}
              type="button"
            >
              用我的覆盖
            </button>
            <button
              className="rounded-md border px-3 py-1.5 text-sm"
              onClick={() => {
                setConflict(null)
                void discardHubConfigConflict().then(() => refresh())
              }}
              type="button"
            >
              放弃我的修改
            </button>
          </div>
        </div>
      ) : null}

      <div className="grid gap-2">
        <h4 className="text-sm font-semibold">配置键（仅本端 / 恢复全局）</h4>
        {keys.length === 0 ? (
          <p className="text-sm opacity-70">暂无生效配置：先保存连接并立即同步。</p>
        ) : null}
        {keys.map(key => {
          const scope = effective?.scopes?.[key] ?? 'global'
          const isOverride = scope === 'channel'
          const overridable = isHubKeyOverridable(key)

          return (
            <div className="flex flex-wrap items-center gap-2 text-sm" key={key}>
              <span className="font-mono">{key}</span>
              <span className="opacity-70">{shortValue(effective?.config[key])}</span>
              {isOverride ? <span className="rounded border px-1">仅本端</span> : null}
              <button
                className="rounded-md border px-2 py-1 text-sm"
                disabled={!overridable || isOverride || busy === `override:${key}`}
                onClick={() => void markOverride(key)}
                title={overridable ? '把当前值标为仅本端生效' : '该键不允许单端覆盖（全局独占或人设）'}
                type="button"
              >
                仅本端
              </button>
              {isOverride ? (
                <button
                  className="rounded-md border px-2 py-1 text-sm"
                  disabled={busy === `restore:${key}`}
                  onClick={() => void restoreGlobal(key)}
                  type="button"
                >
                  恢复全局
                </button>
              ) : null}
            </div>
          )
        })}
      </div>

      <div className="grid gap-2">
        <h4 className="text-sm font-semibold">修改历史（按 key 查看，不可删除）</h4>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="历史 key"
            className="rounded-md border px-2 py-1.5 text-sm"
            onChange={event => setHistoryKey(event.target.value)}
            value={historyKey}
          >
            {(keys.length > 0 ? keys : ['model.name', 'model.provider', 'generation.temperature']).map(key => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
          <button
            className="rounded-md border px-3 py-1.5 text-sm"
            disabled={historyBusy}
            onClick={() => void loadHistory()}
            type="button"
          >
            {historyBusy ? '加载中…' : '查看历史'}
          </button>
        </div>
        {history.length === 0 ? (
          <p className="text-sm opacity-70">尚未加载历史，或该键暂无修改记录。</p>
        ) : null}
        {history.map(entry => {
          const parseValue = (raw: string): HubConfigValue | null => {
            try {
              return parseHubHistoryValue(raw)
            } catch {
              return null
            }
          }
          const oldValue = parseValue(entry.old_value)
          const newValue = parseValue(entry.new_value)
          const canRollback = oldValue !== null && !entry.key.startsWith('secret.')

          return (
            <div className="grid gap-1 text-sm" key={entry.id}>
              <span>
                #{entry.id} · 版本 {entry.version} · {entry.scope}
                {entry.channel ? `/${entry.channel}` : ''} · {entry.updated_by || '未知'} 于{' '}
                {formatUnix(entry.updated_at)} 修改
              </span>
              <span className="opacity-70">
                旧值 {shortValue(oldValue)} → 新值 {shortValue(newValue)}
              </span>
              <div>
                <button
                  className="rounded-md border px-2 py-1 text-sm"
                  disabled={!canRollback || busy === `rollback:${entry.id}`}
                  onClick={() => void rollbackEntry(entry)}
                  title={canRollback ? '把旧值再写一次（走正常 409 流程）' : '首次写入无旧值可回滚，或密钥历史无值可恢复'}
                  type="button"
                >
                  回滚到旧值
                </button>
              </div>
            </div>
          )
        })}
      </div>

      <div className="grid gap-2">
        <h4 className="text-sm font-semibold">离线队列</h4>
        <p className="text-sm opacity-70">
          409 不进队（服务端已有新值，等人二选一）；只有网络异常才进队；按 task_id（范围:键）去重；
          与双端切换的执行写队列分开。队列存在主进程 userData 下，重启仍在；重放按创建时间顺序。
        </p>
        {pending.length === 0 ? (
          <p className="text-sm opacity-70">队列为空。</p>
        ) : null}
        {pending.map(entry => (
          <div className="flex flex-wrap items-center gap-2 text-sm" key={entry.taskId}>
            <span className="font-mono">{entry.taskId}</span>
            <span>{shortValue(entry.value)}</span>
            <span className="rounded border px-1">{entry.status}</span>
            {entry.lastError ? <span className="opacity-70">{entry.lastError}</span> : null}
            {entry.status !== 'pending' ? (
              <button
                className="rounded-md border px-2 py-1 text-sm"
                onClick={() => {
                  void clearHubPendingWrite(entry.taskId).then(() => refresh())
                }}
                type="button"
              >
                清除
              </button>
            ) : null}
          </div>
        ))}
        <div>
          <button
            className="rounded-md border px-3 py-1.5 text-sm"
            disabled={busy === 'replay' || pending.length === 0}
            onClick={() => void replayPending()}
            type="button"
          >
            {busy === 'replay' ? '重放中…' : '重试发送'}
          </button>
        </div>
        {replayResult ? (
          <span className="text-sm">
            上次重放：成功 {replayResult.replayed} 条，冲突 {replayResult.conflicted} 条，失败{' '}
            {replayResult.failed} 条，剩余 {replayResult.remaining} 条
            {replayResult.stoppedOnNetwork ? '（网络中断，已停下）' : ''}。
          </span>
        ) : null}
      </div>
    </div>
  )
}
