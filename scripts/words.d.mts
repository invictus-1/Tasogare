export function check(): {
  texts: Map<string, { one?: string; at: string[] }>
  tables: Record<string, Record<string, string | string[]>>
  missing: Record<string, string[]>
  wrong: string[]
}
