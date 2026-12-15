// Tasogare is built two ways from the same code. The one on GitHub is run with API keys and the
// models on this PC. The other is the owner's own copy (TASOGARE_LOCAL=1, `npm run dist:local`),
// which can also use a Claude plan and the sign-ins OpenCode holds, and is never published: whether
// a public app may offer those is for Anthropic and the other services to say. Everything else is
// the same in both, and they share their data.

declare const __TASOGARE_LOCAL__: boolean
declare const __TASOGARE_ADDON__: boolean

/** Whether this is the owner's own copy. */
export const LOCAL: boolean = __TASOGARE_LOCAL__

/**
 * Whether the owner's copy came as an add-on (scripts/addon.cjs): its app files put into an
 * installed public Tasogare of the same version. The public app has no part in it; it brings its own.
 */
export const ADDON: boolean = __TASOGARE_LOCAL__ && __TASOGARE_ADDON__

/** Found again in the built app by scripts/release.cjs, which publishes nothing but the GitHub one. */
export const EDITION: string = __TASOGARE_LOCAL__ ? 'tasogare-edition:local' : 'tasogare-edition:github'

let allowed = LOCAL

/** Whether a session may be paid for by a plan: Claude's, or one OpenCode is signed in to. */
export const plansAllowed = (): boolean => allowed

/** The suite checks both, whichever it is built as. */
export function useTestPlans(on: boolean): void {
  if (process.env.TWILIGHT_E2E || process.env.TWILIGHT_SHOWCASE) allowed = on
}
