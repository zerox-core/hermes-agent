import { describe, expect, it } from 'vitest'

import { DualEndQueue, readDualEndQueue, writeDualEndQueue, type DualEndQueueIo } from './dual-end-queue'

function memoryIo(initial = '[]'): { io: DualEndQueueIo; read: () => string | null } {
  let text: string | null = initial

  return {
    io: {
      readText: () => text,
      writeText: next => {
        text = next
      }
    },
    read: () => text
  }
}

function entry(taskId: string, content = 'hello'): Parameters<DualEndQueue['enqueue']>[0] {
  return { task_id: taskId, thread_id: 'main', kind: 'chat', payload: { content }, base_revision: 1 }
}

describe('DualEndQueue', () => {
  it('enqueues in FIFO order and persists', () => {
    const { io, read } = memoryIo()
    const queue = new DualEndQueue(io)

    queue.enqueue(entry('task-1'))
    queue.enqueue(entry('task-2', 'second'))

    expect(queue.size).toBe(2)
    expect(queue.list().map(item => item.task_id)).toEqual(['task-1', 'task-2'])
    expect(JSON.parse(read()!).map((item: { task_id: string }) => item.task_id)).toEqual(['task-1', 'task-2'])
  })

  it('deduplicates by task_id: the first entry wins, order unchanged', () => {
    const { io } = memoryIo()
    const queue = new DualEndQueue(io)

    const first = queue.enqueue(entry('task-1', 'first'))
    const second = queue.enqueue(entry('task-1', 'second'))

    expect(first.deduplicated).toBe(false)
    expect(second.deduplicated).toBe(true)
    expect(second.entry.payload.content).toBe('first')
    expect(queue.size).toBe(1)
  })

  it('replays in order and acks each success', async () => {
    const { io } = memoryIo()
    const queue = new DualEndQueue(io)

    queue.enqueue(entry('task-1'))
    queue.enqueue(entry('task-2'))

    const sent: string[] = []
    const result = await queue.replay(async item => {
      sent.push(item.task_id)
    })

    expect(sent).toEqual(['task-1', 'task-2'])
    expect(result).toEqual({ replayed: ['task-1', 'task-2'], blocked: null, remaining: 0 })
    expect(queue.size).toBe(0)
  })

  it('stops on 409 conflict and keeps the remaining entries', async () => {
    const { io } = memoryIo()
    const queue = new DualEndQueue(io)

    queue.enqueue(entry('task-1'))
    queue.enqueue(entry('task-2'))
    queue.enqueue(entry('task-3'))

    const sent: string[] = []
    const result = await queue.replay(async item => {
      if (item.task_id === 'task-2') {
        throw Object.assign(new Error('version conflict'), { statusCode: 409 })
      }

      sent.push(item.task_id)
    })

    expect(sent).toEqual(['task-1'])
    expect(result.blocked?.reason).toBe('conflict')
    expect(result.blocked?.task_id).toBe('task-2')
    expect(result.remaining).toBe(2)
    expect(queue.list().map(item => item.task_id)).toEqual(['task-2', 'task-3'])
    expect(queue.list()[0].attempts).toBe(1)
  })

  it('stops on 403 (not holder) and on offline, without dropping entries', async () => {
    const { io } = memoryIo()
    const queue = new DualEndQueue(io)

    queue.enqueue(entry('task-1'))

    const forbidden = await queue.replay(async () => {
      throw Object.assign(new Error('not the lease holder'), { statusCode: 403 })
    })

    expect(forbidden.blocked?.reason).toBe('forbidden')
    expect(queue.size).toBe(1)

    const offline = await queue.replay(async () => {
      throw new TypeError('fetch failed')
    })

    expect(offline.blocked?.reason).toBe('offline')
    expect(queue.size).toBe(1)
  })

  it('treats a corrupt queue file as empty and rebuilds on next enqueue', () => {
    const { io } = memoryIo('not-json{')
    const queue = new DualEndQueue(io)

    expect(queue.size).toBe(0)

    queue.enqueue(entry('task-1'))

    expect(queue.size).toBe(1)
  })

  it('read/write helpers round-trip and drop malformed rows', () => {
    const { io } = memoryIo()

    writeDualEndQueue(io, [
      { task_id: 'ok', thread_id: 'main', kind: 'chat', payload: { content: 'x' }, base_revision: null, enqueued_at: 1, attempts: 0, last_error: null },
      { task_id: 42, thread_id: 'main' } as never
    ])

    expect(readDualEndQueue(io).map(item => item.task_id)).toEqual(['ok'])
  })
})
