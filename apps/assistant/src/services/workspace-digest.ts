export interface ProjectReport {
  git: null | {
    branch: string | null
    last: number | null
    recent: number
    staged: number
    modified: number
    conflicts: number
  }
  codex: null | { sessions: number; last: number | null }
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
