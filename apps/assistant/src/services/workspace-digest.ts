export interface ProjectReport {
  git: null | {
    branch: string | null
    last: number | null
    recent: number
    staged: number
    modified: number
    conflicts: number
  }
  codex: null | {
    sessions: number
    last: number | null
    reports?: TaskReport[]
    unavailable?: number
    omitted?: number
  }
}

export interface ReportRow extends ProjectReport {
  id: string
  name: string
}

export function priority({ git }: ReportRow) {
  if (git?.conflicts) return 0
  if (git && (git.staged || git.modified)) return 1
  return git ? 2 : 3
}

export function summarize(rows: ReportRow[], includeCodex: boolean) {
  const repos = rows.filter(row => row.git)
  const changed = repos.filter(row => row.git!.staged || row.git!.modified).length
  const conflict = repos.filter(row => row.git!.conflicts).length
  const active = rows.filter(row => row.codex?.sessions).length
  const missing = rows.filter(row => !row.git || (includeCodex && !row.codex)).length
  const parts = []
  if (conflict) parts.push(conflict + ' 个项目有冲突')
  if (changed) parts.push(changed + ' 个项目有待提交变化')
  if (active) parts.push(active + ' 个项目有 Codex 会话更新')
  if (missing) parts.push(missing + ' 个项目数据不完整')
  return parts.join('，') || (repos.some(row => row.git!.recent)
    ? '近期有提交，已跟踪文件未见待提交变化'
    : '已跟踪文件未见变化，所选时段内没有新提交')
}

export interface TaskReport {
  time: number
  state: 'open' | 'interrupted' | 'report' | 'empty'
  text: string
}

export type Period = 0 | 24 | 168

// Match standalone questions, never instructions embedded in attachments or larger prompts.
export function workQuestion(text: string): Period | null {
  if (text.includes('\n')) return null
  const q = text.trim().replace(/\s+/g, '')
  if (q === '/work' || q === '/工作动态') return 0
  if (q.length > 88 || /[<>{}\n]|附带文件|发给|转发|写个|设计|实现|翻译|举例|怎么做|代码|帮我改|怎么实现|开发|编写|修改|优化|重构|如何|为什么|分析一下|做一个|帮我做|加入|增加|执行/.test(q)) return null
  const subject = /(?:agent|codex|智能体|工作动态|项目进展|任务进度|工作进展|工作汇总|工作简报|工作日报)/i
  const intent = /做了|做完|完成了|进度|进展|干了|忙什么|处理|确认|卡在|阻塞|汇总|总结|简报|日报|工作动态|待办|情况|怎么样/
  if (!(subject.test(q) && intent.test(q)) && !/^(今天|今日)(还有|有)?(哪些|什么)事(情)?需要我(确认|处理)[？?]?$/.test(q)) return null
  if (/昨天|上周|上个月|去年|明天/.test(q)) return null
  if (/最近一周|过去一周|近一周|[7七]天/.test(q)) return 168
  return /24小时|最近一天/.test(q) ? 24 : 0
}

export function briefing(row: ReportRow) {
  const items = (row.codex?.reports ?? []).map(report => {
    if (report.state !== 'report') {
      const label = { open: '未见结束记录', interrupted: '已中断', empty: '无可用结论' }[report.state]
      return { ...report, label, action: '', summary: '' }
    }
    const sentences = report.text.split(/(?<=[。！？!?])|\n+/).map(s => s.trim()).filter(Boolean)
    const action = sentences.find(s =>
      !/无需|不用|不需要|已经确认|已确认|无需干预|已解决|没有阻塞|未发现阻塞/.test(s) &&
      /需要你|请你|请确认|等你|等待确认|待确认|待审批|待授权|请批准|需要我确认|please (confirm|approve)|waiting for (your )?approval/i.test(s))
    const blocked = sentences.find(s =>
      !/已解决|已修复|没有阻塞|不再|未发现|已恢复|无阻塞/.test(s) &&
      /受阻|阻塞|失败|卡在|被拒绝|无法继续|未通过|blocked|failed/i.test(s))
    const result = sentences.find(s => s !== action && s !== blocked && s.length >= 4)
    return {
      ...report, label: action ? '待确认' : blocked ? '有阻塞' : '任务回报',
      action: (action || blocked || '').slice(0, 140),
      summary: (result || '').slice(0, 150)
    }
  })
  return items.sort((a, b) => Number(!!b.action) - Number(!!a.action) || b.time - a.time)
}
