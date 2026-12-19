import {
  CSSProperties,
  MutableRefObject,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  Ref,
  RefObject,
  useCallback,
  useEffect,
  useRef,
} from 'react'
import { cn } from '../utils/cn'

const MIN_THUMB_SIZE = 28
const SCROLL_IDLE_MS = 800
const DRAG_THUMB_BG = 'rgba(16, 24, 40, 0.48)'

export interface OverlayScrollAreaProps {
  children: ReactNode
  className?: string
  viewportClassName?: string
  viewportRef?: Ref<HTMLDivElement>
  style?: CSSProperties
  maxHeight?: string
  topInsetRef?: RefObject<HTMLElement | null>
}

interface AxisMetrics {
  thumbSize: number
  maxTravel: number
  maxScroll: number
}

interface DragState {
  axis: 'x' | 'y'
  pointerId: number
  startClientPos: number
  startScrollPos: number
}

export function OverlayScrollArea({
  children,
  className,
  viewportClassName,
  viewportRef: externalViewportRef,
  style,
  maxHeight,
  topInsetRef,
}: OverlayScrollAreaProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const setViewportRef = useCallback(
    (node: HTMLDivElement | null) => {
      viewportRef.current = node
      if (typeof externalViewportRef === 'function') {
        externalViewportRef(node)
      } else if (externalViewportRef && 'current' in externalViewportRef) {
        ;(externalViewportRef as MutableRefObject<HTMLDivElement | null>).current = node
      }
    },
    [externalViewportRef],
  )
  const vTrackRef = useRef<HTMLDivElement | null>(null)
  const vThumbRef = useRef<HTMLDivElement | null>(null)
  const hTrackRef = useRef<HTMLDivElement | null>(null)
  const hThumbRef = useRef<HTMLDivElement | null>(null)

  const hoveredRef = useRef(false)
  const scrollingRef = useRef(false)
  const dragStateRef = useRef<DragState | null>(null)
  const scrollTimerRef = useRef<number | null>(null)
  const rafRef = useRef<number | null>(null)
  const metricsRef = useRef<{ x: AxisMetrics; y: AxisMetrics }>({
    x: { thumbSize: 0, maxTravel: 0, maxScroll: 0 },
    y: { thumbSize: 0, maxTravel: 0, maxScroll: 0 },
  })

  const sync = useCallback(() => {
    const viewport = viewportRef.current
    const vTrack = vTrackRef.current
    const vThumb = vThumbRef.current
    const hTrack = hTrackRef.current
    const hThumb = hThumbRef.current
    if (!viewport || !vTrack || !vThumb || !hTrack || !hThumb) return

    const clientH = viewport.clientHeight
    const clientW = viewport.clientWidth
    const scrollH = viewport.scrollHeight
    const scrollW = viewport.scrollWidth

    const hasV = scrollH - clientH > 1
    const hasH = scrollW - clientW > 1

    const topInset = topInsetRef?.current?.offsetHeight ?? 0
    const vTop = topInset + 4
    const vBottom = hasH ? 10 : 4
    const hLeft = 6
    const hRight = hasV ? 12 : 6

    const hovered = hoveredRef.current
    const scrolling = scrollingRef.current
    const dragAxis = dragStateRef.current?.axis

    if (hasV) {
      const vTrackSize = Math.max(0, clientH - vTop - vBottom)
      const vMaxScroll = Math.max(1, scrollH - clientH)
      const minThumb = Math.min(vTrackSize, MIN_THUMB_SIZE)
      const thumbSize = vTrackSize > 0
        ? Math.min(vTrackSize, Math.max(minThumb, (clientH / scrollH) * vTrackSize))
        : 0
      const maxTravel = Math.max(0, vTrackSize - thumbSize)
      const offset = maxTravel > 0
        ? Math.min(maxTravel, Math.max(0, (viewport.scrollTop / vMaxScroll) * maxTravel))
        : 0

      metricsRef.current.y = { thumbSize, maxTravel, maxScroll: vMaxScroll }
      vTrack.style.display = 'flex'
      vTrack.style.top = `${vTop}px`
      vTrack.style.bottom = `${vBottom}px`
      vThumb.style.height = `${thumbSize}px`
      vThumb.style.transform = `translate3d(0, ${offset}px, 0)`

      const vActive = hovered || scrolling || dragAxis === 'y'
      vTrack.style.opacity = vActive ? '1' : '0'
      vTrack.style.pointerEvents = vActive ? 'auto' : 'none'
    } else {
      metricsRef.current.y = { thumbSize: 0, maxTravel: 0, maxScroll: 0 }
      vTrack.style.display = 'none'
      vTrack.style.opacity = '0'
      vTrack.style.pointerEvents = 'none'
    }

    if (hasH) {
      const hTrackSize = Math.max(0, clientW - hLeft - hRight)
      const hMaxScroll = Math.max(1, scrollW - clientW)
      const minThumb = Math.min(hTrackSize, MIN_THUMB_SIZE)
      const thumbSize = hTrackSize > 0
        ? Math.min(hTrackSize, Math.max(minThumb, (clientW / scrollW) * hTrackSize))
        : 0
      const maxTravel = Math.max(0, hTrackSize - thumbSize)
      const offset = maxTravel > 0
        ? Math.min(maxTravel, Math.max(0, (viewport.scrollLeft / hMaxScroll) * maxTravel))
        : 0

      metricsRef.current.x = { thumbSize, maxTravel, maxScroll: hMaxScroll }
      hTrack.style.display = 'flex'
      hTrack.style.right = `${hRight}px`
      hThumb.style.width = `${thumbSize}px`
      hThumb.style.transform = `translate3d(${offset}px, 0, 0)`

      const hActive = hovered || scrolling || dragAxis === 'x'
      hTrack.style.opacity = hActive ? '1' : '0.5'
      hTrack.style.pointerEvents = 'auto'
    } else {
      metricsRef.current.x = { thumbSize: 0, maxTravel: 0, maxScroll: 0 }
      hTrack.style.display = 'none'
      hTrack.style.opacity = '0'
      hTrack.style.pointerEvents = 'none'
    }
  }, [topInsetRef])

  const scheduleSync = useCallback(() => {
    if (rafRef.current !== null) return
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null
      sync()
    })
  }, [sync])

  const handleScroll = useCallback(() => {
    scrollingRef.current = true
    if (scrollTimerRef.current !== null) {
      window.clearTimeout(scrollTimerRef.current)
    }
    scrollTimerRef.current = window.setTimeout(() => {
      scrollTimerRef.current = null
      scrollingRef.current = false
      scheduleSync()
    }, SCROLL_IDLE_MS)
    scheduleSync()
  }, [scheduleSync])

  const handlePointerEnter = useCallback(() => {
    hoveredRef.current = true
    scheduleSync()
  }, [scheduleSync])

  const handlePointerLeave = useCallback(() => {
    hoveredRef.current = false
    scheduleSync()
  }, [scheduleSync])

  const handleTrackPointerDown = useCallback((axis: 'x' | 'y', event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return
    const viewport = viewportRef.current
    if (!viewport) return
    event.preventDefault()

    const axisMetrics = metricsRef.current[axis]
    if (axisMetrics.maxScroll <= 0 || axisMetrics.maxTravel <= 0) return

    const rect = event.currentTarget.getBoundingClientRect()
    const clickPos = axis === 'y' ? event.clientY - rect.top : event.clientX - rect.left
    const ratio = Math.min(1, Math.max(0, (clickPos - axisMetrics.thumbSize / 2) / axisMetrics.maxTravel))
    if (axis === 'y') {
      viewport.scrollTop = ratio * axisMetrics.maxScroll
    } else {
      viewport.scrollLeft = ratio * axisMetrics.maxScroll
    }
    handleScroll()
  }, [handleScroll])

  const handleThumbPointerDown = useCallback((axis: 'x' | 'y', event: ReactPointerEvent<HTMLDivElement>) => {
    const viewport = viewportRef.current
    if (!viewport) return
    event.preventDefault()
    event.stopPropagation()

    dragStateRef.current = {
      axis,
      pointerId: event.pointerId,
      startClientPos: axis === 'y' ? event.clientY : event.clientX,
      startScrollPos: axis === 'y' ? viewport.scrollTop : viewport.scrollLeft,
    }
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    if (axis === 'y') {
      event.currentTarget.style.width = '6px'
    } else {
      event.currentTarget.style.height = '6px'
    }
    event.currentTarget.style.backgroundColor = DRAG_THUMB_BG
    scheduleSync()
  }, [scheduleSync])

  const handleThumbPointerMove = useCallback((axis: 'x' | 'y', event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current
    const viewport = viewportRef.current
    if (!drag || !viewport || drag.axis !== axis || drag.pointerId !== event.pointerId) return

    const axisMetrics = metricsRef.current[axis]
    if (axisMetrics.maxTravel <= 0 || axisMetrics.maxScroll <= 0) return

    const delta = (axis === 'y' ? event.clientY : event.clientX) - drag.startClientPos
    const scrollDelta = (delta / axisMetrics.maxTravel) * axisMetrics.maxScroll
    if (axis === 'y') {
      viewport.scrollTop = Math.min(axisMetrics.maxScroll, Math.max(0, drag.startScrollPos + scrollDelta))
    } else {
      viewport.scrollLeft = Math.min(axisMetrics.maxScroll, Math.max(0, drag.startScrollPos + scrollDelta))
    }
    scheduleSync()
  }, [scheduleSync])

  const handleThumbPointerEnd = useCallback((axis: 'x' | 'y', event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current
    if (!drag || drag.axis !== axis || drag.pointerId !== event.pointerId) return
    dragStateRef.current = null
    if (axis === 'y') {
      event.currentTarget.style.width = ''
    } else {
      event.currentTarget.style.height = ''
    }
    event.currentTarget.style.backgroundColor = ''
    if (
      typeof event.currentTarget.hasPointerCapture === 'function'
      && event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    scheduleSync()
  }, [scheduleSync])

  useEffect(() => {
    scheduleSync()
    const viewport = viewportRef.current
    if (!viewport || typeof ResizeObserver === 'undefined') return

    const observer = new ResizeObserver(() => {
      scheduleSync()
    })
    observer.observe(viewport)
    if (viewport.firstElementChild) {
      observer.observe(viewport.firstElementChild)
    }
    if (topInsetRef?.current) {
      observer.observe(topInsetRef.current)
    }
    return () => {
      observer.disconnect()
    }
  }, [children, topInsetRef, scheduleSync])

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current)
      }
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current)
      }
    }
  }, [])

  return (
    <div
      className={cn('relative flex min-h-0 min-w-0 flex-col', className)}
      style={{ ...style, maxHeight }}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
    >
      <div
        ref={setViewportRef}
        onScroll={handleScroll}
        className={cn('scrollbar-none min-h-0 min-w-0 flex-auto overflow-auto', viewportClassName)}
        style={maxHeight ? { maxHeight } : undefined}
      >
        {children}
      </div>

      {/* 垂直悬浮滚动条 */}
      <div
        ref={vTrackRef}
        aria-hidden="true"
        onPointerDown={(event) => handleTrackPointerDown('y', event)}
        className="pointer-events-none absolute right-[1px] z-20 flex w-[10px] select-none items-start justify-center transition-opacity duration-150"
        style={{ display: 'none', top: 4, bottom: 4, opacity: 0 }}
      >
        <div
          ref={vThumbRef}
          onPointerDown={(event) => handleThumbPointerDown('y', event)}
          onPointerMove={(event) => handleThumbPointerMove('y', event)}
          onPointerUp={(event) => handleThumbPointerEnd('y', event)}
          onPointerCancel={(event) => handleThumbPointerEnd('y', event)}
          className="w-[5px] cursor-default rounded-full bg-[#101828]/20 transition-[width,background-color] duration-150 hover:w-[6px] hover:bg-[#101828]/35"
        />
      </div>

      {/* 水平悬浮滚动条 */}
      <div
        ref={hTrackRef}
        aria-hidden="true"
        onPointerDown={(event) => handleTrackPointerDown('x', event)}
        className="pointer-events-none absolute bottom-[1px] left-[6px] z-20 flex h-[10px] select-none items-center transition-opacity duration-150"
        style={{ display: 'none', right: 6, opacity: 0 }}
      >
        <div
          ref={hThumbRef}
          onPointerDown={(event) => handleThumbPointerDown('x', event)}
          onPointerMove={(event) => handleThumbPointerMove('x', event)}
          onPointerUp={(event) => handleThumbPointerEnd('x', event)}
          onPointerCancel={(event) => handleThumbPointerEnd('x', event)}
          className="h-[5px] cursor-default rounded-full bg-[#101828]/20 transition-[height,background-color] duration-150 hover:h-[6px] hover:bg-[#101828]/35"
        />
      </div>
    </div>
  )
}
