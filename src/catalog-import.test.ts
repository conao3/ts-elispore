import { expect, test } from "vite-plus/test"
import { archiveEntryId, mergeCatalog } from "../scripts/catalog-import"
import { resolveDirectories } from "../scripts/melpa-lisp-dirs"
import type { ArchiveRecord } from "../scripts/package-archives"
import { catalogSchema } from "./catalog"
import type { Entry } from "./catalog"

const discoveryEntry: Entry = {
  id: 1,
  name: "owner/current",
  description: "Snapshot from GitHub discovery",
  url: "https://github.com/owner/current",
  stars: 80,
  updated: "2026-11-21T00:00:00Z",
  archived: false,
  topics: ["emacs"],
  license: null,
  language: "Emacs Lisp",
  ownerType: "User",
}
const discovery = {
  generatedAt: "2026-11-21T01:00:00Z",
  sources: ["GitHub search"],
  entries: [discoveryEntry],
}
function archive(recipe: NonNullable<ArchiveRecord["recipe"]>, repo: string): ArchiveRecord {
  return { name: recipe.name, source: "melpa", gitUrl: `https://github.com/${repo}`, recipe }
}

test("dedupes by GitHub ID, keeps discovery metadata, and preserves every MELPA recipe", () => {
  const first = {
    name: "package-one",
    fetcher: "github",
    repo: "former/old",
    branch: "stable",
    files: '(:defaults "extras/*.el")',
  }
  const second = { name: "package-two", fetcher: "github", repo: "former/old", commit: "abc" }
  const upstream = { ...discoveryEntry, stars: 20 }
  const merged = mergeCatalog(
    discovery,
    [second, first],
    {},
    [archive(second, "former/old"), archive(first, "former/old")],
    new Map([["former/old", upstream]]),
  )
  expect(catalogSchema.parse(merged).entries).toMatchObject([
    { ...discoveryEntry, melpaRecipes: [first, second], sources: ["github", "melpa"] },
  ])
  expect(merged.generatedAt).toBe(discovery.generatedAt)
  expect(merged.sources).toEqual([
    "GitHub search",
    "https://melpa.org/",
    "https://elpa.gnu.org/packages/",
    "https://elpa.nongnu.org/nongnu/",
  ])
  expect(discoveryEntry.melpaRecipes).toBeUndefined()
})

test("adds archive-only repositories with their GitHub metadata and retains search-only entries", () => {
  const first = { name: "alpha", fetcher: "github", repo: "owner/another" }
  const second = { ...first, name: "beta" }
  const staged = {
    ...discoveryEntry,
    id: 2,
    name: "owner/another",
    url: "https://github.com/owner/another",
  }
  const entries = mergeCatalog(
    discovery,
    [second, first],
    {},
    [
      archive(second, "owner/another"),
      archive(first, "owner/another"),
      { name: "gamma", source: "gnu-elpa", gitUrl: "https://github.com/Owner/Another" },
    ],
    new Map([["owner/another", staged]]),
  ).entries
  expect(entries).toMatchObject([
    { ...staged, melpaRecipes: [first, second], sources: ["melpa", "gnu-elpa"] },
    { ...discoveryEntry, sources: ["github"] },
  ])
})

test("derives deterministic negative IDs for archive-only entries invariant to insertion order", () => {
  const emptyDiscovery = { generatedAt: "2026-11-21T01:00:00Z", sources: [], entries: [] }
  const basePackages: ArchiveRecord[] = [
    { name: "mid-pkg", source: "gnu-elpa" },
    { name: "z-last", source: "nongnu-elpa" },
  ]
  const before = mergeCatalog(emptyDiscovery, [], {}, basePackages).entries
  const beforeIds = new Map(before.map((e) => [e.name, e.id]))

  const withPrepended: ArchiveRecord[] = [{ name: "aaa-first", source: "melpa" }, ...basePackages]
  const after = mergeCatalog(emptyDiscovery, [], {}, withPrepended).entries
  const afterIds = new Map(after.map((e) => [e.name, e.id]))

  expect(afterIds.get("mid-pkg")).toBe(beforeIds.get("mid-pkg"))
  expect(afterIds.get("z-last")).toBe(beforeIds.get("z-last"))
  expect(afterIds.get("mid-pkg")).toBe(archiveEntryId("gnu-elpa", "mid-pkg"))
  for (const id of afterIds.values()) {
    expect(Number.isSafeInteger(id)).toBe(true)
    expect(id).toBeLessThan(0)
  }

  // Collision detection throws when two distinct archive entries map to the same ID
  expect(() => mergeCatalog(emptyDiscovery, [], {}, basePackages, new Map(), () => -42)).toThrow(
    /ID collision/,
  )
})

test.each([
  ['("./src/*.el" "snippets")', ["src"], "src"],
  ['("src/other.el" (:exclude "tests/alias.el"))', ["tests"], undefined],
  ['("src/alias.el" "other/alias.el")', ["src", "other"], undefined],
  ['("src/*.el" "other/*.el")', ["src", "other"], undefined],
  ['("src/*.el" "src/nested/*.el")', ["src", "src/nested"], "src"],
  ['("src/*.el" "src/nested/alias*.el")', ["src", "src/nested"], "src"],
  ['("*.el" "src/alias.el")', ["", "src"], ""],
  ['("alias.el" "src/alias*.el")', ["", "src"], ""],
  ['("other.el" "src/alias*.el")', ["", "src"], "src"],
  ['("lib/*")', ["", "lib", "lisp"], "lib"],
  ['(:defaults "lib/*")', ["", "lib"], "lib"],
  ["(:defaults)", ["", "lisp"], ""],
  ['("lib/*")', ["", "lisp"], ""],
  ['(:defaults "src/alias*.el" ("doc" "doc/alias.el"))', ["src", "doc"], "src"],
] as const)("resolves %s only where a blob exists", (files, existing, expected) => {
  const staged = {
    name: "alias",
    fetcher: "github",
    repo: "owner/current",
    branch: "stable",
    files,
  }
  const directories = resolveDirectories([staged], (query) => {
    expect(query).toContain('repository(owner: "owner", name: "current")')
    expect(query).toContain('expression: "stable:alias.el"')
    expect(query).toContain('expression: "stable:lisp/alias.el"')
    expect(query).not.toContain("/tests/")
    expect(query).not.toContain("stable:tests/")
    expect(query).not.toContain("stable:doc/")
    const objects = Array.from(query.matchAll(/(d\d+): object\(expression: "stable:(.*?)"\)/g))
    const found = objects.map(([, key, path]) => [
      key,
      existing.some((directory) => path === (directory ? directory + "/alias.el" : "alias.el"))
        ? { __typename: "Blob" }
        : null,
    ])
    return { data: { r0: Object.fromEntries(found) } }
  })
  expect(directories).toEqual(expected === undefined ? {} : { alias: expected })
  expect(
    mergeCatalog(discovery, [staged], directories, [archive(staged, "owner/current")]).entries[0]
      ?.melpaRecipes?.[0]?.lispDir,
  ).toBe(expected)
})
