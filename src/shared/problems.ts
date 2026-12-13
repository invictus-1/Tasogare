/** An entry of the problem log as the page shows it. Every text in it is Tasogare's own. */
export interface ShownProblem {
  /** "2026-12-12 16:40", in local time. */
  when: string
  version: string
  place: string
  what: string
  fix: string
  code: number
  /** Empty when there is none. */
  detail: string
  spot: string
  times: number
}

export interface ProblemLog {
  app: string
  on: boolean
  /** The newest first. */
  list: ShownProblem[]
  /** Exactly what "Copy report" copies. */
  report: string
}
