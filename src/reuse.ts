import type { SearchEntry } from "./catalog-types"
import type { SearchChecks } from "./checks-data"

/** Whether two JSON values have the same content. A key with `undefined` differs from no key. */
export function isEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const left = new Map<string, unknown>(Object.entries(a))
  const right = Object.entries(b)
  return (
    left.size === right.length &&
    right.every(([key, value]) => left.has(key) && isEqual(left.get(key), value))
  )
}

const reuse = <T>(known: T | undefined, next: T): T =>
  known !== undefined && isEqual(known, next) ? known : next

/** `next` with the objects of `known` for the entries that did not change. */
export function reuseEntries(known: readonly SearchEntry[], next: SearchEntry[]): SearchEntry[] {
  if (!known.length) return next
  const byName = new Map(known.map((entry) => [entry.name, entry]))
  return next.map((entry) => reuse(byName.get(entry.name), entry))
}

/** `next` with the rules and results of `known` that did not change. */
export function reuseChecks(known: SearchChecks | undefined, next: SearchChecks): SearchChecks {
  if (!known) return next
  const results = { ...next.results }
  for (const [key, result] of Object.entries(known.results)) {
    const value = results[key]
    if (value) results[key] = reuse(result, value)
  }
  return { ...next, rules: reuse(known.rules, next.rules), results }
}
