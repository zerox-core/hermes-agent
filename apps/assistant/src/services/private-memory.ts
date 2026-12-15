import type { AssistantSession, CloudEnvMode, HubConnectionConfig, ProjectItem } from '../types/assistant'
import { distillProjectActivity } from './memory-sync'

function folder(path: string) {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '')
  return /^[A-Za-z]:/.test(normalized) ? normalized.toLowerCase() : normalized
}

export function noteProjects(projects: ProjectItem[]) {
  const active = projects.filter(p => !p.archived && p.path.trim() && /^[a-zA-Z0-9_-]{1,64}$/.test(p.id))
  const ids = new Map<string, number>()
  for (const p of active) {
    const key = p.id.toLowerCase()
    ids.set(key, (ids.get(key) ?? 0) + 1)
  }
  return active.filter(p => ids.get(p.id.toLowerCase()) === 1)
}

export function projectForSession(
  session: AssistantSession | null, projects: ProjectItem[], draftId: string | null
): ProjectItem | null {
  if (session && (session.id === 'main' || session.endpoint !== 'local' || !session.cwd)) return null
  const matches = projects.filter(p => !p.archived && (session
    ? p.path && folder(p.path) === folder(session.cwd!)
    : p.id === draftId))
  const project = matches[0]
  return matches.length === 1 && /^[a-zA-Z0-9_-]{1,64}$/.test(project.id) ? project : null
}

export function projectExcerpt(session: AssistantSession | null, project: ProjectItem) {
  if (!session || session.endpoint !== 'local' || !session.cwd || folder(project.path) !== folder(session.cwd)) return ''
  const turn = [...session.messages].reverse().find(m => !m.isSystemNotice)
  if (!turn || turn.role !== 'assistant' || turn.streaming || turn.error) return ''
  return distillProjectActivity({
    projectSlug: project.id, projectName: project.name, sessionId: session.id, sessionTitle: session.title,
    assistantText: [turn.intro, turn.text, turn.note].filter(Boolean).join('\n'),
    userText: '', toolCount: turn.tools?.length
  })?.summary ?? ''
}

export const TEST_HUB = 'http://127.0.0.1:18800'

export function isIsolatedTestHubUrl(url: string): boolean {
  if (url === TEST_HUB || url === 'http://localhost:18800') return true
  if (!url.startsWith('http://')) return false
  const rest = url.slice('http://'.length)
  if (/[/?#@]/.test(rest)) return false
  const host = rest.split(':')[0] ?? ''
  const parts = host.split('.')
  if (parts.length !== 4) return false
  const nums = parts.map(p => (/^\d+$/.test(p) ? Number(p) : -1))
  if (nums.some(n => n < 0 || n > 255)) return false
  const [a, b] = nums
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
}

export function canAccessHub(mode: CloudEnvMode, connection: HubConnectionConfig) {
  if (!connection.configured || !connection.hasToken || mode === 'local_only') return false
  return mode === 'sandbox' ? isIsolatedTestHubUrl(connection.baseUrl) : connection.baseUrl.startsWith('https://')
}
