import { useEffect, useLayoutEffect, useRef, useState } from 'react'

interface TipState {
  text: string
  rect: DOMRect
}

/**
 * Global fixed-position tooltip overlay triggered by `data-tooltip="..."`.
 * Avoids WebView2's slow native `title` delay and never clips inside overflow-y containers.
 */
export function GlobalTooltip() {
  const [tip, setTip] = useState<TipState | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number; placement: 'top' | 'bottom' }>({
    left: -9999,
    top: -9999,
    placement: 'top'
  })
  const tipRef = useRef<HTMLDivElement | null>(null)
  const activeElRef = useRef<HTMLElement | null>(null)
  const timerRef = useRef<number | null>(null)
  const visibleRef = useRef(false)

  useEffect(() => {
    visibleRef.current = tip !== null
  }, [tip])

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }

    const hide = () => {
      clearTimer()
      activeElRef.current = null
      setTip(null)
    }

    const scheduleShow = (el: HTMLElement) => {
      const text = el.getAttribute('data-tooltip')?.trim()
      if (!text) {
        hide()
        return
      }
      if (activeElRef.current === el && visibleRef.current) return
      clearTimer()
      activeElRef.current = el
      const delay = visibleRef.current ? 40 : 150
      timerRef.current = window.setTimeout(() => {
        if (!el.isConnected) return
        const latest = el.getAttribute('data-tooltip')?.trim()
        if (!latest) return
        setTip({ text: latest, rect: el.getBoundingClientRect() })
      }, delay)
    }

    const findTooltipHost = (target: EventTarget | null): HTMLElement | null => {
      if (!(target instanceof Element)) return null
      return target.closest<HTMLElement>('[data-tooltip]')
    }

    const onPointerOver = (e: PointerEvent) => {
      const host = findTooltipHost(e.target)
      if (!host) {
        if (activeElRef.current) hide()
        return
      }
      scheduleShow(host)
    }

    const onPointerOut = (e: PointerEvent) => {
      const current = activeElRef.current
      if (!current) return
      const next = findTooltipHost(e.relatedTarget)
      if (next === current) return
      if (!next) hide()
    }

    const onFocusIn = (e: FocusEvent) => {
      const host = findTooltipHost(e.target)
      if (host) scheduleShow(host)
    }

    const onFocusOut = () => hide()
    const onPointerDown = () => hide()
    const onScroll = () => {
      if (visibleRef.current || timerRef.current !== null) hide()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide()
    }

    document.addEventListener('pointerover', onPointerOver, true)
    document.addEventListener('pointerout', onPointerOut, true)
    document.addEventListener('focusin', onFocusIn, true)
    document.addEventListener('focusout', onFocusOut, true)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('blur', hide)

    return () => {
      clearTimer()
      document.removeEventListener('pointerover', onPointerOver, true)
      document.removeEventListener('pointerout', onPointerOut, true)
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('focusout', onFocusOut, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('blur', hide)
    }
  }, [])

  useLayoutEffect(() => {
    if (!tip || !tipRef.current) return
    const pad = 8
    const gap = 8
    const tipRect = tipRef.current.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight

    let left = tip.rect.left + tip.rect.width / 2 - tipRect.width / 2
    left = Math.max(pad, Math.min(vw - tipRect.width - pad, left))

    let placement: 'top' | 'bottom' = 'top'
    let top = tip.rect.top - tipRect.height - gap
    if (top < pad) {
      placement = 'bottom'
      top = Math.min(vh - tipRect.height - pad, tip.rect.bottom + gap)
    }

    setPos({ left: Math.round(left), top: Math.round(top), placement })
  }, [tip])

  if (!tip) return null

  return (
    <div
      ref={tipRef}
      className={`floating-tooltip floating-tooltip-${pos.placement}`}
      style={{ left: pos.left, top: pos.top }}
      role="tooltip"
    >
      {tip.text}
    </div>
  )
}
