export const sortOrders = ["stars", "updated", "name"] as const
export type SortOrder = (typeof sortOrders)[number]

type SearchState = { query: string; sort: SortOrder; open: string[] }
export const defaultQuery = "archived:false fork:false"
const defaultSort: SortOrder = "stars"

export function isSortOrder(value: unknown): value is SortOrder {
  return sortOrders.some((order) => value === order)
}

function uniqueOpenNames(values: readonly string[]): string[] {
  const seen = new Set<string>()
  const open: string[] = []
  for (const raw of values) {
    const name = raw.trim()
    const key = name.toLowerCase()
    if (!name || seen.has(key)) continue
    seen.add(key)
    open.push(name)
  }
  return open
}

/** The first `limit` results, and the open rows among the others in the order of the results. */
export function visibleResults<T extends { name: string }>(
  results: readonly T[],
  limit: number,
  openNames: ReadonlySet<string>,
): T[] {
  return results.filter(
    ({ name }, index) => index < limit || (openNames.size > 0 && openNames.has(name.toLowerCase())),
  )
}

export function readSearchState(url: URL): SearchState {
  const sort = url.searchParams.get("sort")
  return {
    query: url.searchParams.get("q") ?? defaultQuery,
    sort: isSortOrder(sort) ? sort : defaultSort,
    open: uniqueOpenNames(url.searchParams.getAll("open")),
  }
}

export function writeSearchState(url: URL, state: SearchState): URL {
  const next = new URL(url)
  if (state.query === defaultQuery && state.sort === defaultSort) next.searchParams.delete("q")
  else next.searchParams.set("q", state.query)
  if (state.sort === defaultSort) next.searchParams.delete("sort")
  else next.searchParams.set("sort", state.sort)
  next.searchParams.delete("open")
  for (const name of uniqueOpenNames(state.open)) next.searchParams.append("open", name)
  return next
}
