export interface Entry {
  id: string
  text: string
  due: string
  doneOn: string | null
}

export interface Daybook {
  version: number
  items: Entry[]
}

export function localDay(date: Date, shift = 0) {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate() + shift, 12)
  return [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-')
}

export function visibleEntries(entries: Entry[], day: string, tab: 'today' | 'later' | 'done') {
  if (tab === 'done') return entries.filter(e => e.doneOn).sort((a, b) => b.doneOn!.localeCompare(a.doneOn!))
  return entries.filter(e => !e.doneOn && (tab === 'today' ? e.due <= day : e.due > day))
    .sort((a, b) => a.due.localeCompare(b.due))
}
