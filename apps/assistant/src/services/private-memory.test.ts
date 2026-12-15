import { describe, expect, it } from 'vitest'
import type { AssistantSession, ProjectItem } from '../types/assistant'
import { canAccessHub, isIsolatedTestHubUrl, noteProjects, projectExcerpt, projectForSession, TEST_HUB } from './private-memory'

const project: ProjectItem = {
  id: 'p_1', name: '同名', path: 'F:\\project', archived: false, createdAt: 1, cloudMemoryEnabled: false
}
const session: AssistantSession = {
  id: 'a', cwd: 'f:/project/', endpoint: 'local', title: '本机', group: '同名', channel: '本地',
  subtitle: '', status: 'idle', messages: [
    { id: '1', role: 'assistant', text: '只摘录完成的回复，项目进展在你确认保存后才保留。' }
  ]
}

describe('private memory', () => {
  it('offers registered projects with distinct local note files, regardless of display name', () => {
    const other = { ...project, id: 'p_2', path: 'F:/other' }
    expect(noteProjects([project, other, { ...project, id: '../bad' },
      { ...other, id: 'old', archived: true }, { ...other, id: 'empty', path: '' }])).toEqual([project, other])
    expect(noteProjects([project, { ...other, id: 'P_1' }])).toEqual([])
  })

  it('selects exactly one local directory, never by project name', () => {
    const other = { ...project, id: 'p_2', path: 'f:/else' }
    expect(projectForSession(session, [other, project], null)).toBe(project)
    expect(projectForSession(session, [project, project], null)).toBeNull()
    expect(projectForSession({ ...session, cwd: null }, [project], null)).toBeNull()
    expect(projectForSession({ ...session, endpoint: 'cloud' }, [project], null)).toBeNull()
    expect(projectForSession(null, [other, project], other.id)).toBe(other)
    expect(projectForSession(session, [{ ...project, archived: true }], null)).toBeNull()
    expect(projectForSession(session, [{ ...project, id: '..' }], null)).toBeNull()
  })

  it('never falls back to an old, unfinished or foreign reply', () => {
    expect(projectExcerpt(session, project)).toContain('只摘录')
    expect(projectExcerpt({ ...session, messages: [...session.messages, { id: '2', role: 'user' }] }, project)).toBe('')
    expect(projectExcerpt({ ...session, messages: [{ ...session.messages[0], streaming: true }] }, project)).toBe('')
    expect(projectExcerpt({ ...session, endpoint: 'cloud' }, project)).toBe('')
    expect(projectExcerpt(session, { ...project, path: 'f:/other' })).toBe('')
  })

  it('fails closed on crossed environments and disconnected accounts', () => {
    const dev = { configured: true, hasToken: true, deviceName: 'test', baseUrl: TEST_HUB }
    const lan = { ...dev, baseUrl: 'http://192.168.1.20:18800' }
    const prod = { ...dev, baseUrl: 'https://hub.invalid' }
    expect(canAccessHub('local_only', prod)).toBe(false)
    expect(canAccessHub('sandbox', prod)).toBe(false)
    expect(canAccessHub('sandbox', dev)).toBe(true)
    expect(canAccessHub('sandbox', lan)).toBe(true)
    expect(isIsolatedTestHubUrl('http://100.88.1.2:18800')).toBe(true)
    expect(isIsolatedTestHubUrl('http://152.136.204.41:8800')).toBe(false)
    expect(canAccessHub('production', dev)).toBe(false)
    expect(canAccessHub('production', lan)).toBe(false)
    expect(canAccessHub('sandbox', { ...dev, hasToken: false })).toBe(false)
    expect(canAccessHub('sandbox', { ...dev, baseUrl: TEST_HUB + '/other' })).toBe(false)
  })
})
