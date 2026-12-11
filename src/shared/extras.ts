import type { StoryRunner } from './story'

// What a coding session on Claude Code or OpenCode can have besides its own tools: skills, helpers,
// MCP servers, hooks and plugins, found in the project, in your user folder or in Tasogare's
// Settings. Each is off in a folder until you have looked at it there and turned it on.

export type ExtraKind = 'skill' | 'helper' | 'server' | 'hooks' | 'plugin'

export interface ExtraView {
  id: string
  kind: ExtraKind
  name: string
  description: string
  /** Where it comes from, in words. */
  from: string
  /** "changed" was on, but isn't what you looked at any more, so it is off. */
  state: 'on' | 'off' | 'changed'
  /** Why it can't be used here. */
  problem?: string
  /** The one engine it works with; none means both. */
  only?: StoryRunner
}

/** Everything in one, as it would be used, for you to read before it is turned on. */
export interface ExtraDetail {
  id: string
  /** Stands for exactly what is shown; turning it on is turning this on. */
  seen: string
  parts: { name: string; text: string }[]
  /** What it can do once it is on, in plain words. */
  means: string
}
