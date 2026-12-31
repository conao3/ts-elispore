import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import type * as z from "zod"
import {
  allSources,
  catalogSchema,
  isArchiveSource,
  isPackageName,
  isSource,
  parseCatalogPayload,
  slimCatalogForSearch,
  type Catalog,
  type Entry,
} from "./catalog"
import { checksSchema, parseChecksPayload, type Checks } from "./checks"

const entry: Entry = {
  id: 1,
  name: "minad/vertico",
  description: "Vertical completion",
  url: "https://github.com/minad/vertico",
  stars: 1896,
  updated: "2026-10-11T00:00:00Z",
  archived: false,
  fork: false,
  topics: ["completion"],
  license: "GPL-3.0",
  language: "Emacs Lisp",
  ownerType: "User",
  packageName: "vertico",
  sources: ["github", "melpa"],
  archives: [
    {
      name: "vertico",
      source: "melpa",
      summary: "Vertical completion",
      version: "20261001.1",
      url: "https://melpa.org/#/vertico",
      gitUrl: "ssh://git@github.com/minad/vertico.git",
    },
    { name: "vertico", source: "gnu-elpa" },
  ],
  melpaRecipes: [
    {
      name: "vertico",
      fetcher: "github",
      repo: "minad/vertico",
      url: "https://github.com/minad/vertico",
      branch: "main",
      commit: "abc",
      files: "(:defaults)",
      lispDir: "",
    },
  ],
}
const catalog: Catalog = {
  generatedAt: "2026-10-11T00:00:00Z",
  sources: ["melpa"],
  entries: [entry, { ...entry, id: 2, name: "ada-mode", license: null }],
}
const rule = {
  id: "main-file",
  title: "Main file",
  description: "",
  level: "required",
  sources: [{ label: "Manual", url: "https://example.org/", quote: "Quote." }],
}
const report = {
  version: 7,
  generatedAt: "2026-12-22T00:00:00+09:00",
  rules: [rule, { ...rule, id: "advice", level: "advice" }],
  results: {
    "melpa/a": { version: "1", failed: ["main-file"], skipped: ["advice"] },
    "melpa/b": { version: "", failed: [], error: "Timed out" },
  },
}

it("matches the Zod schema types", () => {
  expectTypeOf<z.infer<typeof catalogSchema>>().toEqualTypeOf<Catalog>()
  expectTypeOf<z.infer<typeof checksSchema>>().toEqualTypeOf<Checks>()
})

it("recognizes sources and package names", () => {
  expect(allSources.every(isSource)).toBe(true)
  expect([isSource("elpa"), isArchiveSource("github"), isArchiveSource("melpa")]).toEqual([
    false,
    false,
    true,
  ])
  expect(["2048-game", "a+", "", "-a", "a/b"].map(isPackageName)).toEqual([
    true,
    true,
    false,
    false,
    false,
  ])
})

describe("parseCatalogPayload", () => {
  it("returns the same catalog as the schema", () => {
    const { language: _, ...withoutLanguage } = entry
    const payload: unknown = {
      ...catalog,
      extra: 1,
      entries: [...catalog.entries, { ...withoutLanguage, id: 3, extra: 1 }],
    }
    const parsed = parseCatalogPayload(payload)
    expect(parsed).toStrictEqual(catalogSchema.parse(payload))
    expect(parsed.entries[2]?.language).toBeNull()
  })

  const invalidEntries: Record<string, unknown>[] = [
    { id: 1.5 },
    { id: "1" },
    { id: 2 ** 53 },
    { name: "a b" },
    { name: "a/b/c" },
    { description: null },
    { url: "javascript:alert(1)" },
    { url: "https://user@github.com/a/b" },
    { stars: -1 },
    { stars: 0.5 },
    { stars: null },
    { updated: "2026-10-11" },
    { updated: "2026-02-30T00:00:00Z" },
    { updated: "2026-10-11T00:00:00+09:00" },
    { archived: "false" },
    { fork: 0 },
    { topics: [1] },
    { topics: undefined },
    { license: undefined },
    { language: 1 },
    { ownerType: "Bot" },
    { packageName: "a b" },
    { sources: ["elpa"] },
    { archives: {} },
    { archives: [{ name: "a b", source: "melpa" }] },
    { archives: [{ name: "a", source: "github" }] },
    { archives: [{ name: "a", source: "melpa", version: 1 }] },
    { archives: [{ name: "a", source: "melpa", url: "ssh://git@example.org/a" }] },
    { archives: [{ name: "a", source: "melpa", gitUrl: "https://git@example.org/a" }] },
    { melpaRecipes: [{ name: "a", fetcher: "" }] },
    { melpaRecipes: [{ name: "a", fetcher: "git", branch: "" }] },
    { melpaRecipes: [{ name: "a", fetcher: "git", files: 1 }] },
  ]
  it.each(invalidEntries)("rejects the entry fields %j, as the schema does", (fields) => {
    const payload: unknown = { ...catalog, entries: [{ ...entry, ...fields }] }
    expect(catalogSchema.safeParse(payload).success).toBe(false)
    expect(() => parseCatalogPayload(payload)).toThrow(/^Invalid /)
  })

  it.each([
    null,
    [],
    { ...catalog, generatedAt: "yesterday" },
    { ...catalog, sources: [1] },
    { ...catalog, entries: {} },
    { ...catalog, entries: [null] },
    { ...catalog, entries: [entry, entry] },
  ])("rejects an invalid catalog (%#), as the schema does", (payload: unknown) => {
    expect(catalogSchema.safeParse(payload).success).toBe(false)
    expect(() => parseCatalogPayload(payload)).toThrow(/^Invalid /)
  })
})

describe("slimCatalogForSearch", () => {
  it("keeps the fields of the search page in a valid catalog", () => {
    const slim = slimCatalogForSearch(catalog)
    expect(slim.entries[0]).toStrictEqual({
      ...entry,
      archives: [
        {
          name: "vertico",
          source: "melpa",
          version: "20261001.1",
          gitUrl: "ssh://git@github.com/minad/vertico.git",
        },
        { name: "vertico", source: "gnu-elpa" },
      ],
      melpaRecipes: [{ name: "vertico", fetcher: "github", branch: "main", lispDir: "" }],
    })
    expect(catalogSchema.parse(slim)).toStrictEqual(slim)
    expect(parseCatalogPayload(slim)).toStrictEqual(slim)
  })

  it("adds no fields to an entry without packages", () => {
    const { archives: _, melpaRecipes: __, ...plain } = entry
    expect(slimCatalogForSearch({ ...catalog, entries: [plain] }).entries).toStrictEqual([plain])
  })
})

describe("parseChecksPayload", () => {
  it("returns the same report as the schema", () => {
    expect(parseChecksPayload(report)).toStrictEqual(checksSchema.parse(report))
  })

  const source = rule.sources[0]
  const result = report.results["melpa/a"]
  it.each([
    null,
    { version: "invalid" },
    { ...report, version: 0 },
    { ...report, version: 1.5 },
    { ...report, generatedAt: "2026-12-22" },
    { ...report, rules: {} },
    { ...report, rules: [rule, rule], results: {} },
    { ...report, rules: [{ ...rule, id: "" }], results: {} },
    { ...report, rules: [{ ...rule, title: 1 }], results: {} },
    { ...report, rules: [{ ...rule, level: "optional" }], results: {} },
    { ...report, rules: [{ ...rule, sources: [] }], results: {} },
    { ...report, rules: [{ ...rule, sources: [{ ...source, label: "" }] }], results: {} },
    { ...report, rules: [{ ...rule, sources: [{ ...source, url: "x" }] }], results: {} },
    { ...report, rules: [{ ...rule, sources: [{ ...source, quote: "" }] }], results: {} },
    { ...report, results: [] },
    { ...report, results: { a: null } },
    { ...report, results: { a: { ...result, version: 1 } } },
    { ...report, results: { a: { ...result, failed: "main-file" } } },
    { ...report, results: { a: { ...result, failed: ["unknown"] } } },
    { ...report, results: { a: { ...result, skipped: ["unknown"] } } },
    { ...report, results: { a: { ...result, error: null } } },
  ])("rejects an invalid report (%#), as the schema does", (payload: unknown) => {
    expect(checksSchema.safeParse(payload).success).toBe(false)
    expect(() => parseChecksPayload(payload)).toThrow(/^Invalid /)
  })
})
