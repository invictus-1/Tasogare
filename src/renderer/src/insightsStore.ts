import { create } from 'zustand'
import { useStore } from './store'
import { achievementName, type AiState, type InsightsSummary, type TrackedCharacter } from '@shared/insights'
import { date, tn } from '@/words'

export type InsightsPage = 'dashboard' | 'heatmap' | 'trends' | 'records' | 'words' | 'characters' | 'story' | 'focus' | 'insights' | 'achievements' | 'reports'

interface InsightsState {
  summary: InsightsSummary | null
  page: InsightsPage
  progress: { done: number; total: number } | null
  /** Achievements unlocked since the last look, for one quiet notice. */
  unlocked: string[]
  /** The AI pages: chosen model, saved results, and a run in progress. */
  ai: AiState | null
  /** The year Wrapped is open for (December's), whether its banner was put away, and the year showing. */
  wrappedYear: number | null
  wrappedBannerHidden: boolean
  wrappedShowing: number | null
  showWrapped(year: number | null): void
  hideWrappedBanner(): void
  init(): Promise<void>
  setPage(page: InsightsPage): void
  rescan(): Promise<void>
  setCharacters(list: TrackedCharacter[]): Promise<void>
  dismissUnlocked(): void
  /** Count a held jump in words as written, or let it go. */
  /** Takes a large addition back off its day, with an undo. */
  removeAddition(id: string): Promise<void>
}

const api = window.twilight
let started = false

export const useInsights = create<InsightsState>((set, get) => ({
  summary: null,
  page: 'dashboard',
  progress: null,
  unlocked: [],
  ai: null,
  wrappedYear: null,
  wrappedBannerHidden: false,
  wrappedShowing: null,
  showWrapped: (year) => set({ wrappedShowing: year }),
  hideWrappedBanner() {
    const year = get().wrappedYear
    if (year) void api.hideWrappedBanner(year).then((o) => set({ wrappedBannerHidden: o.bannerHidden }))
  },

  async init() {
    if (started) return
    started = true
    api.onInsights((event) => {
      if (event.kind === 'progress') set({ progress: event.done < event.total ? { done: event.done, total: event.total } : null })
      else if (event.kind === 'unlocked') set({ unlocked: [...get().unlocked, ...event.names.map(achievementName)] })
      else if (event.kind === 'ai') set({ ai: event.state })
      else if (event.kind === 'aiRunning') {
        const ai = get().ai
        if (ai) set({ ai: { ...ai, running: event.running } })
      } else if (event.kind === 'aiConfig') {
        const ai = get().ai
        if (ai) set({ ai: { ...ai, config: event.config } })
      }
      else void api.getInsights().then((summary) => set({ summary, progress: summary.scanning ? get().progress : null }))
    })
    const [summary, ai, wrapped] = await Promise.all([api.getInsights(), api.getAiState(), api.getWrappedOpen()])
    set({ summary, ai, wrappedYear: wrapped.year, wrappedBannerHidden: wrapped.bannerHidden })
  },

  setPage: (page) => set({ page }),

  async rescan() {
    const current = get().summary
    if (current) set({ summary: { ...current, scanning: true } })
    set({ summary: await api.rescanInsights(), progress: null })
  },

  async setCharacters(list) {
    set({ summary: await api.setCharacters(list) })
  },

  dismissUnlocked: () => set({ unlocked: [] }),
  async removeAddition(id) {
    const gone = get().summary?.additions.find((a) => a.id === id)
    set({ summary: await api.removeWordAddition(id) })
    if (!gone) return
    const day = date(gone.at, { month: 'short', day: 'numeric' })
    useStore.getState().offerUndo(tn('{n} words taken off {day}', gone.words, { one: '{n} word taken off {day}', day }), async () => set({ summary: await api.restoreWordAddition(id) }))
  }
}))
