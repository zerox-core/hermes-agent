import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AssistantPersonaConflictError, type AssistantPersona } from '@/api/assistant'
import { $selectedStoredSessionId } from '@/store/session'

import { AssistantSidebar, type AssistantSidebarDataDeps } from './assistant'

vi.mock('@/api/config', () => ({
  getHermesConfigRecord: vi.fn(),
  saveHermesConfig: vi.fn()
}))

vi.mock('@/api/models', () => ({
  getGlobalModelInfo: vi.fn(),
  setGlobalModel: vi.fn()
}))

vi.mock('@/api/skills', () => ({
  getSkills: vi.fn(),
  setSkillEnabled: vi.fn()
}))

const PERSONA: AssistantPersona = {
  name: 'Hermes',
  prompt: '耐心细致。',
  systemPrompt: '',
  summary: '耐心细致',
  summarySource: 'persona.prompt',
  source: 'hub',
  versions: { name: 3, prompt: 5 },
  updatedAt: { name: 1700, prompt: 1701 }
}

const MEMORIES = [
  {
    id: 'm1',
    summary: '昨晚 Android 上聊的新想法：给 Hermes 加一个晨间简报',
    channel: 'android',
    createdAt: 1796300000000,
    identityId: 'android:zhuxice'
  },
  { id: 'm2', summary: 'PC 上的项目大纲已生成', channel: 'desktop', createdAt: 1796300100000 }
]

function installData(overrides: Partial<AssistantSidebarDataDeps> = {}): {
  data: AssistantSidebarDataDeps
  savePersona: ReturnType<typeof vi.fn>
  getPersona: ReturnType<typeof vi.fn>
} {
  const getPersona = vi.fn().mockResolvedValue(PERSONA)
  const savePersona = vi.fn().mockResolvedValue({ writtenKeys: ['persona.name'], versions: {} })

  const data: AssistantSidebarDataDeps = {
    getPersona,
    getMemories: vi.fn().mockResolvedValue({ entries: MEMORIES, source: 'hub', fetchedAt: Date.now() }),
    getConnection: vi.fn().mockResolvedValue({
      endpoint: 'cloud',
      endpointSource: 'hub',
      holdState: 'held',
      holdDetail: '当前会话由本端持有，可写入',
      hubConfigured: true,
      hubLastSyncAt: 1796300000000,
      hubLastError: null
    }),
    getSessionUsage: vi.fn().mockReturnValue({ totalTokens: 150, inputTokens: 100, outputTokens: 50, calls: 3 }),
    getDailyUsage: vi.fn().mockResolvedValue({ status: 'unavailable', reason: '用量统计后端未接入' }),
    readMemoryEnabled: vi.fn().mockResolvedValue({ value: true }),
    savePersona,
    ...overrides
  }

  return { data, savePersona, getPersona }
}

describe('AssistantSidebar', () => {
  beforeEach(() => {
    $selectedStoredSessionId.set('sess-1')
    delete (window as unknown as { hermesDesktop?: unknown }).hermesDesktop
  })

  afterEach(() => {
    cleanup()
    $selectedStoredSessionId.set(null)
    vi.restoreAllMocks()
  })

  it('renders the persona, memory, connection and token cards from Hub-effective values', async () => {
    const { data } = installData()

    render(<AssistantSidebar data={data} />)

    expect(await screen.findByText('耐心细致')).toBeTruthy()
    expect(await screen.findByText('昨晚 Android 上聊的新想法：给 Hermes 加一个晨间简报')).toBeTruthy()
    expect(await screen.findByText(/android · 2026/)).toBeTruthy()
    const connection = await screen.findByRole('region', { name: '连接状态' })

    expect(within(connection).getByText('云端')).toBeTruthy()
    expect(within(connection).getByText('持有')).toBeTruthy()
    expect(await screen.findByText('150')).toBeTruthy()
    expect(data.getConnection).toHaveBeenCalledWith({ focusedSessionId: 'sess-1', isFocusedReadOnly: false })
  })

  it('opens a memory entry to show its detail (read-only)', async () => {
    const { data } = installData()

    render(<AssistantSidebar data={data} />)

    fireEvent.click(await screen.findByText('昨晚 Android 上聊的新想法：给 Hermes 加一个晨间简报'))

    expect(await screen.findByText('android:zhuxice')).toBeTruthy()
    expect(screen.queryByText('删除')).toBeNull()
  })

  it('shows the memory unavailable state instead of an empty list when §3 has not landed', async () => {
    const { data } = installData({
      getMemories: vi.fn().mockRejectedValue(new Error('Hub memory retrieval is not available'))
    })

    render(<AssistantSidebar data={data} />)

    expect(await screen.findByText(/记忆检索未接入/)).toBeTruthy()
    expect(screen.queryByText('暂无记忆条目。')).toBeNull()
  })

  it('edits the persona and saves it through config sync', async () => {
    const { data, savePersona } = installData()

    render(<AssistantSidebar data={data} />)

    fireEvent.click(await screen.findByRole('button', { name: '编辑人设' }))

    const nameInput = await screen.findByLabelText('人设名')

    fireEvent.change(nameInput, { target: { value: '新名字' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(savePersona).toHaveBeenCalledWith({ name: '新名字', prompt: '耐心细致。' }, PERSONA))
    expect(await screen.findByText('已同步到 Hub（全局）。')).toBeTruthy()
  })

  it('shows the 409 two-choice panel with the server value, and keeps mine on retry', async () => {
    const conflict = {
      key: 'persona.name',
      serverValue: 'Hub 上的名字',
      serverVersion: 7,
      updatedAt: 1799,
      updatedBy: 'web:zhuxice'
    }
    const { data, savePersona, getPersona } = installData()

    savePersona.mockRejectedValueOnce(new AssistantPersonaConflictError(conflict))

    render(<AssistantSidebar data={data} />)

    fireEvent.click(await screen.findByRole('button', { name: '编辑人设' }))
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText('Hub 上的人设变了，先选一边')).toBeTruthy()
    expect(await screen.findByText('Hub 上的名字')).toBeTruthy()
    expect(await screen.findByText(/web:zhuxice/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '保留我的修改' }))

    await waitFor(() => expect(savePersona).toHaveBeenCalledTimes(2))
    expect(getPersona).toHaveBeenCalled()
  })

  it('uses the Hub value on the 409 panel and discards the local edit', async () => {
    const conflict = {
      key: 'persona.name',
      serverValue: 'Hub 上的名字',
      serverVersion: 7,
      updatedAt: 1799,
      updatedBy: 'web:zhuxice'
    }
    const { data, savePersona, getPersona } = installData()

    savePersona.mockRejectedValueOnce(new AssistantPersonaConflictError(conflict))

    render(<AssistantSidebar data={data} />)

    fireEvent.click(await screen.findByRole('button', { name: '编辑人设' }))
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    fireEvent.click(await screen.findByRole('button', { name: '用 Hub 的值' }))

    await waitFor(() => expect(screen.queryByText('Hub 上的人设变了，先选一边')).toBeNull())
    expect(savePersona).toHaveBeenCalledTimes(1)
    expect(getPersona).toHaveBeenCalled()
  })

  it('expands the token detail and shows the daily heatmap when it is ready', async () => {
    const days = Array.from({ length: 14 }, (_, index) => ({
      date: `2026-11-${String(index + 1).padStart(2, '0')}`,
      tokens: (index + 1) * 1000
    }))
    const { data } = installData({
      getDailyUsage: vi.fn().mockResolvedValue({
        status: 'ready',
        todayTokens: 150,
        weekTokens: 1050,
        inputTokens: 100,
        outputTokens: 50,
        cachedTokens: 0,
        rangeLabel: '今日',
        days,
        fetchedAt: Date.now()
      })
    })

    render(<AssistantSidebar data={data} />)

    fireEvent.click(await screen.findByRole('button', { name: /详情/ }))

    expect(await screen.findByRole('img', { name: /每日 token 用量热力格/ })).toBeTruthy()
  })

  it('expands the token detail with an honest note when daily usage is unavailable', async () => {
    const { data } = installData()

    render(<AssistantSidebar data={data} />)

    fireEvent.click(await screen.findByRole('button', { name: /详情/ }))

    expect(await screen.findByText(/每日用量未接入/)).toBeTruthy()
  })
})
