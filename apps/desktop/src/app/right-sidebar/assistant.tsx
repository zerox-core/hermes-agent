/**
 * assistant.tsx — 助手侧栏（§4，Muse 式个人助理界面）。
 *
 * 落在右侧栏的“助手”模式里（与“工作台”二选一，见 `index.tsx` 的模式切换）：
 * 原型（`docs/frontend-design-prototype/index.html` 的 `#inspector.persona-on`）
 * 的 React 实现：头像 + 连接状态、人设卡、记忆卡、连接状态卡、Token 用量摘要。
 *
 * 数据全部来自 `src/api/assistant.ts`；本文件只负责展示与交互。
 * 文案目前为中文常量（原型与 Johnson 的语言一致）；多语言词条是后续项，
 * 见 `docs/assistant-sidebar.md` —— 不要把中文散进更多文件，集中在 `STR`。
 *
 * 不做的事：人设生成/推荐、记忆编辑/删除、双端切换本身、用量统计后端。
 */

import { useStore } from '@nanostores/react'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import { Tip } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { $selectedStoredSessionId } from '@/store/session'
import { $focusedSessionState } from '@/store/session-states'
import { isStoredTranscriptReadOnly } from '@/store/read-only-transcript'

import {
  getAssistantConnection,
  getAssistantPersona,
  getRecentAssistantMemories,
  getSessionTokenUsage,
  getTokenUsageSummary,
  saveAssistantPersona,
  usageLevel,
  AssistantMemoryUnavailableError,
  AssistantPersonaConflictError,
  type AssistantConnection,
  type AssistantMemoryEntry,
  type AssistantMemoryResult,
  type AssistantPersona,
  type SaveAssistantPersonaInput,
  type SessionTokenUsage,
  type TokenUsageSummary
} from '@/api/assistant'
import { onHubConfigChanged, readHubConfigValueDual, type HubConfigConflict } from '@/api/hub-config'

/** 界面文案（中文；多语言词条后续再抽，见文件头注释）。 */
export const STR = {
  assistant: '助手',
  workbench: '工作台',
  persona: '人设',
  personaEdit: '编辑人设',
  personaName: '人设名',
  personaPrompt: '人设提示词',
  personaSystemPrompt: '系统提示词（同步值，只读）',
  personaGlobalNote: '人设为全局，四端一致；保存后同步到 Hub，不做本端覆盖。',
  personaSourceHub: '来源：Hub 生效值',
  personaSourceGateway: '来源：网关（Hub 未返回该值）',
  personaUnavailable: '人设不可用：Hub 与网关都未返回人设值。',
  personaLoadError: '人设读取失败',
  personaSaveError: '保存失败',
  personaSaved: '已同步到 Hub（全局）。',
  personaNoChange: '没有改动。',
  save: '保存',
  cancel: '取消',
  retry: '重试',
  refresh: '刷新',
  memory: '记忆',
  memoryRecent: '最近记忆',
  memoryUnavailable: '记忆检索未接入',
  memoryEmpty: '暂无记忆条目。',
  memoryLoadError: '记忆读取失败',
  memoryEnabledOn: '记忆：已开启',
  memoryEnabledOff: '记忆：已关闭',
  memoryEnabledUnknown: '记忆开关：未知',
  memoryDetailHint: '点一条看详情（只读，不可编辑/删除）。',
  connection: '连接状态',
  endpointCloud: '云端',
  endpointLocal: '本地',
  endpointUnknown: '未知端点',
  connected: '已连接',
  notConnected: '未连接',
  hubConfigured: 'Hub 已配置',
  hubNotConfigured: 'Hub 未配置',
  hubLastSync: '上次同步',
  hubSyncError: '同步失败',
  tokenUsage: 'Token 用量',
  tokenTodaySession: '当前会话',
  tokenInput: '输入',
  tokenOutput: '输出',
  tokenCalls: '调用',
  tokenCost: '花费',
  tokenContext: '上下文',
  tokenDetail: '详情',
  tokenDailyUnavailable: '每日用量未接入：只有原型演示数据，main 里没有真实的每日用量来源。',
  tokenNoSession: '没有当前会话，暂无用量。',
  tokenUnavailable: '用量不可用：当前会话没有上报用量。',
  conflictTitle: 'Hub 上的人设变了，先选一边',
  conflictKeepMine: '保留我的修改',
  conflictUseHub: '用 Hub 的值',
  conflictServerValue: 'Hub 上的值',
  conflictServerVersion: 'Hub 版本',
  conflictUpdatedBy: '更新人',
  loading: '加载中…'
} as const

function formatUnixSeconds(value: number | undefined): string {
  if (value === undefined || value === null || value === 0) {
    return '—'
  }

  return new Date(value * 1000).toLocaleString('zh-CN')
}

function formatMs(value: number): string {
  return new Date(value).toLocaleString('zh-CN')
}

function formatTokens(value: number): string {
  return value.toLocaleString('en-US')
}

/** 热力格颜色（0–4，越深当天用量越高；与原型 `lv0–lv4` 的深浅一致）。 */
export const USAGE_LEVEL_COLORS = ['#e9e4d8', '#eccdbd', '#dda07f', '#cf6b4a', '#9c4527'] as const

export interface AssistantSidebarDataDeps {
  getPersona?: () => Promise<AssistantPersona>
  getMemories?: (limit: number) => Promise<AssistantMemoryResult>
  getConnection?: (deps: {
    focusedSessionId: string | null
    isFocusedReadOnly: boolean
  }) => Promise<AssistantConnection>
  /** 当前会话用量（默认读聚焦会话 `ClientSessionState.usage`；测试可注入）。 */
  getSessionUsage?: () => SessionTokenUsage | null
  getDailyUsage?: () => Promise<TokenUsageSummary>
  readMemoryEnabled?: () => Promise<{ value: unknown }>
  savePersona?: (input: SaveAssistantPersonaInput, current: AssistantPersona) => Promise<unknown>
}

type LoadState<T> =
  | { status: 'error'; error: string }
  | { status: 'loading' }
  | { status: 'ready'; value: T }
  | { status: 'unavailable'; reason: string }

function loadingState<T>(): LoadState<T> {
  return { status: 'loading' }
}

function errorOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function AssistantSidebar({ data }: { data?: AssistantSidebarDataDeps }) {
  const selectedStoredSessionId = useStore($selectedStoredSessionId)
  const focusedSessionState = useStore($focusedSessionState)
  const focusedSessionId = selectedStoredSessionId ?? focusedSessionState?.storedSessionId ?? null
  const isFocusedReadOnly = isStoredTranscriptReadOnly(focusedSessionId)
  const sessionUsage: SessionTokenUsage | null = data?.getSessionUsage
    ? data.getSessionUsage()
    : getSessionTokenUsage({
        // 每会话累计用量（`ClientSessionState.usage`，状态栏同款来源；聚焦 tile 的
        // 用量也在这里，不用只读 primary 的 `$currentUsage`）。
        getSessionUsage: () => focusedSessionState?.usage
      })

  const [personaState, setPersonaState] = useState<LoadState<AssistantPersona>>(loadingState)
  const [memoryState, setMemoryState] = useState<LoadState<AssistantMemoryEntry[]>>(loadingState)
  const [memoryEnabled, setMemoryEnabled] = useState<boolean | null>(null)
  const [connectionState, setConnectionState] = useState<LoadState<AssistantConnection>>(loadingState)
  const [dailyUsageState, setDailyUsageState] = useState<LoadState<TokenUsageSummary>>(loadingState)

  const [editingPersona, setEditingPersona] = useState(false)
  const [editName, setEditName] = useState('')
  const [editPrompt, setEditPrompt] = useState('')
  const [savingPersona, setSavingPersona] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveNote, setSaveNote] = useState<string | null>(null)
  const [conflict, setConflict] = useState<HubConfigConflict | null>(null)

  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(null)
  const [showTokenDetail, setShowTokenDetail] = useState(false)

  const loadPersona = useCallback(async () => {
    setPersonaState(loadingState())

    try {
      const persona = await (data?.getPersona || getAssistantPersona)()

      setPersonaState({ status: 'ready', value: persona })
    } catch (error) {
      setPersonaState({ status: 'error', error: errorOf(error) })
    }
  }, [data])

  const loadMemory = useCallback(async () => {
    setMemoryState(loadingState())

    try {
      const result = await (data?.getMemories || getRecentAssistantMemories)(8)

      setMemoryState({ status: 'ready', value: result.entries })
    } catch (error) {
      if (error instanceof AssistantMemoryUnavailableError) {
        setMemoryState({ status: 'unavailable', reason: errorOf(error) })
      } else {
        setMemoryState({ status: 'error', error: errorOf(error) })
      }
    }
  }, [data])

  const loadConnection = useCallback(async () => {
    setConnectionState(loadingState())

    try {
      const getConnection = data?.getConnection || getAssistantConnection
      const connection = await getConnection({
        focusedSessionId,
        isFocusedReadOnly: isStoredTranscriptReadOnly(focusedSessionId)
      })

      setConnectionState({ status: 'ready', value: connection })
    } catch (error) {
      setConnectionState({ status: 'error', error: errorOf(error) })
    }
  }, [data, focusedSessionId])

  const loadDailyUsage = useCallback(async () => {
    setDailyUsageState(loadingState())

    try {
      const summary = await (data?.getDailyUsage || getTokenUsageSummary)()

      if (summary.status === 'ready') {
        setDailyUsageState({ status: 'ready', value: summary })
      } else {
        setDailyUsageState({ status: 'unavailable', reason: summary.reason })
      }
    } catch (error) {
      setDailyUsageState({ status: 'error', error: errorOf(error) })
    }
  }, [data])

  const loadMemoryEnabled = useCallback(async () => {
    try {
      const read = data?.readMemoryEnabled || (() => readHubConfigValueDual('memory.enabled'))
      const result = await read()

      setMemoryEnabled(typeof result.value === 'boolean' ? result.value : null)
    } catch {
      setMemoryEnabled(null)
    }
  }, [data])

  useEffect(() => {
    void loadPersona()
    void loadMemory()
    void loadConnection()
    void loadDailyUsage()
    void loadMemoryEnabled()
    // Hub 变化广播（SSE）只刷新配置类卡片；记忆条目不走配置通道。
    const unsubscribe = onHubConfigChanged(() => {
      void loadPersona()
      void loadConnection()
      void loadMemoryEnabled()
    })

    return unsubscribe
  }, [loadPersona, loadMemory, loadConnection, loadDailyUsage, loadMemoryEnabled])

  const persona = personaState.status === 'ready' ? personaState.value : null
  const connection = connectionState.status === 'ready' ? connectionState.value : null
  const endpointLabel =
    connection?.endpoint === 'cloud'
      ? STR.endpointCloud
      : connection?.endpoint === 'local'
        ? STR.endpointLocal
        : STR.endpointUnknown
  const connectedLabel =
    connection?.hubConfigured && connection.endpoint !== 'unknown' ? STR.connected : STR.notConnected

  const openPersonaEditor = () => {
    if (!persona) {
      return
    }

    setEditName(persona.name)
    setEditPrompt(persona.prompt)
    setSaveError(null)
    setSaveNote(null)
    setConflict(null)
    setEditingPersona(true)
  }

  const handleSavePersona = async (input: SaveAssistantPersonaInput, current: AssistantPersona) => {
    setSavingPersona(true)
    setSaveError(null)
    setSaveNote(null)

    try {
      const save = data?.savePersona || saveAssistantPersona

      await save(input, current)
      setConflict(null)
      setEditingPersona(false)
      setSaveNote(STR.personaSaved)
      await loadPersona()
    } catch (error) {
      if (error instanceof AssistantPersonaConflictError) {
        // 409：不断言覆盖，把服务端的版本摆出来二选一。
        setConflict((error as AssistantPersonaConflictError).conflict)
      } else {
        setSaveError(`${STR.personaSaveError}：${errorOf(error)}`)
      }
    } finally {
      setSavingPersona(false)
    }
  }

  const handleKeepMine = async () => {
    if (!persona || !conflict) {
      return
    }

    // 保留我的修改 = 对 Hub 最新版本重写一次：主进程写前会先增量拉取，
    // 拿新版本号当 base_version 再写；若期间又有人写，会再次 409。
    const fresh = await (data?.getPersona || getAssistantPersona)().catch(() => persona)

    setPersonaState({ status: 'ready', value: fresh })
    await handleSavePersona({ name: editName, prompt: editPrompt }, fresh)
  }

  const handleUseHub = async () => {
    // 用 Hub 的值 = 丢弃本地编辑，按 Hub 生效值重读。
    setConflict(null)
    setEditingPersona(false)
    await loadPersona()
  }

  const selectedMemory =
    memoryState.status === 'ready' ? memoryState.value.find(entry => entry.id === selectedMemoryId) ?? null : null

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-4 pt-2">
      {/* 头像 + 连接状态（原型 p-hero）。 */}
      <div className="flex items-center gap-3 px-1 pt-1">
        <div
          aria-hidden="true"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#c75f3d]/15 text-lg font-semibold text-[#c75f3d]"
        >
          {(persona?.name || 'H').slice(0, 1)}
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-foreground">{persona?.name || 'Hermes'}</div>
          <div className="flex items-center gap-1.5 text-[0.68rem] text-muted-foreground">
            <span
              aria-hidden="true"
              className={cn(
                'inline-block h-2 w-2 rounded-full',
                connectedLabel === STR.connected ? 'bg-emerald-500' : 'bg-zinc-400'
              )}
            />
            {connectedLabel} · {endpointLabel}
          </div>
        </div>
      </div>

      {/* 人设卡。 */}
      <section aria-label={STR.persona} className="rounded-lg border p-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[0.7rem] font-semibold uppercase tracking-[0.07em] text-muted-foreground">
            {STR.persona}
          </h2>
          {persona && !editingPersona && (
            <Button onClick={openPersonaEditor} size="sm" variant="outline">
              <Codicon name="edit" size="0.8125rem" />
              {STR.personaEdit}
            </Button>
          )}
        </div>

        {personaState.status === 'loading' && <p className="mt-2 text-[0.68rem] text-muted-foreground">{STR.loading}</p>}
        {personaState.status === 'error' && (
          <div className="mt-2">
            <p className="text-[0.68rem] text-muted-foreground">
              {STR.personaLoadError}：{personaState.error}
            </p>
            <Button className="mt-2" onClick={() => void loadPersona()} size="sm" variant="outline">
              <Codicon name="refresh" size="0.8125rem" />
              {STR.retry}
            </Button>
          </div>
        )}
        {personaState.status === 'ready' && persona && (
          <div className="mt-2">
            <div className="text-sm font-semibold text-foreground">{persona.name || '未设置人设'}</div>
            <p className="mt-1 text-[0.72rem] leading-relaxed text-muted-foreground">{persona.summary}</p>
            <p className="mt-2 text-[0.65rem] text-muted-foreground/75">
              {persona.source === 'hub' ? STR.personaSourceHub : STR.personaSourceGateway}
              {persona.versions.name !== undefined && ` · v${persona.versions.name}`}
              {persona.updatedAt.name !== undefined && ` · ${formatUnixSeconds(persona.updatedAt.name)}`}
            </p>
            {saveNote && <p className="mt-2 text-[0.68rem] text-emerald-600">{saveNote}</p>}

            {editingPersona && (
              <div className="mt-3 flex flex-col gap-2">
                <label className="flex flex-col gap-1 text-[0.68rem] text-muted-foreground">
                  {STR.personaName}
                  <input
                    aria-label={STR.personaName}
                    className="w-full rounded-md border bg-background px-2 py-1.5 text-xs text-foreground outline-none focus-visible:ring-1"
                    onChange={event => setEditName(event.target.value)}
                    value={editName}
                  />
                </label>
                <label className="flex flex-col gap-1 text-[0.68rem] text-muted-foreground">
                  {STR.personaPrompt}
                  <textarea
                    aria-label={STR.personaPrompt}
                    className="min-h-24 w-full rounded-md border bg-background px-2 py-1.5 text-xs leading-relaxed text-foreground outline-none focus-visible:ring-1"
                    onChange={event => setEditPrompt(event.target.value)}
                    value={editPrompt}
                  />
                </label>
                {persona.systemPrompt && (
                  <p className="text-[0.65rem] leading-relaxed text-muted-foreground/75">
                    {STR.personaSystemPrompt}：{persona.systemPrompt.slice(0, 120)}
                    {persona.systemPrompt.length > 120 ? '…' : ''}
                  </p>
                )}
                <p className="text-[0.65rem] leading-relaxed text-muted-foreground/75">{STR.personaGlobalNote}</p>
                {saveError && <p className="text-[0.68rem] text-red-600">{saveError}</p>}
                <div className="flex gap-2">
                  <Button
                    disabled={savingPersona}
                    onClick={() => void handleSavePersona({ name: editName, prompt: editPrompt }, persona)}
                    size="sm"
                  >
                    {savingPersona ? STR.loading : STR.save}
                  </Button>
                  <Button disabled={savingPersona} onClick={() => setEditingPersona(false)} size="sm" variant="outline">
                    {STR.cancel}
                  </Button>
                </div>
              </div>
            )}

            {conflict && (
              <div
                aria-label={STR.conflictTitle}
                className="mt-3 rounded-md border border-amber-500/50 bg-amber-500/10 p-2.5"
                role="alert"
              >
                <div className="flex items-center gap-1.5 text-[0.72rem] font-semibold text-foreground">
                  <Codicon name="warning" size="0.8125rem" />
                  {STR.conflictTitle}
                </div>
                <p className="mt-1.5 text-[0.68rem] leading-relaxed text-muted-foreground">
                  {STR.conflictServerValue}（{conflict.key}
                  {` · ${STR.conflictServerVersion} v${conflict.serverVersion}`}
                  {conflict.updatedBy ? ` · ${STR.conflictUpdatedBy} ${conflict.updatedBy}` : ''}）：
                </p>
                <p className="mt-1 break-words text-[0.72rem] leading-relaxed text-foreground">
                  {typeof conflict.serverValue === 'string' ? conflict.serverValue : JSON.stringify(conflict.serverValue)}
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <Button onClick={() => void handleKeepMine()} size="sm">
                    {STR.conflictKeepMine}
                  </Button>
                  <Button onClick={() => void handleUseHub()} size="sm" variant="outline">
                    {STR.conflictUseHub}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 记忆卡（只读）。 */}
      <section aria-label={STR.memory} className="rounded-lg border p-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[0.7rem] font-semibold uppercase tracking-[0.07em] text-muted-foreground">
            {STR.memory}
          </h2>
          <div className="flex items-center gap-2">
            <span className="text-[0.65rem] text-muted-foreground">
              {memoryEnabled === true
                ? STR.memoryEnabledOn
                : memoryEnabled === false
                  ? STR.memoryEnabledOff
                  : STR.memoryEnabledUnknown}
            </span>
            <Tip label={STR.refresh}>
              <Button aria-label={STR.refresh} onClick={() => void loadMemory()} size="icon-xs" variant="ghost">
                <Codicon name="refresh" size="0.8125rem" />
              </Button>
            </Tip>
          </div>
        </div>

        {memoryState.status === 'loading' && <p className="mt-2 text-[0.68rem] text-muted-foreground">{STR.loading}</p>}
        {memoryState.status === 'unavailable' && (
          <p className="mt-2 text-[0.68rem] leading-relaxed text-muted-foreground">
            {STR.memoryUnavailable}：{memoryState.reason}
          </p>
        )}
        {memoryState.status === 'error' && (
          <div className="mt-2">
            <p className="text-[0.68rem] text-muted-foreground">
              {STR.memoryLoadError}：{memoryState.error}
            </p>
            <Button className="mt-2" onClick={() => void loadMemory()} size="sm" variant="outline">
              {STR.retry}
            </Button>
          </div>
        )}
        {memoryState.status === 'ready' && (
          <div className="mt-2">
            <p className="text-[0.65rem] text-muted-foreground/75">{STR.memoryDetailHint}</p>
            {memoryState.value.length === 0 ? (
              <p className="mt-1 text-[0.68rem] text-muted-foreground">{STR.memoryEmpty}</p>
            ) : (
              <ul className="mt-1 flex flex-col">
                {memoryState.value.map(entry => (
                  <li key={entry.id}>
                    <button
                      aria-expanded={selectedMemoryId === entry.id}
                      className="flex w-full flex-col gap-0.5 rounded-md px-1.5 py-1.5 text-left hover:bg-muted/60"
                      onClick={() => setSelectedMemoryId(selectedMemoryId === entry.id ? null : entry.id)}
                      type="button"
                    >
                      <span className="line-clamp-2 text-[0.72rem] leading-relaxed text-foreground">{entry.summary}</span>
                      <span className="text-[0.65rem] text-muted-foreground">
                        {entry.channel} · {formatMs(entry.createdAt)}
                      </span>
                    </button>
                    {selectedMemory?.id === entry.id && (
                      <div className="mx-1.5 mb-1.5 rounded-md bg-muted/50 px-2 py-1.5 text-[0.68rem] leading-relaxed text-muted-foreground">
                        <div>{entry.summary}</div>
                        <div className="mt-1">
                          {entry.channel}
                          {entry.identityId ? ` · ${entry.identityId}` : ''} · {formatMs(entry.createdAt)}
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* 连接状态卡。 */}
      <section aria-label={STR.connection} className="rounded-lg border p-3">
        <h2 className="text-[0.7rem] font-semibold uppercase tracking-[0.07em] text-muted-foreground">
          {STR.connection}
        </h2>
        {connectionState.status === 'loading' && (
          <p className="mt-2 text-[0.68rem] text-muted-foreground">{STR.loading}</p>
        )}
        {connectionState.status === 'error' && (
          <div className="mt-2">
            <p className="text-[0.68rem] text-muted-foreground">{connectionState.error}</p>
            <Button className="mt-2" onClick={() => void loadConnection()} size="sm" variant="outline">
              {STR.retry}
            </Button>
          </div>
        )}
        {connectionState.status === 'ready' && connection && (
          <dl className="mt-2 flex flex-col gap-1.5 text-[0.72rem]">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">当前端点</dt>
              <dd className="flex items-center gap-1.5 font-medium text-foreground">
                <Codicon name="cloud" size="0.8125rem" />
                {endpointLabel}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">持有状态</dt>
              <dd className="font-medium text-foreground">
                {connection.holdState === 'held' ? '持有' : connection.holdState === 'read-only' ? '只读' : '未知'}
              </dd>
            </div>
            <p className="leading-relaxed text-muted-foreground">{connection.holdDetail}</p>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">Hub</dt>
              <dd className="font-medium text-foreground">
                {connection.hubConfigured ? STR.hubConfigured : STR.hubNotConfigured}
              </dd>
            </div>
            {connection.hubLastSyncAt !== null && (
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">{STR.hubLastSync}</dt>
                <dd className="text-muted-foreground">{formatUnixSeconds(Math.floor(connection.hubLastSyncAt / 1000))}</dd>
              </div>
            )}
            {connection.hubLastError && (
              <p className="leading-relaxed text-red-600">
                {STR.hubSyncError}：{connection.hubLastError}
              </p>
            )}
          </dl>
        )}
      </section>

      {/* Token 用量摘要卡。 */}
      <section aria-label={STR.tokenUsage} className="rounded-lg border p-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[0.7rem] font-semibold uppercase tracking-[0.07em] text-muted-foreground">
            {STR.tokenUsage}
          </h2>
          <Button onClick={() => setShowTokenDetail(!showTokenDetail)} size="sm" variant="ghost">
            {STR.tokenDetail}
            <Codicon name={showTokenDetail ? 'chevron-down' : 'chevron-right'} size="0.8125rem" />
          </Button>
        </div>

        {!sessionUsage ? (
          <p className="mt-2 text-[0.68rem] leading-relaxed text-muted-foreground">
            {focusedSessionId ? STR.tokenUnavailable : STR.tokenNoSession}
          </p>
        ) : (
          <div className="mt-2">
            <div className="flex items-baseline gap-1.5">
              <span className="text-lg font-semibold text-foreground">{formatTokens(sessionUsage.totalTokens)}</span>
              <span className="text-[0.68rem] text-muted-foreground">tokens · {STR.tokenTodaySession}</span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[0.68rem] text-muted-foreground">
              <span>
                {STR.tokenInput} <b className="text-foreground">{formatTokens(sessionUsage.inputTokens)}</b>
              </span>
              <span>
                {STR.tokenOutput} <b className="text-foreground">{formatTokens(sessionUsage.outputTokens)}</b>
              </span>
              <span>
                {STR.tokenCalls} <b className="text-foreground">{sessionUsage.calls}</b>
              </span>
              {sessionUsage.costUsd !== undefined && (
                <span>
                  {STR.tokenCost} <b className="text-foreground">${sessionUsage.costUsd.toFixed(4)}</b>
                </span>
              )}
            </div>

            {showTokenDetail && (
              <div className="mt-2.5 border-t pt-2.5">
                {sessionUsage.contextUsed !== undefined && sessionUsage.contextMax !== undefined && (
                  <div className="text-[0.68rem] text-muted-foreground">
                    <div className="flex justify-between">
                      <span>{STR.tokenContext}</span>
                      <span>
                        {formatTokens(sessionUsage.contextUsed)} / {formatTokens(sessionUsage.contextMax)}
                        {sessionUsage.contextPercent !== undefined && ` · ${sessionUsage.contextPercent}%`}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-[#c75f3d]"
                        style={{
                          width: `${Math.min(100, Math.max(0, sessionUsage.contextPercent ?? (sessionUsage.contextUsed / sessionUsage.contextMax) * 100))}%`
                        }}
                      />
                    </div>
                  </div>
                )}
                {dailyUsageState.status === 'ready' && dailyUsageState.value.status === 'ready' ? (
                  <DailyUsageHeatmap days={dailyUsageState.value.days} />
                ) : (
                  <p className="mt-2 text-[0.65rem] leading-relaxed text-muted-foreground/75">
                    {STR.tokenDailyUnavailable}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  )
}

/** 每日用量热力图（§1.2.6 形状：53×7，每格一天；只在每日用量就绪时渲染）。 */
export function DailyUsageHeatmap({ days }: { days: { date: string; tokens: number }[] }) {
  const max = days.reduce((highest, day) => Math.max(highest, day.tokens), 0)

  return (
    <div className="mt-2">
      <div className="text-[0.65rem] text-muted-foreground">每日用量 · 过去一年</div>
      <div
        aria-label="过去一年每日 token 用量热力格，颜色越深表示当天用量越高"
        className="mt-1.5 grid auto-rows-[10px] grid-cols-[repeat(53,minmax(0,1fr))] gap-[2px]"
        role="img"
      >
        {days.map(day => (
          <div
            key={day.date}
            className="h-[10px] w-full rounded-[2px]"
            style={{ backgroundColor: USAGE_LEVEL_COLORS[usageLevel(day.tokens, max)] }}
            title={`${day.date} · ${formatTokens(day.tokens)} tokens`}
          />
        ))}
      </div>
    </div>
  )
}
