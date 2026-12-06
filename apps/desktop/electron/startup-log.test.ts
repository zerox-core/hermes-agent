import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { test } from 'vitest'

import { appendStartupLog } from './startup-log'

test('startup diagnostics append synchronously without replacing the existing log', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'startup-log-'))
  const logPath = path.join(root, 'logs', 'desktop.log')

  try {
    appendStartupLog(logPath, 'first launch')
    assert.match(readFileSync(logPath, 'utf8'), /\[hermes\] first launch\n$/)
    appendStartupLog(logPath, 'lock not acquired\r\nextra detail')
    assert.match(
      readFileSync(logPath, 'utf8'),
      /\[hermes\] first launch\n[^\n]+ \[hermes\] lock not acquired\n[^\n]+ \[hermes\] extra detail\n$/
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
