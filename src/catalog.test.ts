import { fileURLToPath } from "node:url"
import { installationSnippet } from "./snippet"
import { test, expect } from "vite-plus/test"
import { publishedCatalog } from "../scripts/catalog-import"
import { catalogSchema } from "./catalog"
import type { Entry } from "./catalog"
import { checkPrefix, parseQuery, searchEntries, setQualifier } from "./query"
const entry: Entry = {
  id: 1,
  name: "minad/vertico",
  description: "Vertical completion",
  url: "https://github.com/minad/vertico",
  stars: 1896,
  updated: "2026-10-11T00:00:00Z",
  archived: false,
  topics: ["completion"],
  license: "GPL-3.0",
  language: "Emacs Lisp",
  ownerType: "User",
}
const second: Entry = {
  ...entry,
  id: 2,
  name: "oantolin/embark",
  stars: 1233,
  topics: ["actions"],
  updated: "2026-08-12T00:00:00Z",
}
test("matches all words across repository metadata", () => {
  expect(searchEntries([entry], "VERTICAL completion", "stars")).toEqual([entry])
  expect(searchEntries([entry], "completion python", "stars")).toEqual([])
})
test("matches MELPA package names in free-text search without changing repo qualifiers", () => {
  const imported = {
    ...entry,
    melpaRecipes: [{ name: "package-alias", fetcher: "github", repo: entry.name }],
  }
  expect(searchEntries([imported, second], "PACKAGE-ALIAS repo:minad/vertico", "stars")).toEqual([
    imported,
  ])
  expect(searchEntries([imported], "repo:package-alias", "stars")).toEqual([])
})
test("applies and removes explicit archived filtering", () => {
  expect(searchEntries([{ ...entry, archived: true }], "archived:false", "stars")).toEqual([])
  expect(searchEntries([{ ...entry, archived: true }], "", "stars")).toHaveLength(1)
})
test("keeps existing terms while adding an owner only once", () => {
  const query = setQualifier("completion topic:completion", "user", "minad", true)
  expect(setQualifier(query, "user", "minad", true)).toBe("completion topic:completion user:minad")
})
test("replaces or removes a sidebar qualifier", () => {
  expect(setQualifier("user:minad topic:actions", "topic", "completion")).toBe(
    "user:minad topic:completion",
  )
  expect(setQualifier("user:minad topic:completion", "topic", "")).toBe("user:minad")
})
test("supports quoted language values and numeric filters", () => {
  expect(searchEntries([entry, second], 'language:"Emacs Lisp" stars:>=1800', "stars")).toEqual([
    entry,
  ])
})
test("matches date boundaries and ranges", () => {
  expect(searchEntries([entry, second], "pushed:>=2026-10-11", "stars")).toEqual([entry])
  expect(searchEntries([entry, second], "pushed:2026-08-01..2026-08-31", "stars")).toEqual([second])
})
test("matches actual metadata for topics and licenses", () => {
  expect(searchEntries([entry, second], "topic:completion license:gpl-3.0", "stars")).toEqual([
    entry,
  ])
  expect(searchEntries([entry], "license:mit", "stars")).toEqual([])
})
test("matches normalized topic aliases including exclusions without substring matching", () => {
  const theme = { ...entry, topics: ["emacs-themes", "dark-theme"] }
  const mode = { ...second, topics: ["emacs-mode"] }
  for (const query of ["topic:theme", "topic:EMACS-THEMES", "topic:color-theme"]) {
    expect(searchEntries([theme, mode], query, "stars")).toEqual([theme])
  }
  expect(searchEntries([theme, mode], "topic:major-mode", "stars")).toEqual([mode])
  expect(searchEntries([theme, mode], "-topic:light-theme", "stars")).toEqual([mode])
  expect(searchEntries([entry, second], "topic:action", "stars")).toEqual([second])
  expect(searchEntries([entry], "topic:complete", "stars")).toEqual([])
  expect(searchEntries([{ ...entry, topics: [] }], "topic:theme", "stars")).toEqual([])
})
test("combines licenses with OR while retaining other filters and exclusions", () => {
  const mit = { ...second, license: "MIT" }
  const unknown = { ...entry, license: null }
  const entries = [entry, mit, unknown]
  expect(searchEntries(entries, "license:gpl-3.0 license:mit", "stars")).toEqual([entry, mit])
  expect(searchEntries(entries, "license:gpl-3.0 license:mit -license:mit", "stars")).toEqual([
    entry,
  ])
  expect(searchEntries(entries, "license:gpl-3.0 license:mit user:minad", "stars")).toEqual([entry])
  expect(searchEntries(entries, "license:unknown", "stars")).toEqual([])
  expect(searchEntries(entries, "", "stars")).toHaveLength(3)
  for (const license of ["GPL-3.0-only", "GPL-3.0-or-later"]) {
    expect(
      searchEntries([{ ...entry, license }], "license:mit license:gpl-3.0", "stars"),
    ).toHaveLength(1)
  }
  expect(searchEntries([], "license:mit license:gpl-3.0", "stars")).toEqual([])
})
test("combines multiple owners and excluded repositories", () => {
  expect(
    searchEntries([entry, second], "user:minad user:oantolin -repo:minad/vertico", "stars"),
  ).toEqual([second])
})
test("distinguishes users from organizations", () => {
  expect(searchEntries([entry], "org:minad", "stars")).toEqual([])
  expect(
    searchEntries([{ ...entry, ownerType: "Organization" }], "org:minad", "stars"),
  ).toHaveLength(1)
})
test("supports numeric ranges", () => {
  expect(searchEntries([entry, second], "stars:1200..1500", "stars")).toEqual([second])
})
test("sorts deterministically", () => {
  expect(searchEntries([second, entry], "", "updated")[0]).toEqual(entry)
  expect(searchEntries([second, entry], "", "name")[0]).toEqual(entry)
})
test("rejects malformed and unknown qualifiers", () => {
  for (const query of [
    'language:"Emacs Lisp',
    "unknown:x",
    "stars:lots",
    "archived:yes",
    "pushed:yesterday",
  ])
    expect(() => parseQuery(query)).toThrow()
})
test("quotes values added through controls", () => {
  expect(setQualifier("user:minad", "language", "Emacs Lisp")).toBe(
    'user:minad language:"Emacs Lisp"',
  )
})
test("rejects non-web links but accepts upstreams outside GitHub", () => {
  for (const url of ["javascript:alert(1)", "file:///tmp/package"])
    expect(
      catalogSchema.safeParse({
        generatedAt: "2026-10-11T00:00:00Z",
        sources: [],
        entries: [{ ...entry, url }],
      }).success,
    ).toBe(false)
  expect(
    catalogSchema.safeParse({
      generatedAt: "2026-10-11T00:00:00Z",
      sources: [],
      entries: [{ ...entry, url: "https://codeberg.org/owner/package" }],
    }).success,
  ).toBe(true)
})

test("requires valid catalog timestamps, unique IDs, and nonnegative integer star counts", () => {
  const snapshot = { generatedAt: "2026-10-11T00:00:00Z", sources: [], entries: [entry] }
  expect(catalogSchema.safeParse(snapshot).success).toBe(true)
  expect(catalogSchema.safeParse({ ...snapshot, generatedAt: "not-a-date" }).success).toBe(false)
  expect(catalogSchema.safeParse({ ...snapshot, entries: [entry, entry] }).success).toBe(false)
  for (const metadata of [{ stars: -1 }, { stars: 0.1 }, { updated: "2026-02-30T00:00:00Z" }])
    expect(
      catalogSchema.safeParse({ ...snapshot, entries: [{ ...entry, ...metadata }] }).success,
    ).toBe(false)
})

test("checks exact and hyphen-prefixed package names against all sources", () => {
  const entries: Entry[] = [
    {
      ...entry,
      name: "owner/foobar",
      sources: ["github", "gnu-elpa", "melpa"],
      archives: [
        { name: "foo", source: "gnu-elpa" },
        { name: "foo", source: "melpa" },
        { name: "foo-extra", source: "melpa" },
      ],
    },
  ]
  expect(checkPrefix(entries, parseQuery("foo source:nongnu-elpa"))).toEqual({
    prefix: "foo",
    packages: [
      { name: "foo", sources: ["gnu-elpa", "melpa"] },
      { name: "foo-extra", sources: ["melpa"] },
    ],
  })
  expect(checkPrefix(entries, parseQuery("foo-other"))?.packages).toEqual([])
  expect(checkPrefix(entries, parseQuery("foo extra"))).toBeUndefined()
  expect(searchEntries(entries, "source:nongnu-elpa source:melpa", "name")).toEqual(entries)
  expect(searchEntries(entries, "source:nongnu-elpa", "name")).toEqual([])
  expect(searchEntries(entries, "-source:gnu-elpa", "name")).toEqual([])
})

test("generates a leaf VC declaration", () => {
  expect(installationSnippet(entry)).toBe(
    '(leaf vertico\n  :vc (:url "https://github.com/minad/vertico"))',
  )
})
test("removes the repository .el suffix for the leaf name", () => {
  expect(
    installationSnippet({
      ...entry,
      name: "conao3/leaner-ts-mode.el",
      url: "https://github.com/conao3/leaner-ts-mode.el",
    }),
  ).toBe('(leaf leaner-ts-mode\n  :vc (:url "https://github.com/conao3/leaner-ts-mode.el"))')
})

test("generates a use-package VC declaration when selected", () => {
  expect(installationSnippet(entry, "use-package")).toBe(
    '(use-package vertico\n  :vc (:url "https://github.com/minad/vertico"))',
  )
})

test("uses the queried MELPA recipe's name, branch, and exact source directory in both formats", () => {
  const imported = {
    ...entry,
    name: "owner/monorepo",
    url: "https://github.com/owner/monorepo",
    melpaRecipes: [
      { name: "pkg", fetcher: "github", files: '("pkg.el")' },
      {
        name: "pkg-mode",
        fetcher: "github",
        branch: "stable",
        files:
          '("src/elisp/pkg-mode.el" ("target" "extra/pkg-mode.el") (:exclude "test/pkg-mode.el"))',
        lispDir: "src/elisp",
      },
    ],
  }
  const options =
    ':vc (:url "https://github.com/owner/monorepo" :branch "stable" :lisp-dir "src/elisp")'
  expect(installationSnippet(imported, "leaf", parseQuery('repo:owner/monorepo "PKG-MODE"'))).toBe(
    `(leaf pkg-mode\n  ${options})`,
  )
  expect(installationSnippet(imported, "use-package", parseQuery("mode"))).toBe(
    `(use-package pkg-mode\n  ${options})`,
  )
  for (const filters of [parseQuery("repo:owner/monorepo"), parseQuery("pkg")]) {
    expect(installationSnippet(imported, "leaf", filters)).toBe(
      '(leaf pkg\n  :vc (:url "https://github.com/owner/monorepo"))',
    )
  }
})

test("ranks matching MELPA recipes by the number of terms, exact name, then shortest name", () => {
  const imported = {
    ...entry,
    melpaRecipes: [
      { name: "prescient", fetcher: "github" },
      { name: "company-prescient", fetcher: "github" },
      { name: "vertico-prescient-extension", fetcher: "github" },
      { name: "vertico-prescient", fetcher: "github" },
    ],
  }
  for (const [query, name] of [
    ["vertico prescient", "vertico-prescient"],
    ["prescient vertico", "vertico-prescient"],
    ["prescient", "prescient"],
    ["vertico", "vertico-prescient"],
    ["vertico vertico-prescient-extension", "vertico-prescient-extension"],
    ["nonexistent", "prescient"],
  ] as const) {
    expect(installationSnippet(imported, "leaf", parseQuery(query))).toBe(
      `(leaf ${name}\n  :vc (:url "https://github.com/minad/vertico"))`,
    )
  }
})

const published = catalogSchema.parse(
  JSON.parse(publishedCatalog(fileURLToPath(new URL("..", import.meta.url)))),
)
const ada = published.entries.find((item) => item.name === "ada-mode")!

test("does not treat unknown repository activity as zero stars or an early push, while defaulting missing archived to false", () => {
  expect(ada.stars).toBeUndefined()
  expect(ada.updated).toBeUndefined()
  expect(ada.archived).toBeUndefined()
  for (const query of ["stars:0", "pushed:<2026-01-01", "archived:true"]) {
    expect(searchEntries([ada], query, "stars")).toEqual([])
    expect(searchEntries([ada], `-${query}`, "stars")).toEqual([ada])
  }
  expect(searchEntries([ada], "archived:false", "stars")).toEqual([ada])
  expect(searchEntries([ada], "-archived:false", "stars")).toEqual([])
  const known = { ...entry, stars: 0, updated: "2025-01-01T00:00:00Z" }
  for (const sort of ["stars", "updated"])
    expect(searchEntries([ada, known], "", sort)).toEqual([known, ada])
})

test("does not use package names as repository identities or owners", () => {
  expect(ada.ownerType).toBeUndefined()
  for (const query of ["user:ada-mode", "org:ada-mode", "repo:ada-mode"]) {
    expect(searchEntries([ada], query, "stars")).toEqual([])
    expect(searchEntries([ada], `-${query}`, "stars")).toEqual([ada])
  }
  expect(searchEntries([ada], "ada-mode source:gnu-elpa", "stars")).toEqual([ada])
})

test.each([
  ["annotation", "agda/agda", "", "src/data/emacs-mode"],
  ["compile-multi-embark", "mohkale/compile-multi", "", "extensions/compile-multi-embark"],
  ["elnode", "jcaw/elnode", "melpa", ""],
  ["ess", "emacs-ess/ESS", "", "lisp"],
  ["easysession", "jamescherti/easysession.el", "", ""],
  ["guava-themes", "bormoge/guava-themes", "", ""],
  ["treemacs", "Alexander-Miller/treemacs", "", "src/elisp"],
  ["cider", "clojure-emacs/cider", "", "lisp"],
  ["project-persist", "rdallasgray/project-persist", "", "lib"],
])(
  "generates the installation example from the real %s recipe",
  (name, repository, branch, directory) => {
    const found = published.entries.find((item) => item.name === repository)!
    const melpa = found.melpaRecipes?.find((recipe) => recipe.name === name)
    expect(melpa).toBeDefined()
    const imported = {
      ...found,
      melpaRecipes: [{ name: "other-package", fetcher: "github" }, melpa!],
    }
    const options = [
      `:url "https://github.com/${repository}"`,
      ...(branch ? [`:branch "${branch}"`] : []),
      ...(directory ? [`:lisp-dir "${directory}"`] : []),
    ]
    expect(installationSnippet(imported, "leaf", parseQuery(name))).toBe(
      `(leaf ${name}\n  :vc (${options.join(" ")}))`,
    )
  },
)
