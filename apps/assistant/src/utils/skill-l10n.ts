import type { NativeSkillItem } from '../services/hermes-harness'

export interface LocalizedSkill {
  titleZh: string
  summaryZh: string
  categoryZh: string
}

const CATEGORY_ZH: Record<string, string> = {
  custom: '自定义',
  personal: '个人',
  apple: '苹果生态',
  'autonomous-ai-agents': 'AI 编程代理',
  creative: '创意设计',
  devops: '运维部署',
  email: '邮件处理',
  media: '音视频媒体',
  'note-taking': '笔记知识',
  productivity: '效率工具',
  research: '研究检索',
  'social-media': '社交媒体',
  'software-development': '软件开发',
  web: '网页浏览'
}

const SKILL_ZH_MAP: Record<string, { title: string; summary: string; category?: string }> = {
  'apple-notes': { title: '苹果备忘录', summary: '读取、检索与整理 Apple Notes 备忘录内容', category: 'apple' },
  'apple-reminders': { title: '苹果提醒事项', summary: '创建与管理 Apple Reminders 待办提醒', category: 'apple' },
  'architecture-diagram': { title: '系统架构图', summary: '生成深色主题 SVG 系统架构与模块关系图', category: 'creative' },
  arxiv: { title: 'arXiv 论文检索', summary: '搜索、下载并提炼 arXiv 学术论文要点', category: 'research' },
  'ascii-video': { title: 'ASCII 字符视频', summary: '将视频或动画转换为终端 ASCII 字符画播放', category: 'media' },
  'baoyu-infographic': { title: '宝玉信息图', summary: '按 21 种版式与配色快速生成结构化信息图', category: 'creative' },
  'blocked-page-recovery': { title: '受限网页恢复', summary: '处理被拦截或反爬受限网页的替代抓取方案', category: 'web' },
  'claude-code': { title: 'Claude Code 协作', summary: '将复杂编码与重构任务委派给 Claude Code 执行', category: 'autonomous-ai-agents' },
  'claude-design': { title: '单页 HTML 设计', summary: '设计高质感单页 HTML 视觉稿与交互原型', category: 'creative' },
  'codebase-inspection': { title: '代码库深度巡检', summary: '系统化梳理陌生仓库结构、依赖与核心入口', category: 'software-development' },
  codex: { title: 'Codex 编程代理', summary: '将代码生成与自动化修复委派给 Codex 执行', category: 'autonomous-ai-agents' },
  'competitor-news-monitor': { title: '竞品动态监控', summary: '持续追踪行业与竞品新闻并生成简报', category: 'research' },
  'computer-use': { title: '桌面视觉操控', summary: '通过截屏与键鼠模拟在后台操作桌面应用', category: 'autonomous-ai-agents' },
  'document-to-action-items': { title: '文档转行动清单', summary: '从长文档中提炼可执行待办、负责人与截止点', category: 'productivity' },
  dogfood: { title: '自测走查 (Dogfood)', summary: '以真实用户视角端到端走查产品交互与边界缺陷', category: 'software-development' },
  'email-inbox-triage': { title: '收件箱智能分拣', summary: '按优先级归类邮件并起草回复建议', category: 'email' },
  findmy: { title: '查找我的设备', summary: '查询 Apple Find My 关联设备位置与状态', category: 'apple' },
  github: { title: 'GitHub 协作', summary: '管理仓库 Issue、PR、提交记录与工作流状态', category: 'software-development' },
  'google-workspace': { title: 'Google 办公套件', summary: '联动 Gmail、云端硬盘、文档与日历事务', category: 'productivity' },
  'grounded-citations': { title: '可溯源引用核查', summary: '为研究结论补全一手来源链接与逐条核验', category: 'research' },
  'hermes-agent': { title: 'Hermes 网关助手', summary: '配置、调优、切换主题并扩展 Hermes 自身能力', category: 'productivity' },
  himalaya: { title: 'Himalaya 邮件客户端', summary: '通过命令行读写、搜索与发送 IMAP/SMTP 邮件', category: 'email' },
  humanizer: { title: '去 AI 味润色', summary: '消除机械翻译腔与套话，让文案更自然真实', category: 'creative' },
  imessage: { title: 'iMessage 信息', summary: '读取与发送 Apple iMessage 消息记录', category: 'apple' },
  'manim-video': { title: 'Manim 数学动画', summary: '使用 Manim 编写并渲染科普与数学演示视频', category: 'media' },
  maps: { title: '地图与路线', summary: '查询地点信息、周边服务与通勤路线规划', category: 'productivity' },
  'meeting-action-items': { title: '会议纪要与待办', summary: '整理会议记录并拆解明确的后续行动项', category: 'productivity' },
  'microsoft-office': { title: 'Office 文档处理', summary: '读写与整理 Word、Excel、PowerPoint 文件', category: 'productivity' },
  obsidian: { title: 'Obsidian 知识库', summary: '检索、双向链接并维护本地 Obsidian 笔记库', category: 'note-taking' },
  p5js: { title: 'p5.js 创意编程', summary: '编写交互式 Canvas 图形、动效与生成艺术', category: 'creative' },
  pdf: { title: 'PDF 文档处理', summary: '提取文本表格、合并拆分与生成排版 PDF', category: 'productivity' },
  'popular-web-designs': { title: '流行网页设计参考', summary: '参考现代高口碑网页布局与视觉规范进行设计', category: 'creative' },
  'product-price-monitor': { title: '商品价格监控', summary: '跟踪目标商品价格波动并在降价时提醒', category: 'research' },
  'requesting-code-review': { title: '发起代码评审', summary: '整理变更背景与风险点并生成规范 PR 评审说明', category: 'software-development' },
  'sdlc-review': { title: '研发流程评审', summary: '按完整研发周期核查需求、设计、测试与发布质量', category: 'software-development' },
  'simplify-code': { title: '代码精简化重构', summary: '消除冗余抽象与死代码，提升可读性与维护性', category: 'software-development' },
  'songwriting-and-ai-music': { title: '词曲创作与 AI 音乐', summary: '辅助作词编曲并生成 AI 音乐提示词方案', category: 'media' },
  spike: { title: '技术探针验证 (Spike)', summary: '用最小原型快速验证陌生技术方案的可行性', category: 'software-development' },
  'systematic-debugging': { title: '系统化排障', summary: '按假设-复现-定位-回归流程根治复杂 Bug', category: 'software-development' },
  'teams-meeting-pipeline': { title: 'Teams 会议流水线', summary: '自动整理 Teams 会议转写、摘要与跟进事项', category: 'productivity' },
  'test-driven-development': { title: '测试驱动开发 (TDD)', summary: '先写失败用例再实现功能，保障核心逻辑稳定', category: 'software-development' },
  'weekly-review-planning': { title: '周复盘与计划', summary: '汇总本周进展、未竟事项并排定下周重点', category: 'productivity' },
  xurl: { title: 'X / 网页链接解析', summary: '抓取并解析 X (Twitter) 与短链正文内容', category: 'social-media' },
  'youtube-content': { title: 'YouTube 视频整理', summary: '提取视频字幕、核心观点与时间戳笔记', category: 'media' }
}

export function categoryToZh(category?: string): string {
  const key = (category ?? '').trim().toLowerCase()
  if (!key) return '技能'
  return CATEGORY_ZH[key] ?? category ?? '技能'
}

export function localizeSkill(skill: NativeSkillItem): LocalizedSkill {
  const key = skill.name.trim().toLowerCase()
  const hit = SKILL_ZH_MAP[key]
  if (hit) {
    return {
      titleZh: hit.title,
      summaryZh: hit.summary,
      categoryZh: categoryToZh(skill.category || hit.category)
    }
  }
  const readable = skill.name
    .split(/[-_]+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
  return {
    titleZh: readable || skill.name,
    summaryZh: skill.description?.trim() || '自定义网关技能',
    categoryZh: categoryToZh(skill.category || 'custom')
  }
}

const WEEKDAY_ZH: Record<number, string> = {
  0: '日',
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
  7: '日'
}

function formatWeekdaysZh(days: number[]): string {
  const norm = Array.from(new Set(days.map(d => (d === 0 ? 7 : d)).filter(d => d >= 1 && d <= 7))).sort((a, b) => a - b)
  if (norm.length === 0 || norm.length === 7) return '每天'
  if (norm.join(',') === '1,2,3,4,5') return '每周一至周五'
  if (norm.join(',') === '6,7') return '每周末'
  return '每周' + norm.map(d => WEEKDAY_ZH[d]).join('、')
}

function parseCronDays(field: string): number[] | null {
  const f = field.trim()
  if (f === '*') return [1, 2, 3, 4, 5, 6, 7]
  const out: number[] = []
  for (const part of f.split(',')) {
    const p = part.trim()
    if (p.includes('-')) {
      const [aStr, bStr] = p.split('-', 2)
      const a = Number(aStr)
      const b = Number(bStr)
      if (!Number.isInteger(a) || !Number.isInteger(b) || a > b) return null
      for (let i = a; i <= b; i++) out.push(i)
    } else if (/^\d+$/.test(p)) {
      out.push(Number(p))
    } else {
      return null
    }
  }
  return out.length > 0 ? out : null
}

/** Ported from Android Hub workspace_display.py: converts cron/interval strings to natural Chinese. */
export function formatScheduleZh(expr?: string | null): string {
  const s = (expr ?? '').trim()
  if (!s) return '未设置频率'
  const low = s.toLowerCase()

  const minMatch = low.match(/^every\s+(\d+)\s*m$/)
  if (minMatch) return `每 ${minMatch[1]} 分钟`

  const hrMatch = low.match(/^every\s+(\d+)\s*h$/)
  if (hrMatch) return `每 ${hrMatch[1]} 小时`

  const dailyMatch = low.match(/^daily\s+(\d{1,2}):(\d{2})$/)
  if (dailyMatch) return `每天 ${dailyMatch[1].padStart(2, '0')}:${dailyMatch[2]}`

  const weeklyMatch = low.match(/^weekly\s+([0-7,-]+)\s+(\d{1,2}):(\d{2})$/)
  if (weeklyMatch) {
    const days = parseCronDays(weeklyMatch[1])
    if (days) return `${formatWeekdaysZh(days)} ${weeklyMatch[2].padStart(2, '0')}:${weeklyMatch[3]}`
  }

  const parts = s.split(/\s+/)
  if (parts.length === 5 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1]) && parts[2] === '*' && parts[3] === '*') {
    const mm = Number(parts[0])
    const hh = Number(parts[1])
    const days = parseCronDays(parts[4])
    if (mm >= 0 && mm <= 59 && hh >= 0 && hh <= 23 && days) {
      return `${formatWeekdaysZh(days)} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
    }
  }

  return s
}
