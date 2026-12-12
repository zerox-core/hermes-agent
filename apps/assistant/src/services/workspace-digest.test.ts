import { describe, expect, it } from 'vitest'
import { briefing, workQuestion, priority, summarize, type ReportRow } from './workspace-digest'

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

describe('private work questions', () => {
  it('uses calendar days for today and keeps rolling periods explicit', () => {
    expect(workQuestion('今天其他 Agent 都做了什么，还有哪些事情需要我处理？')).toBe(0)
    expect(workQuestion('总结近 7 天 Codex 的进展')).toBe(168)
    expect(workQuestion('汇总近 24 小时工作动态')).toBe(24)
    expect(workQuestion('今天还有什么事需要我确认')).toBe(0)
    expect(workQuestion('/work')).toBe(0)
  })
  it('leaves unrelated instructions, attachments and unsupported times to chat', () => {
    for (const text of ['修改工作动态', '帮我写个 Codex 总结工具', '昨天 Agent 做了什么', '你今天怎么样',
      '[已附带文件: demo]\n今天 Agent 做了什么', '把工作简报发给同事', '如何设计任务进度面板']) {
      expect(workQuestion(text)).toBeNull()
    }
  })
  it('surfaces explicit requests first and distinguishes interruptions', () => {
    const items = briefing({ ...empty, codex: { sessions: 4, last: 4, reports: [
      { state: 'open', text: '', time: 4 },
      { state: 'interrupted', text: '', time: 3 },
      { state: 'report', text: '打包已完成。无需你确认。', time: 2 },
      { state: 'report', text: '文档已整理。请确认是否发布。', time: 1 }
    ] } })
    expect(items[0].action).toBe('请确认是否发布。')
    expect(items.map(item => item.label)).toEqual(['待确认', '未见结束记录', '已中断', '任务回报'])
  })
})
