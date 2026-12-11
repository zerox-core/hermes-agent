export type ThemeMode = 'dark' | 'light'
export type EndpointKind = 'cloud' | 'local'
export type CloudEnvMode = 'local_only' | 'sandbox' | 'production'
export type SessionStatus = 'running' | 'waiting' | 'idle' | 'paused' | 'suspended'
export type ChannelTag = '跨端' | '桌面' | '网页' | '飞书' | 'Android' | '本地'
export type RightPanelMode = 'assistant' | 'workbench'
export type AssistantTab = 'identity' | 'skills' | 'cron' | 'permissions'
export type WorkbenchTab = 'files' | 'preview'
export type DeviceId = 'desktop' | 'web' | 'feishu' | 'android'

export interface ProjectItem {
  id: string
  name: string
  path: string
  cloudMemoryEnabled: boolean
  createdAt: number
  archived?: boolean
}

export interface ToolTraceItem {
  name: string
  detail: string
}

export interface ArtifactBar {
  label: string
  pct: number
}

export interface ArtifactBlock {
  title: string
  sub: string
  bars: ArtifactBar[]
}

export interface ApprovalBlock {
  id: string
  title: string
  preview: string
  status: 'pending' | 'approved' | 'deferred'
}

export interface MessageStatusBubble {
  phase: 'thinking' | 'tool' | 'streaming' | 'compacting' | 'error' | 'stopped'
  label: string
  detail?: string
}

export interface QueuedMessageItem {
  id: string
  text: string
  createdAt: number
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  isSystemNotice?: boolean
  text?: string
  intro?: string
  thinking?: string
  streaming?: boolean
  statusBubble?: MessageStatusBubble
  error?: string
  tools?: ToolTraceItem[]
  bullets?: Array<{ lead: string; text: string }>
  note?: string
  artifact?: ArtifactBlock
  approval?: ApprovalBlock
}

export interface AssistantSession {
  id: string
  pinned?: boolean
  archived?: boolean
  group: string
  cwd?: string | null
  title: string
  subtitle: string
  status: SessionStatus
  channel: ChannelTag
  endpoint: EndpointKind
  lastActive?: number | null
  messages: ChatMessage[]
}

export interface TodayTask {
  id: string
  text: string
  done: boolean
  sessionId: string
}

export interface MemoryItem {
  id: string
  source: Exclude<ChannelTag, '跨端' | '本地'>
  time: string
  text: string
}

export interface PersonaConfig {
  name: string
  shortName: string
  tone: string
  boundary: string
}

export interface ModelOption {
  id: string
  provider: string
  model: string
  desc: string
}

export interface DeviceInfo {
  id: DeviceId
  label: string
  channel: ChannelTag
  detail: string
}

export interface HubConnectionConfig {
  baseUrl: string
  configured: boolean
  hasToken: boolean
  deviceName: string
}

export interface HubTestResult {
  reachable: boolean
  authenticated: boolean
  channel?: string | null
  channelUser?: string | null
  role?: string | null
  leaseHeld: boolean
  leaseHeldByMe: boolean
  leaseHolder?: string | null
  error?: string | null
}

export interface LeaseSnapshot {
  online: boolean
  heldByMe: boolean
  readOnly: boolean
  holderDeviceId: string | null
  leaseId?: string | null
  version?: number
  expiresAt?: number
  heartbeatSeconds?: number
  handoverRequestedBy?: string | null
  lastError: string | null
}

export interface LocalGatewaySnapshot {
  running: boolean
  endpointUrl: string | null
  cachedLauncherPath: string | null
  lastProbeMs: number | null
}
