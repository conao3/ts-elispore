import { expect, test } from "vite-plus/test"
import type { Entry } from "./catalog"
import { parseQuery, searchEntries, setQualifier, setSelectedQualifiers } from "./query"
import { installationExample } from "./snippet"

const entry: Entry = {
  id: 1,
  name: "example/editor-tools",
  url: "https://github.com/example/editor-tools",
  description: "Example packages",
  license: null,
  language: "Emacs Lisp",
  topics: [],
  stars: 42,
  updated: "2024-02-29T20:00:00Z",
  melpaRecipes: [{ name: "synthetic-mode", fetcher: "github", branch: "stable" }],
  archives: [
    { name: "Synthetic-Mode", source: "gnu-elpa" },
    { name: "synthetic-mode-plus", source: "melpa" },
  ],
}

test("matches exact package names and uses the named package in installation examples", () => {
  expect(searchEntries([entry], "package:SYNTHETIC-MODE", "name")).toEqual([entry])
  expect(searchEntries([entry], 'package:"synthetic-mode-plus"', "name")).toEqual([entry])
  expect(searchEntries([entry], "package:synthetic", "name")).toEqual([])
  expect(searchEntries([entry], "package:editor-tools", "name")).toEqual([])
  expect(searchEntries([entry], "-package:synthetic-mode", "name")).toEqual([])
  expect(searchEntries([entry], "-package:synthetic", "name")).toEqual([entry])
  expect(
    installationExample(
      entry,
      "leaf",
      parseQuery("package:synthetic-mode synthetic-mode-plus"),
      "archive",
    ),
  ).toEqual({ code: "(leaf Synthetic-Mode\n  :ensure t)", hasArchive: true })
})

test("matches an inferred package name when the repository has no published names", () => {
  const inferred = {
    ...entry,
    name: "example/example-mode.EL",
    melpaRecipes: undefined,
    archives: undefined,
  }
  expect(searchEntries([inferred], "package:example-mode", "name")).toEqual([inferred])
})

test("keeps exclusions and sibling qualifiers when changing checkbox selections", () => {
  const query = 'language:"Emacs Lisp" -LICENSE:mit license:apache-2.0 -source:melpa'
  expect(setSelectedQualifiers(query, "license", ["bsd-3-clause", "bsd-3-clause"])).toBe(
    'language:"Emacs Lisp" -LICENSE:mit -source:melpa license:bsd-3-clause',
  )
  expect(setSelectedQualifiers(query, "source", ["gnu-elpa"])).toBe(query + " source:gnu-elpa")
  expect(setSelectedQualifiers(query, "source", [])).toBe(query)
})

test("handles quoted whitespace, quotes, backslashes, and empty terms", () => {
  const value = String.raw`Example "Lisp" \ syntax`
  const query = setQualifier('"" "  "', "language", value)
  expect(parseQuery(query)).toMatchObject([{ key: "language", value: value.toLowerCase() }])
  expect(searchEntries([{ ...entry, language: value }], query, "name")).toHaveLength(1)
  expect(() => parseQuery('language:"unterminated')).toThrow("Close the quotation mark")
  expect(() => parseQuery('language:""')).toThrow("Enter a value")
  expect(() => parseQuery("topic:")).toThrow("Enter a value")
})

test("accepts ordered inclusive ranges and real calendar days only", () => {
  for (const query of ["stars:42..42", "pushed:2024-02-29..2024-02-29", "pushed:>=2024-02-29"])
    expect(searchEntries([entry], query, "updated")).toEqual([entry])
  for (const query of [
    "stars:>=40..50",
    "stars:50..40",
    "stars:9007199254740992",
    "pushed:>=2024-02-01..2024-02-29",
    "pushed:2024-02-30",
    "pushed:2025-02-29",
    "pushed:2024-02-29..2024-02-01",
  ])
    expect(() => parseQuery(query)).toThrow()
})

test("orders updates by timestamp regardless of optional fractional seconds", () => {
  const newer = { ...entry, id: 2, updated: "2024-02-29T20:00:00.001Z" }
  const missing = { ...entry, id: 3, updated: undefined }
  expect(searchEntries([entry, missing, newer], "", "updated")).toEqual([newer, entry, missing])
  expect(searchEntries([missing, newer, entry], "", "name")).toEqual([entry, newer, missing])
})
