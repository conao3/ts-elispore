import { expect, test } from "vite-plus/test"
import {
  api,
  assertNoExcessiveShrinkage,
  discoveryQueries,
  githubCatalogEntry,
  hasPackageFiles,
  isPackageCandidate,
  mainPackageName,
  packagesInBatch,
  parseSearchResponse,
  recentPushedCutoff,
} from "../scripts/catalog"
import { graphqlLookup } from "../scripts/github-graphql"

test("accepts package files at the root or in lisp", () => {
  const tree = { entries: [{ name: "package.el", type: "blob" }] }
  expect(hasPackageFiles({ root: tree, lisp: null })).toBe(true)
  expect(hasPackageFiles({ root: null, lisp: tree })).toBe(true)
})

test("rejects empty trees, non-Lisp files, and directories named like Lisp files", () => {
  expect(hasPackageFiles({ root: null, lisp: null })).toBe(false)
  expect(hasPackageFiles({ root: { entries: [] }, lisp: {} })).toBe(false)
  expect(
    hasPackageFiles({
      root: {
        entries: [
          { name: "README.md", type: "blob" },
          { name: "fake.el", type: "tree" },
        ],
      },
      lisp: null,
    }),
  ).toBe(false)
})

test("rejects malformed tree responses instead of silently dropping repositories", () => {
  expect(() => hasPackageFiles(undefined)).toThrow()
  expect(() => hasPackageFiles({ root: { entries: "invalid" }, lisp: null })).toThrow()
})

test("rejects incomplete_results from GitHub search API", () => {
  const item = {
    id: 1,
    full_name: "minad/vertico",
    language: "Emacs Lisp",
    owner: { type: "User" as const },
    description: "VERTical Interactive COmpletion",
    html_url: "https://github.com/minad/vertico",
    stargazers_count: 1000,
    pushed_at: "2026-11-01T00:00:00Z",
    archived: false,
    fork: false,
    topics: ["emacs"],
    license: { spdx_id: "GPL-3.0" },
  }
  expect(parseSearchResponse({ incomplete_results: false, items: [item] }).items).toHaveLength(1)
  expect(githubCatalogEntry(item).fork).toBe(false)
  expect(githubCatalogEntry({ ...item, fork: true }).fork).toBe(true)
  expect(() => parseSearchResponse({ incomplete_results: true, items: [item] })).toThrow(
    /incomplete_results/,
  )
})

test("enforces per-source >10% shrinkage guard unless override flag is set", () => {
  // Exact 10% drop (100 -> 90) and small drops pass
  expect(() =>
    assertNoExcessiveShrinkage({ melpa: 100, github: 50 }, { melpa: 90, github: 48 }),
  ).not.toThrow()
  // >10% drop (100 -> 89) throws
  expect(() =>
    assertNoExcessiveShrinkage({ melpa: 100, github: 50 }, { melpa: 89, github: 50 }),
  ).toThrow(/shrinkage guard triggered for melpa/i)
  // Missing source when previously non-empty throws
  expect(() => assertNoExcessiveShrinkage({ "gnu-elpa": 40 }, {})).toThrow(/gnu-elpa/)
  // Explicit override allows intentional shrink
  expect(() =>
    assertNoExcessiveShrinkage({ melpa: 100 }, { melpa: 50 }, { allowShrink: true }),
  ).not.toThrow()
})

test("tolerates NOT_FOUND in GraphQL tree checks while failing on FORBIDDEN or missing data", () => {
  const tree = { entries: [{ name: "pkg.el", type: "blob" }] }
  const batch = [
    { full_name: "owner/r0" },
    { full_name: "owner/r1" },
    { full_name: "owner/r2" },
    { full_name: "owner/deleted-r3" },
  ]
  const stubResponse = {
    data: {
      r0: { root: tree, lisp: null },
      r1: { root: null, lisp: null },
      r2: { root: null, lisp: tree },
      r3: null,
    },
    errors: [{ type: "NOT_FOUND", path: ["r3"] }],
  }
  expect(packagesInBatch(batch, stubResponse).map(({ repository }) => repository)).toEqual([
    { full_name: "owner/r0" },
    { full_name: "owner/r2" },
  ])
  expect(() =>
    packagesInBatch(batch, {
      ...stubResponse,
      errors: [{ type: "FORBIDDEN", path: ["r3"] }],
    }),
  ).toThrow()
  expect(() =>
    packagesInBatch(batch, {
      data: stubResponse.data,
    }),
  ).toThrow(/Incomplete GitHub GraphQL tree response/)

  // gh api exits non-zero for partial NOT_FOUND results; the lookup keeps them without a retry
  let attempts = 0
  const recovered = graphqlLookup(
    '{ r3: repository(owner: "x", name: "y") { __typename } }',
    (path, args) =>
      api(path, args, {
        baseDelayMs: 1,
        exec: () => {
          attempts++
          throw Object.assign(new Error("gh exited 1"), { stdout: JSON.stringify(stubResponse) })
        },
      }),
  )
  expect(attempts).toBe(1)
  expect(recovered).toEqual(stubResponse)
})

test("computes dynamic month-floored UTC pushed cutoff across leap years and year boundaries", () => {
  expect(recentPushedCutoff(new Date("2026-12-22T10:00:00Z"))).toBe("2025-12-01")
  expect(recentPushedCutoff(new Date("2024-02-29T23:59:59Z"))).toBe("2023-02-01")
  expect(recentPushedCutoff(new Date("2025-01-01T00:00:00Z"))).toBe("2024-01-01")
  expect(recentPushedCutoff(new Date("2027-01-31T23:59:59Z"))).toBe("2026-01-01")
  const queries = discoveryQueries(new Date("2026-12-22T10:00:00Z")).map((entry) => entry.q)
  expect(queries).toContain('language:"Emacs Lisp" pushed:>2025-12-01 fork:false')
  expect(queries.some((q) => q.includes("2026-01-01"))).toBe(false)
})

test("retries transient gh api failures with exponential backoff", () => {
  let attempts = 0
  const data = api("search/repositories", [], {
    baseDelayMs: 1,
    exec: () => {
      attempts++
      if (attempts < 3) throw new Error("HTTP 502 Bad Gateway")
      return JSON.stringify({ incomplete_results: false, items: [] })
    },
  })
  expect(attempts).toBe(3)
  expect(data).toEqual({ incomplete_results: false, items: [] })
})

test("excludes mirrors, forks, and configuration distributions", () => {
  const candidate = { full_name: "minad/vertico", fork: false, topics: [] }
  expect(isPackageCandidate(candidate)).toBe(true)
  expect(isPackageCandidate({ ...candidate, topics: ["mirror"] })).toBe(false)
  expect(isPackageCandidate({ ...candidate, topics: ["style-guide"] })).toBe(false)
  expect(isPackageCandidate({ ...candidate, topics: ["styleguide"] })).toBe(false)
  expect(isPackageCandidate({ ...candidate, fork: true })).toBe(false)
  for (const full_name of ["qjcg/awesome-typst", "emacs-mirror/emacs", "remacs/remacs"]) {
    expect(isPackageCandidate({ ...candidate, full_name })).toBe(false)
  }
  expect(isPackageCandidate({ ...candidate, full_name: "someone/emacs-theme" })).toBe(true)
  for (const full_name of [
    "emacs-dashboard/dashboard",
    "doomemacs/themes",
    "nashamri/spacemacs-theme",
    "wbolster/emacs-direnv",
    "mattiasb/dired-hide-dotfiles",
  ]) {
    expect(isPackageCandidate({ ...candidate, full_name })).toBe(true)
  }
  for (const full_name of [
    "someone/dotfiles",
    "someone/emacs.d",
    "doomemacs/doomemacs",
    "syl20bnr/spacemacs",
    "bbatsov/prelude",
    "purcell/emacs.d",
  ]) {
    expect(isPackageCandidate({ ...candidate, full_name })).toBe(false)
  }
})

const tree = (...names: string[]) => ({ entries: names.map((name) => ({ name, type: "blob" })) })

test("rejects repositories with only settings, generated files and tests", () => {
  for (const name of [
    ".dir-locals.el",
    "demo-pkg.el",
    "demo-autoloads.el",
    "demo-test.el",
    "demo-tests.el",
    "test.el",
    "tests.el",
  ]) {
    expect(hasPackageFiles({ root: tree(name), lisp: tree(name) })).toBe(false)
    expect(hasPackageFiles({ root: tree(name), lisp: tree("demo.el") })).toBe(true)
  }
  const response = { data: { r0: { root: tree(".dir-locals.el", "demo-pkg.el"), lisp: null } } }
  expect(packagesInBatch([{ full_name: "owner/recipes" }], response)).toEqual([])
})

test("names the package after its library only when the repository has a single one", () => {
  const generated = [
    "demo-pkg.el",
    "demo-autoloads.el",
    "demo-test.el",
    "tests.el",
    ".dir-locals.el",
  ]
  expect(mainPackageName({ root: tree("README.md", "demo.el", ...generated), lisp: null })).toBe(
    "demo",
  )
  expect(mainPackageName({ root: tree("demo-pkg.el"), lisp: tree("demo.el") })).toBe("demo")
  expect(mainPackageName({ root: tree("demo.el", "extra.el"), lisp: null })).toBeUndefined()
  expect(mainPackageName({ root: tree("demo.el"), lisp: tree("extra.el") })).toBeUndefined()
  expect(mainPackageName({ root: tree(...generated), lisp: null })).toBeUndefined()
  const repository = { full_name: "owner/emacs-demo" }
  expect(
    packagesInBatch([repository], { data: { r0: { root: tree("demo.el"), lisp: null } } }),
  ).toEqual([{ repository, packageName: "demo" }])
})
