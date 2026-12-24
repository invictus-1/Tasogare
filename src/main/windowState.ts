import type { BrowserWindow, Rectangle } from 'electron'

/** Where the window was when it last closed: its normal (unmaximized) bounds, and whether it was maximized. */
export interface WindowState {
  x: number
  y: number
  width: number
  height: number
  maximized: boolean
  minimized?: boolean
}

/**
 * What a start does while Tasogare is already running. A window that is there is brought forward;
 * one still being made is brought forward once it is. After you closed the last window this copy is
 * on its way out and holds the lock until it has gone, so the click would do nothing: Tasogare
 * starts again once it has gone instead, with Settings if that was asked for. Nothing else the start
 * was given is passed on. An update or a restart quits without closing the window first, so it never
 * gets here, and never has a second copy started on top of it.
 */
export function secondStart(windowOpen: boolean, closedByHand: boolean, argv: string[]): { act: 'show' | 'later' | 'again'; args: string[] } {
  if (closedByHand) return { act: 'again', args: argv.includes('--settings') ? ['--settings'] : [] }
  return { act: windowOpen ? 'show' : 'later', args: [] }
}

/**
 * A window closed within a moment of a start asking for it: on a busy PC both wait in line, and the
 * start, though it came after the click on the cross, is dealt with first. Nobody opens Tasogare and
 * closes it that fast, so it starts again instead of the click being lost.
 */
export function startCrossed(startAt: number, closedAt: number): boolean {
  return closedAt >= startAt && closedAt - startAt < 300
}

/**
 * Primary work area first. The window opens whole on the screen it was mostly on, pushed in from the
 * edge it hung over; one that was on no screen that is there now opens centred on the primary.
 */
export function placement(saved: WindowState | null, workAreas: Rectangle[], min = { width: 720, height: 480 }): Partial<Rectangle> & { maximized: boolean; minimized?: boolean } {
  const areas = workAreas.filter(a => a.width > 0 && a.height > 0)
  if (!areas.length) return { maximized: false }
  const valid = saved && [saved.x, saved.y, saved.width, saved.height].every(Number.isFinite) && saved.width > 0 && saved.height > 0 ? saved : null
  const shared = (a: Rectangle): number =>
    valid ? Math.max(0, Math.min(valid.x + valid.width, a.x + a.width) - Math.max(valid.x, a.x)) * Math.max(0, Math.min(valid.y + valid.height, a.y + a.height) - Math.max(valid.y, a.y)) : 0
  const most = areas.reduce((best, a) => (shared(a) > shared(best) ? a : best))
  const target = shared(most) > 0 ? most : undefined
  const area = target || areas[0]
  const width = Math.round(Math.min(area.width, Math.max(min.width, valid?.width ?? 1280)))
  const height = Math.round(Math.min(area.height, Math.max(min.height, valid?.height ?? 820)))
  return {
    x: Math.round(target && valid ? Math.max(area.x, Math.min(valid.x, area.x + area.width - width)) : area.x + (area.width - width) / 2),
    y: Math.round(target && valid ? Math.max(area.y, Math.min(valid.y, area.y + area.height - height)) : area.y + (area.height - height) / 2),
    width, height, maximized: valid?.maximized === true, minimized: valid?.minimized === true
  }
}

/** Saves the window's state as it's moved, resized, maximized or closed (moves are settled for half a second first). */
export function trackWindow(win: BrowserWindow, save: (state: WindowState) => void): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let maximized = win.isMaximized()
  const now = (): void => {
    clearTimeout(timer)
    if (win.isDestroyed() || win.isFullScreen()) return
    const minimized = win.isMinimized()
    if (!minimized) maximized = win.isMaximized()
    try {
      save({ ...win.getNormalBounds(), maximized, minimized })
    } catch {
      // Where the window was is worth nothing beside closing it: a full disk must not keep it open.
    }
  }
  const soon = (): void => {
    clearTimeout(timer)
    timer = setTimeout(now, 500)
  }
  win.on('resize', soon)
  win.on('move', soon)
  win.on('maximize', now)
  win.on('unmaximize', now)
  win.on('minimize', now)
  win.on('restore', soon)
  win.on('close', now)
}
