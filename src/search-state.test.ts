import { expect, test } from "vite-plus/test"
import { readSearchState, writeSearchState } from "./search-state"

test("round-trips a quoted query, sort, open rows, unrelated parameters and anchor", () => {
  const url = new URL("https://example.com/?ref=sample#results")
  const state = {
    query: 'language:"Emacs Lisp" package:synthetic-mode',
    sort: "name",
    open: ["minad/vertico", "magit/magit"],
  } as const
  const shared = writeSearchState(url, { ...state, open: [...state.open] })
  expect(readSearchState(shared)).toEqual(state)
  expect(shared.searchParams.get("ref")).toBe("sample")
  expect(shared.hash).toBe("#results")
  expect(url.searchParams.has("q")).toBe(false)
})

test("distinguishes an explicit empty query from the default and omits the default sort", () => {
  const url = new URL("https://example.com/?sort=unknown")
  expect(readSearchState(url)).toEqual({
    query: "archived:false fork:false",
    sort: "stars",
    open: [],
  })
  const cleared = writeSearchState(url, { query: "", sort: "stars", open: [] })
  expect(readSearchState(cleared)).toEqual({ query: "", sort: "stars", open: [] })
  expect(cleared.searchParams.has("sort")).toBe(false)
})

test("keeps the initial state out of the URL and removes a redundant default query", () => {
  const url = new URL("https://example.com/?ref=sample")
  const initial = {
    query: "archived:false fork:false",
    sort: "stars" as const,
    open: [] as string[],
  }
  expect(writeSearchState(url, initial).href).toBe(url.href)
  const shared = new URL("https://example.com/?q=archived%3Afalse+fork%3Afalse")
  expect(writeSearchState(shared, initial).href).toBe("https://example.com/")
  expect(writeSearchState(url, { ...initial, query: "" }).search).toBe("?ref=sample&q=")
  const sorted = writeSearchState(url, { ...initial, sort: "name" })
  expect(sorted.searchParams.get("q")).toBe("archived:false fork:false")
  expect(readSearchState(sorted)).toEqual({ ...initial, sort: "name" })
})

test("keeps default query out of the URL when only open rows are set and deduplicates open", () => {
  const initial = {
    query: "archived:false fork:false",
    sort: "stars" as const,
    open: [] as string[],
  }
  const opened = writeSearchState(new URL("https://example.com/"), {
    ...initial,
    open: ["minad/vertico", "MINAD/VERTICO", " ", "ada-mode"],
  })
  expect(opened.search).toBe("?open=minad%2Fvertico&open=ada-mode")
  expect(readSearchState(opened)).toEqual({
    ...initial,
    open: ["minad/vertico", "ada-mode"],
  })
  expect(writeSearchState(opened, initial).href).toBe("https://example.com/")
})
