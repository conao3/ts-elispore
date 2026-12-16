export const sortOrders = ["stars", "updated", "name"] as const
export type SortOrder = (typeof sortOrders)[number]

type SearchState = { query: string; sort: SortOrder }
const defaultSort: SortOrder = "stars"

export function isSortOrder(value: unknown): value is SortOrder {
  return sortOrders.some((order) => value === order)
}

export function readSearchState(url: URL): SearchState {
  const sort = url.searchParams.get("sort")
  return {
    query: url.searchParams.get("q") ?? "-archived:true",
    sort: isSortOrder(sort) ? sort : defaultSort,
  }
}

export function writeSearchState(url: URL, state: SearchState): URL {
  const next = new URL(url)
  next.searchParams.set("q", state.query)
  if (state.sort === defaultSort) next.searchParams.delete("sort")
  else next.searchParams.set("sort", state.sort)
  return next
}
