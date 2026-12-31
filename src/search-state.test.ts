import { expect, test } from "vite-plus/test"
import { readSearchState, writeSearchState } from "./search-state"

test("round-trips a quoted query, sort, unrelated parameters and anchor", () => {
  const url = new URL("https://example.com/?ref=sample#results")
  const state = { query: 'language:"Emacs Lisp" package:synthetic-mode', sort: "name" } as const
  const shared = writeSearchState(url, state)
  expect(readSearchState(shared)).toEqual(state)
  expect(shared.searchParams.get("ref")).toBe("sample")
  expect(shared.hash).toBe("#results")
  expect(url.searchParams.has("q")).toBe(false)
})

test("distinguishes an explicit empty query from the default and omits the default sort", () => {
  const url = new URL("https://example.com/?sort=unknown")
  expect(readSearchState(url)).toEqual({ query: "-archived:true -fork:true", sort: "stars" })
  const cleared = writeSearchState(url, { query: "", sort: "stars" })
  expect(readSearchState(cleared)).toEqual({ query: "", sort: "stars" })
  expect(cleared.searchParams.has("sort")).toBe(false)
})

test("keeps the initial state out of the URL and removes a redundant default query", () => {
  const url = new URL("https://example.com/?ref=sample")
  const initial = { query: "-archived:true -fork:true", sort: "stars" } as const
  expect(writeSearchState(url, initial).href).toBe(url.href)
  const shared = new URL("https://example.com/?q=-archived%3Atrue+-fork%3Atrue")
  expect(writeSearchState(shared, initial).href).toBe("https://example.com/")
  expect(writeSearchState(url, { ...initial, query: "" }).search).toBe("?ref=sample&q=")
  const sorted = writeSearchState(url, { ...initial, sort: "name" })
  expect(sorted.searchParams.get("q")).toBe("-archived:true -fork:true")
  expect(readSearchState(sorted)).toEqual({ ...initial, sort: "name" })
})
