// Capture the counters as they are reported. A stopped stream may never yield
// its final message. Never estimate tokens from the length of a partial answer.
export interface Counts { input: number; cacheRead: number; output: number }
export const emptyCounts = (): Counts => ({ input: 0, cacheRead: 0, output: 0 })

interface Report {
  input_tokens?: number
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
  output_tokens?: number
}
export function counts(u: Report): Counts {
  return {
    input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
    cacheRead: u.cache_read_input_tokens ?? 0,
    output: u.output_tokens ?? 0
  }
}

export function addCounts(to: Counts, n: Counts): void {
  to.input += n.input
  to.output += n.output
  to.cacheRead += n.cacheRead
}

// The engine reports a running bill. A resumed turn may include earlier usage,
// or restart the totals. Subtract what the stream already counted, too.
export function extraCounts(total: Counts, prior: Counts | undefined, seen: Counts): Counts {
  const diff = (k: keyof Counts): number => {
    const next = total[k] - (prior?.[k] ?? 0)
    return Math.max(0, (next >= seen[k] ? next : total[k]) - seen[k])
  }
  return { input: diff('input'), cacheRead: diff('cacheRead'), output: diff('output') }
}

interface Outside extends Counts { cost: number }
const checks = new WeakMap<object, Outside>()
export function outside(session: object): Outside {
  let n = checks.get(session)
  if (!n) {
    n = { ...emptyCounts(), cost: 0 }
    checks.set(session, n)
  }
  return n
}

// The author can send while a separate story check is stopping. The usage that
// comes back late belongs in the session totals, never under that new message.
export function usageStart(session: { tokens: Counts }, engine: { cost: number }) {
  const used = { ...session.tokens }
  const spent = engine.cost
  const before = { ...outside(session) }
  return () => {
    const now = outside(session)
    const basis = { input: used.input + now.input - before.input, cacheRead: used.cacheRead + now.cacheRead - before.cacheRead, output: used.output + now.output - before.output }
    const paid = engine.cost - spent - (now.cost - before.cost)
    return { basis, paid: paid > 1e-10 ? paid : null }
  }
}
