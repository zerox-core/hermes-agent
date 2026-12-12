import { describe, expect, it } from 'vitest'
import { priority, summarize, type ReportRow } from './workspace-digest'

const empty = { id: '1', name: 'local', git: null, codex: null }
const clean = { last: null, branch: 'main', recent: 0, staged: 0, modified: 0, conflicts: 0 }

describe('workspace summary', () => {
  it('shows partial data without inferring completion', () => {
    expect(summarize([empty], false)).toContain('数据不完整')
    expect(summarize([{ ...empty, git: clean }], true)).toContain('数据不完整')
    expect(summarize([{ ...empty, git: clean }], false)).toContain('没有新提交')
  })
  it('keeps staged, conflicts and session activity separate', () => {
    const rows: ReportRow[] = [
      empty, { ...empty, git: { ...clean, modified: 2 } },
      { ...empty, git: { ...clean, conflicts: 3 }, codex: { sessions: 4, last: 3000 } }
    ]
    const summary = summarize(rows, true)
    expect(summary).toBe('1 个项目有冲突，1 个项目有待提交变化，1 个项目有 Codex 会话更新，2 个项目数据不完整')
    expect(rows.map(priority)).toEqual([3, 1, 0])
  })
})
