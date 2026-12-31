import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import type * as z from "zod"
import { publishedCatalog } from "../scripts/catalog-import"
import {
  allSources,
  catalogSchema,
  encodeSearchCatalog,
  inferredPackageName,
  isArchiveSource,
  isGithubRepository,
  isPackageName,
  isSource,
  parseSearchCatalogPayload,
  searchCatalogVersion,
  type Catalog,
  type Entry,
  type SearchCatalog,
  type SearchEntry,
} from "./catalog"
import { deriveCategories, deriveLicenseOptions, deriveSourceOptions } from "./categories"
import {
  applicableRules,
  checkPackages,
  checkScore,
  checksSchema,
  encodeCheckVersions,
  encodeSearchChecks,
  entryChecks,
  needsGithubRepositoryCheck,
  parseCheckVersions,
  parseChecksPayload,
  parseSearchChecksPayload,
  type Checks,
  type SearchChecks,
} from "./checks"
import { checkPrefix, matchingPackage, packageNames, parseQuery, searchEntries } from "./query"
import { installationExample } from "./snippet"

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
const root = new URL("..", import.meta.url)
const publicCatalog = catalogSchema.parse(JSON.parse(publishedCatalog(fileURLToPath(root))))
const publicChecks = checksSchema.parse(
  JSON.parse(readFileSync(new URL("public/checks.json", root), "utf8")),
)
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

const withoutSources = ({ id, title, description, level }: Checks["rules"][number]) => ({
  id,
  title,
  description,
  level,
})

/** The catalog that the search page has after it parsed the payload of `source`. */
function searchable(source: SearchCatalog): SearchCatalog {
  const payload: unknown = JSON.parse(JSON.stringify(encodeSearchCatalog(source)))
  return parseSearchCatalogPayload(payload)
}

describe("search catalog payload", () => {
  it("leaves out defaults and the fields of other pages", () => {
    expect(encodeSearchCatalog(catalog)).toStrictEqual({
      generatedAt: catalog.generatedAt,
      sources: ["melpa"],
      entries: [
        {
          name: "minad/vertico",
          description: "Vertical completion",
          stars: 1896,
          updated: "2026-10-11",
          topics: ["completion"],
          license: "GPL-3.0",
          sources: ["github", "melpa"],
          archives: [
            { gitUrl: "ssh://git@github.com/minad/vertico.git" },
            { source: "gnu-elpa", unbuilt: true, gitUrl: null },
          ],
          melpaRecipes: [{ branch: "main", lispDir: "" }],
        },
        expect.objectContaining({ name: "ada-mode", url: entry.url, packageName: "vertico" }),
      ],
    })
  })

  it("restores defaults, and tells an absent Git URL from the URL of the entry", () => {
    const { id: _, archived: __, fork: ___, ownerType: ____, packageName: _____, ...rest } = entry
    const archives: Entry["archives"] = [
      { name: "same", source: "melpa", version: "1", gitUrl: entry.url },
      { name: "other", source: "melpa", version: "1", gitUrl: `${entry.url}/` },
      { name: "none", source: "nongnu-elpa" },
    ]
    const organization: SearchEntry = {
      name: "org/monorepo.el",
      description: "",
      url: "https://github.com/org/monorepo.el",
      updated: "2026-10-11",
      archived: true,
      fork: true,
      topics: [],
      license: null,
      language: null,
      ownerType: "Organization",
      packageName: "Mono",
      melpaRecipes: [
        { name: "Mono", fetcher: "git" },
        { name: "mono", fetcher: "github" },
        { name: "monorepo", fetcher: "github" },
      ],
      sources: ["melpa"],
    }
    const unlisted: SearchEntry = {
      name: "bare",
      description: "",
      url: "https://example.org/bare",
      topics: [],
      license: null,
      language: "Python",
    }
    const parsed = searchable({
      ...catalog,
      entries: [{ ...entry, archives }, organization, unlisted],
    })
    expect(parsed).toStrictEqual({
      ...catalog,
      entries: [
        {
          ...rest,
          updated: "2026-10-11",
          archives: [
            { name: "same", source: "melpa", version: searchCatalogVersion, gitUrl: entry.url },
            {
              name: "other",
              source: "melpa",
              version: searchCatalogVersion,
              gitUrl: `${entry.url}/`,
            },
            { name: "none", source: "nongnu-elpa" },
          ],
          melpaRecipes: [{ name: "vertico", fetcher: "github", branch: "main", lispDir: "" }],
        },
        organization,
        unlisted,
      ],
    })
    expect(searchable(parsed)).toStrictEqual(parsed)
  })

  const wire = encodeSearchCatalog(catalog)
  const [wireEntry] = wire.entries
  const invalidEntries: Record<string, unknown>[] = [
    { name: "a b" },
    { name: "a/b/c" },
    { name: "ada-mode" },
    { description: null },
    { url: null },
    { url: "javascript:alert(1)" },
    { url: "https://user@github.com/a/b" },
    { stars: -1 },
    { stars: 0.5 },
    { stars: null },
    { updated: "2026-10-11T00:00:00Z" },
    { updated: "2026-02-30" },
    { updated: "2026-10" },
    { updated: "" },
    { archived: false },
    { archived: "true" },
    { fork: 1 },
    { topics: [1] },
    { topics: null },
    { license: null },
    { language: 1 },
    { ownerType: "Bot" },
    { packageName: "a b" },
    { sources: ["elpa"] },
    { sources: "melpa" },
    { archives: {} },
    { archives: [{ name: "a b", source: "melpa" }] },
    { archives: [{ name: "a", source: "github" }] },
    { archives: [{ name: null }] },
    { archives: [{ source: null }] },
    { archives: [{ name: "a", source: "melpa", unbuilt: false }] },
    { archives: [{ name: "a", source: "melpa", gitUrl: "" }] },
    { archives: [{ name: "a", source: "melpa", gitUrl: "https://git@example.org/a" }] },
    { melpaRecipes: [{ name: "a", fetcher: "" }] },
    { melpaRecipes: [{ name: "a b" }] },
    { melpaRecipes: [{ name: "a", branch: "" }] },
    { melpaRecipes: [{ name: "a", lispDir: 1 }] },
  ]
  it.each(invalidEntries)("rejects the entry fields %j", (fields) => {
    expect(() => parseSearchCatalogPayload({ ...wire, entries: [wireEntry] })).not.toThrow()
    expect(() =>
      parseSearchCatalogPayload({ ...wire, entries: [{ ...wireEntry, ...fields }] }),
    ).toThrow(/^Invalid /)
  })

  it.each([
    null,
    [],
    { ...wire, generatedAt: "yesterday" },
    { ...wire, sources: [1] },
    { ...wire, entries: {} },
    { ...wire, entries: [null] },
    { ...wire, entries: [wireEntry, wireEntry] },
  ])("rejects an invalid catalog (%#)", (payload: unknown) => {
    expect(() => parseSearchCatalogPayload(payload)).toThrow(/^Invalid /)
  })

  it("requires unique entry names", () => {
    const duplicate = { ...entry, id: 2 }
    expect(() => encodeSearchCatalog({ ...catalog, entries: [entry, duplicate] })).toThrow(
      "Invalid duplicate entry name",
    )
  })
})

/** The fields that the search page reads, with its defaults. */
const shown = (item: SearchEntry & { id?: number }) => ({
  ...item,
  id: undefined,
  updated: item.updated?.slice(0, 10),
  packageName: inferredPackageName(item),
  archived: item.archived ?? false,
  fork: item.fork ?? false,
  ownerType: item.ownerType === "Organization" ? item.ownerType : undefined,
  archives: item.archives?.map(({ name, source, version, gitUrl }) => ({
    name,
    source,
    gitUrl,
    built: Boolean(version),
  })),
  melpaRecipes: item.melpaRecipes?.map(({ name, fetcher, branch, lispDir }) => ({
    name,
    fetcher,
    branch,
    lispDir,
  })),
})
const derivedPackages = (item: SearchEntry) => {
  const names = packageNames(item)
  return {
    needsRepository: needsGithubRepositoryCheck(item),
    packages: checkPackages(item),
    names,
    preferred: matchingPackage(item, parseQuery(names.at(-1) ?? "")),
    examples: ["", ...names].flatMap((name) =>
      (["leaf", "use-package"] as const).flatMap((format) =>
        (["vc", "archive"] as const).map((method) =>
          installationExample(item, format, name, method),
        ),
      ),
    ),
  }
}
const derivedChecks = (item: SearchEntry, checks: SearchChecks) => {
  const packages = entryChecks(item, checks)
  return {
    packages: packages.map(({ key, source, name, failed, skipped, error }) => [
      key,
      source,
      name,
      failed,
      skipped ?? [],
      error,
    ]),
    score: checkScore(packages, checks.rules, packageNames(item).at(-1)),
    rules: packages.map((pkg) =>
      (["required", "advice"] as const).map((level) => {
        const ids = applicableRules(pkg, checks.rules, level).map(({ id }) => id)
        return [
          ids.filter((id) => pkg.failed.includes(id)),
          ids.filter((id) => !pkg.failed.includes(id)),
        ]
      }),
    ),
  }
}

describe("search payloads of the published data", () => {
  const search = searchable(publicCatalog)
  const pairs = publicCatalog.entries.map((full, index) => [full, search.entries[index]!] as const)

  it("keeps every field that the search page shows", () => {
    expect(search.entries).toHaveLength(publicCatalog.entries.length)
    expect(search.entries.map(shown)).toEqual(publicCatalog.entries.map(shown))
    expect(search.generatedAt).toBe(publicCatalog.generatedAt)
  })

  it("has the same check keys, package names and installation examples for every entry", () => {
    for (const [full, slim] of pairs) expect(derivedPackages(slim)).toEqual(derivedPackages(full))
  })

  it("recognizes the same GitHub repositories as a URL parser", () => {
    for (const { name, url } of publicCatalog.entries) {
      expect(isGithubRepository({ name, url }), url).toBe(
        name.includes("/") && URL.parse(url)?.hostname === "github.com",
      )
    }
    for (const url of ["https://github.com.example.org/a/b", "https://example.org/github.com/a"])
      expect(isGithubRepository({ name: "a/b", url })).toBe(false)
  })

  it.each([
    "",
    "archived:false fork:false",
    "archived:true",
    "fork:true",
    "org:emacs-evil",
    "user:minad",
    "org:minad",
    "repo:agda/agda",
    "package:annotation",
    "source:gnu-elpa source:nongnu-elpa",
    "topic:completion license:gpl-3.0",
    "pushed:>=2026-01-01 stars:>=100",
    'language:"Emacs Lisp" org',
    "2048-game",
    "vertico",
  ])("has the same results for %j", (query) => {
    const names = (entries: SearchEntry[], sort: string) =>
      searchEntries(entries, query, sort).map(({ name }) => name)
    const reversed = search.entries.toReversed()
    for (const sort of ["stars", "updated", "name"]) {
      expect(names(search.entries, sort)).toEqual(names(publicCatalog.entries, sort))
      expect(names(reversed, sort)).toEqual(names(search.entries, sort))
    }
    expect(checkPrefix(search.entries, parseQuery(query))).toEqual(
      checkPrefix(publicCatalog.entries, parseQuery(query)),
    )
  })

  it("has the same sidebar options", () => {
    for (const derive of [deriveCategories, deriveLicenseOptions, deriveSourceOptions])
      expect(derive(search.entries)).toEqual(derive(publicCatalog.entries))
  })

  it("has the same check results, scores and rule lists for every package", () => {
    const payload: unknown = JSON.parse(JSON.stringify(encodeSearchChecks(publicChecks)))
    const searchChecks = parseSearchChecksPayload(payload)
    const versions: unknown = JSON.parse(JSON.stringify(encodeCheckVersions(publicChecks)))
    expect(Object.keys(searchChecks.results)).toEqual(Object.keys(publicChecks.results))
    expect(
      Object.fromEntries(
        Object.entries(parseCheckVersions(versions)).map(([key, version]) => [
          key,
          { version, ...searchChecks.results[key] },
        ]),
      ),
    ).toEqual(publicChecks.results)
    expect(searchChecks.rules).toStrictEqual(publicChecks.rules.map(withoutSources))
    for (const [full, slim] of pairs)
      expect(derivedChecks(slim, searchChecks)).toEqual(derivedChecks(full, publicChecks))
  })
})

describe("search checks payload", () => {
  const checks: Checks = checksSchema.parse(report)
  const wire = encodeSearchChecks(checks)
  const encode = (failed: string[]) =>
    encodeSearchChecks({ ...checks, results: { a: { failed, skipped: [] } } })

  it("refers to the rules by index and leaves out their sources and the versions", () => {
    expect(wire).toStrictEqual({
      version: 7,
      generatedAt: report.generatedAt,
      rules: checks.rules.map(withoutSources),
      skipped: [[1]],
      results: {
        "melpa/a": { failed: [0], skipped: 0 },
        "melpa/b": { failed: [], error: "Timed out" },
      },
    })
    expect(parseSearchChecksPayload(wire)).toStrictEqual({
      version: 7,
      generatedAt: report.generatedAt,
      rules: wire.rules,
      results: {
        "melpa/a": { failed: ["main-file"], skipped: ["advice"] },
        "melpa/b": { failed: [], error: "Timed out" },
      },
    })
  })

  it("lists each distinct combination of skipped rules once", () => {
    const skips = [["advice"], ["main-file", "advice"], [], ["advice"], ["main-file"]]
    const results = Object.fromEntries(
      skips.map((skipped, index) => [`melpa/${index}`, { failed: [], skipped }]),
    )
    const payload = encodeSearchChecks({ ...checks, results })
    expect(payload.skipped).toEqual([[1], [0, 1], [0]])
    expect(Object.values(payload.results).map(({ skipped }) => skipped)).toEqual([
      0,
      1,
      undefined,
      0,
      2,
    ])
    expect(
      Object.values(parseSearchChecksPayload(payload).results).map(({ skipped }) => skipped ?? []),
    ).toEqual(skips)
  })

  it("leaves out an empty list of skipped rules and rejects unknown rules", () => {
    expect(encode(["advice"]).results).toStrictEqual({ a: { failed: [1] } })
    expect(() => encode(["unknown"])).toThrow(/^Invalid /)
  })

  const result = { failed: [0] }
  const [wireRule] = wire.rules
  it.each([
    null,
    { ...wire, version: 0 },
    { ...wire, generatedAt: "2026-12-22" },
    { ...wire, rules: {} },
    { ...wire, rules: [wireRule, wireRule], results: {} },
    { ...wire, rules: [{ ...wireRule, id: "" }], results: {} },
    { ...wire, rules: [{ ...wireRule, level: "optional" }], results: {} },
    { ...wire, results: [] },
    { ...wire, results: { a: null } },
    { ...wire, results: { a: { ...result, error: null } } },
    { ...wire, skipped: undefined },
    { ...wire, skipped: [1] },
    { ...wire, skipped: [[2]] },
    ...[2, -1, 0.5, "0", "main-file", null].flatMap((index) => [
      { ...wire, results: { a: { ...result, failed: [index] } } },
      { ...wire, results: { a: { ...result, skipped: index } } },
    ]),
    { ...wire, results: { a: { ...result, skipped: [0] } } },
  ])("rejects an invalid report (%#)", (payload: unknown) => {
    expect(() => parseSearchChecksPayload({ ...wire, results: { a: result } })).not.toThrow()
    expect(() => parseSearchChecksPayload(payload)).toThrow(/^Invalid /)
  })
})

describe("checked versions payload", () => {
  it("has the version of every package, including an empty one", () => {
    const versions = encodeCheckVersions(checksSchema.parse(report))
    expect(versions).toStrictEqual({ "melpa/a": "1", "melpa/b": "" })
    expect(parseCheckVersions(versions)).toStrictEqual(versions)
  })

  it.each([null, [], { "melpa/a": 1 }, { "melpa/a": null }])("rejects %j", (payload: unknown) => {
    expect(() => parseCheckVersions(payload)).toThrow(/^Invalid /)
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
