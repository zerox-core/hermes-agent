import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { DualEndStatus } from '../api/dual-end'

import { DualEndReadOnlyBanner, DualEndSwitch } from './dual-end-switch'

afterEach(() => {
  cleanup()
})

function status(overrides: Partial<DualEndStatus> = {}): DualEndStatus {
  return {
    thread_id: 'main',
    mode: 'cloud',
    default_mode: 'cloud',
    held_by_me: true,
    holder_device_id: 'device-a',
    lease: { lease_id: 'lease-1', version: 2, expires_at: 1800, holder_device_id: 'device-a', held_by_me: true },
    online: true,
    read_only: false,
    handover_requested_by: null,
    outgoing_handover_request: false,
    queued_count: 0,
    in_flight_paused: false,
    last_error: null,
    ...overrides
  }
}

function props(overrides: Partial<DualEndStatus> = {}) {
  return {
    status: status(overrides),
    onSwitchToCloud: vi.fn(),
    onSwitchToLocal: vi.fn(),
    onRequestHandover: vi.fn(),
    onAcceptHandover: vi.fn(),
    onDismissHandoverRequest: vi.fn()
  }
}

describe('DualEndSwitch', () => {
  it('shows local pressed in local mode and calls back on switch to cloud', () => {
    const callbacks = props({ mode: 'local', held_by_me: false })

    render(<DualEndSwitch {...callbacks} />)

    expect(screen.getByLabelText('切换到本地端').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByLabelText('切换到云端').getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(screen.getByLabelText('切换到云端'))

    expect(callbacks.onSwitchToCloud).toHaveBeenCalledTimes(1)
  })

  it('shows the queued count and the offline badge', () => {
    render(<DualEndSwitch {...props({ online: false, queued_count: 3 })} />)

    expect(screen.getByLabelText('离线队列 3 条待发送').textContent ?? '').toContain('待发 3')
    expect(screen.getByLabelText('与 Hub 断开连接')).toBeDefined()
  })

  it('renders nothing extra for the banner while holding the lease', () => {
    const { container } = render(<DualEndReadOnlyBanner {...props()} />)

    expect(container.firstChild).toBeNull()
  })
})

describe('DualEndReadOnlyBanner', () => {
  it('shows the read-only banner with a request-handover entry when held by another end', () => {
    const callbacks = props({ held_by_me: false, read_only: true, holder_device_id: 'device-b' })

    render(<DualEndReadOnlyBanner {...callbacks} />)

    expect(screen.getByLabelText('当前会话为只读').textContent ?? '').toContain('device-b')
    expect(screen.getByLabelText('请求交接')).toBeDefined()

    fireEvent.click(screen.getByLabelText('请求交接'))

    expect(callbacks.onRequestHandover).toHaveBeenCalledTimes(1)
  })

  it('shows the waiting state after a handover request was sent', () => {
    render(<DualEndReadOnlyBanner {...props({ held_by_me: false, read_only: true, outgoing_handover_request: true })} />)

    expect(screen.getByLabelText('当前会话为只读').textContent ?? '').toContain('已请求交接')
    expect(screen.queryByLabelText('请求交接')).toBeNull()
  })

  it('shows accept/dismiss to the holder when another end requests handover', () => {
    const callbacks = props({ handover_requested_by: 'desktop:device-b' })

    render(<DualEndReadOnlyBanner {...callbacks} />)

    expect(screen.getByLabelText('另一端请求交接').textContent ?? '').toContain('desktop:device-b')

    fireEvent.click(screen.getByLabelText('交接会话给对方'))

    expect(callbacks.onAcceptHandover).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByLabelText('忽略交接请求'))

    expect(callbacks.onDismissHandoverRequest).toHaveBeenCalledTimes(1)
  })

  it('disables request-handover while offline (the request cannot reach the Hub)', () => {
    render(
      <DualEndReadOnlyBanner
        {...props({ held_by_me: false, read_only: true, online: false, holder_device_id: 'device-b' })}
      />
    )

    expect((screen.getByLabelText('请求交接') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByLabelText('当前会话为只读').textContent ?? '').toContain('离线队列')
  })

  it('renders nothing in local mode', () => {
    const { container } = render(<DualEndReadOnlyBanner {...props({ mode: 'local', held_by_me: false })} />)

    expect(container.firstChild).toBeNull()
  })
})
