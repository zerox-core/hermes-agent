import { describe, expect, it } from 'vitest'

import {
  HubConfigAuthError,
  HubConfigConflictError,
  HubConfigError,
  HubConfigValidationError
} from './hub-config-sync'
import {
  classifyHubConfigWriteError,
  enqueueHubPendingWrite,
  hubPendingTaskId,
  readHubPendingWrites,
  removeHubPendingWrite,
  replayHubPendingWrites,
  writeHubPendingWrites,
  type HubPendingWrite
} from './hub-config-pending-queue'

function write(overrides: Partial<HubPendingWrite> = {}): HubPendingWrite {
  return {
    taskId: 'global:model.name',
    key: 'model.name',
    value: 'hermes-large',
    scope: 'global',
    baseVersion: 3,
    retryCount: 0,
    status: 'pending',
    lastError: null,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

describe('hubPendingTaskId', () => {
  it('dedups by scope + key: the same key in global and channel are different tasks', () => {
    expect(hubPendingTaskId('global', 'model.name')).toBe('global:model.name')
    expect(hubPendingTaskId('channel', 'model.name')).toBe('channel:model.name')
    expect(hubPendingTaskId('global', 'model.name')).not.toBe(hubPendingTaskId('channel', 'model.name'))
  })
})

describe('classifyHubConfigWriteError', () => {
  it('never queues 409 conflicts (the server already has a newer value)', () => {
    expect(
      classifyHubConfigWriteError(
        new HubConfigConflictError({
          error: 'version_conflict',
          key: 'model.name',
          server_value: 'other',
          server_version: 9,
          updated_at: 1700,
          updated_by: 'web:zhuxice'
        })
      )
    ).toBe('conflict')
  })

  it('never queues Hub rejections: 400 validation, 401 auth, other HTTP statuses', () => {
    expect(classifyHubConfigWriteError(new HubConfigValidationError('bad value'))).toBe('rejected')
    expect(classifyHubConfigWriteError(new HubConfigAuthError())).toBe('rejected')
    expect(classifyHubConfigWriteError(new HubConfigError('Hub request failed (400)', 400))).toBe('rejected')
    expect(classifyHubConfigWriteError(new HubConfigError('Hub request failed (500)', 500))).toBe('rejected')
  })

  it('queues transport failures only: a fetch throw is network, an HTTP error is not', () => {
    expect(classifyHubConfigWriteError(new TypeError('fetch failed'))).toBe('network')
    expect(classifyHubConfigWriteError(new Error('connect ECONNREFUSED 127.0.0.1:8800'))).toBe('network')
    expect(classifyHubConfigWriteError(new HubConfigError('fetch failed', 0))).toBe('network')
  })

  it('does not queue an unknown error it cannot classify', () => {
    expect(classifyHubConfigWriteError(new Error('something odd happened'))).toBe('rejected')
  })
})

describe('enqueueHubPendingWrite', () => {
  it('replaces the same task_id (new value wins, earliest createdAt kept, back to pending)', () => {
    const first = enqueueHubPendingWrite([], {
      key: 'model.name',
      value: 'v1',
      scope: 'global',
      baseVersion: 1,
      lastError: 'fetch failed',
      createdAt: 1000
    })
    const second = enqueueHubPendingWrite(first, {
      key: 'model.name',
      value: 'v2',
      scope: 'global',
      baseVersion: 2,
      lastError: 'fetch failed',
      createdAt: 2000
    })

    expect(second).toHaveLength(1)
    expect(second[0]?.taskId).toBe('global:model.name')
    expect(second[0]?.value).toBe('v2')
    expect(second[0]?.createdAt).toBe(1000)
    expect(second[0]?.status).toBe('pending')
  })

  it('keeps global and channel writes for the same key as separate tasks', () => {
    const queued = enqueueHubPendingWrite(
      enqueueHubPendingWrite([], { key: 'model.name', value: 'v1', scope: 'global', baseVersion: 1, createdAt: 1000 }),
      { key: 'model.name', value: 'v2', scope: 'channel', baseVersion: 0, createdAt: 2000 }
    )

    expect(queued).toHaveLength(2)
    expect(queued.map(entry => entry.taskId)).toEqual(['global:model.name', 'channel:model.name'])
  })

  it('refuses secret keys outright', () => {
    expect(() =>
      enqueueHubPendingWrite([], { key: 'secret.openai.api_key', value: 'sk-x', scope: 'global', baseVersion: null })
    ).toThrow(/secret keys are never queued/)
  })
})

describe('queue file IO', () => {
  it('round-trips through JSON and drops secret rows from a corrupt file', () => {
    let stored: string | null = null
    const io = {
      readText: () => stored,
      writeText: (text: string) => {
        stored = text
      }
    }

    writeHubPendingWrites(io, [write()])
    expect(readHubPendingWrites(io)).toHaveLength(1)
    expect(readHubPendingWrites(io)[0]?.key).toBe('model.name')

    stored = '{"version":1,"writes":[{"taskId":"global:secret.x.api_key","key":"secret.x.api_key","scope":"global","createdAt":1}]}'
    expect(readHubPendingWrites(io)).toEqual([])

    stored = 'not json at all'
    expect(readHubPendingWrites(io)).toEqual([])
  })

  it('removeHubPendingWrite drops exactly one task', () => {
    const queued = [write(), write({ taskId: 'channel:model.name', scope: 'channel', createdAt: 2000 })]

    expect(removeHubPendingWrite(queued, 'global:model.name')).toHaveLength(1)
    expect(removeHubPendingWrite(queued, 'global:model.name')[0]?.taskId).toBe('channel:model.name')
  })
})

describe('replayHubPendingWrites', () => {
  it('replays in createdAt order and deletes rows that succeed', async () => {
    const seen: string[] = []
    const writes = [
      write({ taskId: 'global:model.name', createdAt: 2000 }),
      write({ taskId: 'global:generation.temperature', key: 'generation.temperature', value: 0.7, createdAt: 1000 })
    ]

    const { result, writes: remaining } = await replayHubPendingWrites(writes, async entry => {
      seen.push(entry.taskId)
    })

    expect(seen).toEqual(['global:generation.temperature', 'global:model.name'])
    expect(result).toMatchObject({ replayed: 2, conflicted: 0, failed: 0, remaining: 0, stoppedOnNetwork: false })
    expect(remaining).toEqual([])
  })

  it('marks 409 as conflict and keeps going; a network failure stops the replay', async () => {
    const conflict = new HubConfigConflictError({
      error: 'version_conflict',
      key: 'model.name',
      server_value: 'other',
      server_version: 9,
      updated_at: 1700,
      updated_by: 'web:zhuxice'
    })
    const writes = [
      write({ taskId: 'global:model.name', createdAt: 1000 }),
      write({ taskId: 'global:generation.temperature', key: 'generation.temperature', value: 0.7, createdAt: 2000 }),
      write({ taskId: 'global:runtime.default_mode', key: 'runtime.default_mode', value: 'cloud', createdAt: 3000 })
    ]
    let calls = 0

    const { result, writes: remaining } = await replayHubPendingWrites(writes, async entry => {
      calls += 1

      if (entry.key === 'model.name') {
        throw conflict
      }

      if (entry.key === 'generation.temperature') {
        throw new TypeError('fetch failed')
      }
    })

    expect(calls).toBe(2)
    expect(result).toMatchObject({ replayed: 0, conflicted: 1, failed: 0, remaining: 3, stoppedOnNetwork: true })
    expect(remaining.find(entry => entry.taskId === 'global:model.name')?.status).toBe('conflict')
    // The network failure stopped the replay: the third row was never attempted.
    expect(remaining.find(entry => entry.taskId === 'global:runtime.default_mode')?.status).toBe('pending')
  })

  it('marks Hub rejections as failed and continues; conflict rows are never retried', async () => {
    const writes = [
      write({ taskId: 'global:model.name', status: 'conflict', createdAt: 1000 }),
      write({ taskId: 'global:generation.temperature', key: 'generation.temperature', value: 9, createdAt: 2000 })
    ]
    const seen: string[] = []

    const { result, writes: remaining } = await replayHubPendingWrites(writes, async entry => {
      seen.push(entry.taskId)
      throw new HubConfigError('Hub request failed (400)', 400)
    })

    expect(seen).toEqual(['global:generation.temperature'])
    expect(result).toMatchObject({ replayed: 0, conflicted: 0, failed: 1, remaining: 2, stoppedOnNetwork: false })
    expect(remaining.find(entry => entry.taskId === 'global:generation.temperature')?.status).toBe('failed')
    expect(remaining.find(entry => entry.taskId === 'global:model.name')?.status).toBe('conflict')
  })
})
