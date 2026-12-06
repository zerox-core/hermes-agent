import { appendFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'

import { formatDesktopLogLine, formatLogStamp } from './desktop-log-line'

export function appendStartupLog(logPath: string, message: string): void {
  try {
    mkdirSync(path.dirname(logPath), { recursive: true })
    const stamp = formatLogStamp(new Date())
    const lines = message.split(/\r?\n/).map(line => formatDesktopLogLine(line, stamp))
    appendFileSync(logPath, `${lines.join('\n')}\n`, 'utf8')
  } catch (error) {
    console.error(`[hermes] could not write startup log: ${String(error)}`)
  }
}
