import { expect, test } from "vite-plus/test"
import type { Entry } from "./catalog"
import {
  checkPrefix,
  highlightQuery,
  parseQuery,
  searchEntries,
  setQualifier,
  setSelectedQualifiers,
} from "./query"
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

test("checkPrefix registers unbuilt melpaRecipes and suppresses monorepo inferred names", () => {
  const unbuiltMonorepo: Entry = {
    id: 10,
    name: "owner/monorepo-kit",
    url: "https://github.com/owner/monorepo-kit",
    description: "Monorepo with unbuilt MELPA recipe",
    license: "GPL-3.0",
    language: "Emacs Lisp",
    topics: [],
    sources: ["github", "melpa"],
    melpaRecipes: [{ name: "unbuilt-child", fetcher: "github", repo: "owner/monorepo-kit" }],
  }
  const githubOnly: Entry = {
    id: 11,
    name: "owner/solo-pkg.el",
    url: "https://github.com/owner/solo-pkg.el",
    description: "GitHub only",
    license: "MIT",
    language: "Emacs Lisp",
    topics: [],
    sources: ["github"],
  }
  expect(checkPrefix([unbuiltMonorepo, githubOnly], parseQuery("unbuilt"))).toEqual({
    prefix: "unbuilt",
    packages: [{ name: "unbuilt-child", sources: ["melpa"] }],
  })
  expect(checkPrefix([unbuiltMonorepo, githubOnly], parseQuery("monorepo-kit"))).toEqual({
    prefix: "monorepo-kit",
    packages: [],
  })
  expect(checkPrefix([unbuiltMonorepo, githubOnly], parseQuery("solo-pkg"))).toEqual({
    prefix: "solo-pkg",
    packages: [{ name: "solo-pkg", sources: ["github"] }],
  })
})

test("validates source: values and treats archived:undefined and fork:undefined entries as false", () => {
  expect(() => parseQuery("source:nongnu")).toThrow(/Use a valid source:/)
  expect(() => parseQuery("source:elpa")).toThrow(/Use a valid source:/)
  expect(parseQuery("source:nongnu-elpa")).toMatchObject([{ key: "source", value: "nongnu-elpa" }])

  const archiveOnly: Entry = {
    id: -10,
    name: "ada-mode",
    url: "https://elpa.gnu.org/packages/ada-mode.html",
    description: "Ada mode",
    license: null,
    language: "Emacs Lisp",
    topics: [],
    sources: ["gnu-elpa"],
    archived: undefined,
    fork: undefined,
  }
  const archivedRepo: Entry = {
    ...entry,
    id: 99,
    archived: true,
    fork: false,
  }
  const forkedRepo: Entry = {
    ...entry,
    id: 100,
    archived: false,
    fork: true,
  }
  expect(searchEntries([archiveOnly, archivedRepo], "archived:false", "name")).toEqual([
    archiveOnly,
  ])
  expect(searchEntries([archiveOnly, archivedRepo], "archived:true", "name")).toEqual([
    archivedRepo,
  ])
  expect(searchEntries([archiveOnly, forkedRepo], "fork:false", "name")).toEqual([archiveOnly])
  expect(searchEntries([archiveOnly, forkedRepo], "fork:true", "name")).toEqual([forkedRepo])
  expect(() => parseQuery("fork:yes")).toThrow("Use fork:true or fork:false.")
})

test("rejects mid-token quotation marks with a clear diagnostic", () => {
  for (const invalid of ['foo"bar"', '"foo"bar', 'topic:foo"bar"', 'topic:"foo"bar']) {
    expect(() => parseQuery(invalid)).toThrow(/quotation mark/i)
  }
})

test("keeps sibling qualifiers when changing checkbox selections", () => {
  const query = 'language:"Emacs Lisp" license:apache-2.0 source:melpa'
  expect(setSelectedQualifiers(query, "license", ["bsd-3-clause", "bsd-3-clause"])).toBe(
    'language:"Emacs Lisp" source:melpa license:bsd-3-clause',
  )
  expect(setSelectedQualifiers(query, "source", ["gnu-elpa"])).toBe(
    'language:"Emacs Lisp" license:apache-2.0 source:gnu-elpa',
  )
  expect(setSelectedQualifiers(query, "source", [])).toBe(
    'language:"Emacs Lisp" license:apache-2.0',
  )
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

const at = (name: string, stars: number, updated?: string) => ({ ...entry, name, stars, updated })

test("orders updates by UTC day, then by stars and name, with unknown days last", () => {
  const expected = [
    at("o/newer", 1, "2024-03-01"),
    at("o/popular", 50, "2024-02-29T00:00:00Z"),
    at("o/a", 42, "2024-02-29T01:00:00Z"),
    at("o/b", 42, "2024-02-29T20:00:00.001Z"),
    at("o/missing", 99),
  ]
  expect(searchEntries(expected.toReversed(), "", "updated")).toEqual(expected)
  expect(searchEntries(expected.toReversed(), "", "name").map(({ name }) => name)).toEqual([
    "o/a",
    "o/b",
    "o/missing",
    "o/newer",
    "o/popular",
  ])
})

test("treats hyphen-prefixed terms as literal search terms without negation", () => {
  expect(parseQuery("editor-tools")).toMatchObject([{ key: null, value: "editor-tools" }])
  expect(parseQuery("- --flag -mode")).toMatchObject([
    { key: null, value: "-" },
    { key: null, value: "--flag" },
    { key: null, value: "-mode" },
  ])
})

test("highlights supported qualifier values in GitHub style while preserving raw text", () => {
  const query = 'archived:false  fork:false language:"Emacs Lisp" unknown:x vertico'
  const segments = highlightQuery(query)
  expect(segments.map((segment) => segment.text).join("")).toBe(query)
  expect(segments).toEqual([
    { kind: "key", text: "archived:" },
    { kind: "value", text: "false" },
    { kind: "text", text: "  " },
    { kind: "key", text: "fork:" },
    { kind: "value", text: "false" },
    { kind: "text", text: " " },
    { kind: "key", text: "language:" },
    { kind: "value", text: '"Emacs Lisp"' },
    { kind: "text", text: " " },
    { kind: "text", text: "unknown:x" },
    { kind: "text", text: " " },
    { kind: "text", text: "vertico" },
  ])
  expect(highlightQuery("user:")).toEqual([{ kind: "text", text: "user:" }])
})

test("reads a pasted GitHub repository URL as repo: and rejects other unknown keys", () => {
  for (const url of [
    "https://github.com/Example/Editor-Tools",
    "http://www.github.com/example/editor-tools/",
    "https://github.com/example/editor-tools.git",
    "https://github.com/example/editor-tools/tree/main?tab=readme#top",
    "github.com/example/editor-tools",
  ])
    expect(parseQuery(url)).toEqual([{ raw: url, key: "repo", value: "example/editor-tools" }])
  expect(searchEntries([entry], "https://github.com/example/editor-tools", "name")).toEqual([entry])
  expect(() => parseQuery("foo:bar")).toThrow("Unsupported filter: foo")
})

test("reads other web addresses as search text", () => {
  for (const url of [
    "https://gitlab.com/foo/bar",
    "https://codeberg.org/foo/bar",
    "HTTP://example.com/a?b=c:d",
    "https://github.com/example",
  ])
    expect(parseQuery(url)).toEqual([{ raw: url, key: null, value: url.toLowerCase() }])
  expect(parseQuery("https://gitlab.com/foo/bar topic:org-mode")).toMatchObject([
    { key: null },
    { key: "topic", value: "org-mode" },
  ])
  const described = { ...entry, description: "Moved to https://codeberg.org/foo/bar" }
  expect(searchEntries([entry, described], "https://codeberg.org/foo/bar", "name")).toEqual([
    described,
  ])
  expect(() => parseQuery("https:foo")).toThrow("Unsupported filter: https")
})

test("prefers the main library name of a GitHub-only repository over its repository name", () => {
  const github = {
    ...entry,
    name: "example/emacs-tools.el",
    packageName: "tools-mode",
    melpaRecipes: undefined,
    archives: undefined,
  }
  expect(installationExample(github, "leaf", [], "vc").code).toContain("(leaf tools-mode\n")
  expect(searchEntries([github], "package:tools-mode", "name")).toEqual([github])
  expect(
    installationExample({ ...github, packageName: undefined }, "leaf", [], "vc").code,
  ).toContain("(leaf emacs-tools\n")
  expect(installationExample({ ...entry, packageName: "x" }, "leaf", [], "archive").code).toBe(
    "(leaf Synthetic-Mode\n  :ensure t)",
  )
})
