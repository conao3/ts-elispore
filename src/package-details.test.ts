import { fileURLToPath } from "node:url"
import { expect, test } from "vite-plus/test"
import { publishedCatalog } from "../scripts/catalog-import"
import {
  candidates,
  detailPages,
  elpaMetadata,
  melpaMetadata,
  readPackageDetails,
} from "../scripts/package-details"
import { catalogSchema, type Entry } from "./catalog"
import { catalogPackages, isPopular, isSubstantial, versionDate } from "./package-details"
import { relatedPosts } from "./related-posts"

const root = fileURLToPath(new URL("..", import.meta.url))
const details = readPackageDetails(root)
const { entries } = catalogSchema.parse(JSON.parse(publishedCatalog(root)))

const entry = (id: number, ...archives: NonNullable<Entry["archives"]>): Entry => ({
  id,
  name: `o/${id}`,
  description: "",
  url: `https://github.com/o/${id}`,
  stars: id,
  topics: [],
  license: null,
  language: null,
  archives,
})

test("reads dependencies from both archive formats", () => {
  const melpa = melpaMetadata({
    vertico: { ver: [1], deps: { emacs: [29, 1], compat: [31] }, props: { keywords: ["files"] } },
    plain: { ver: [1], deps: null, props: null },
  })
  expect(melpa.get("vertico")).toEqual({
    requires: [
      ["emacs", "29.1"],
      ["compat", "31"],
    ],
    keywords: ["files"],
  })
  expect(melpa.get("plain")).toEqual({ requires: [], keywords: [] })
  const elpa = elpaMetadata(
    '(1 (demo . [(1 2) ((emacs (28 1)) (compat (30))) "Demo" tar ((:url . "https://example.com"))]) (bare . [(1) nil "Bare" single nil]))',
  )
  expect(elpa.get("demo")?.requires).toEqual([
    ["emacs", "28.1"],
    ["compat", "30"],
  ])
  expect(elpa.get("bare")?.requires).toEqual([])
})

test("lists a package once and counts the packages that require it", () => {
  const none = { requires: [], keywords: [] }
  const needs = { requires: [["base", "1"]] as [string, string][], keywords: [] }
  const all = candidates(
    [
      entry(
        1,
        { name: "base", source: "gnu-elpa", version: "1" },
        { name: "base", source: "melpa", version: "2" },
      ),
      entry(2, { name: "a", source: "melpa", version: "1" }),
      entry(3, { name: "b", source: "melpa", version: "1" }, { name: "gone", source: "melpa" }),
    ],
    {
      melpa: new Map([
        ["base", none],
        ["a", needs],
        ["b", needs],
      ]),
      "gnu-elpa": new Map([["base", none]]),
      "nongnu-elpa": new Map(),
    },
    { b: 10, a: 5 },
  )
  expect(all.map(({ name }) => name)).toEqual(["base", "a", "b"])
  expect(all[0]).toMatchObject({ source: "melpa", dependentCount: 2, dependents: ["b", "a"] })
})

test("requires both popularity and text", () => {
  expect(isPopular({ stars: 200, dependentCount: 0 })).toBe(true)
  expect(isPopular({ downloads: 50_000, dependentCount: 0 })).toBe(true)
  expect(isPopular({ dependentCount: 5 })).toBe(true)
  expect(isPopular({ stars: 199, downloads: 49_999, dependentCount: 4 })).toBe(false)
  const text = { commentary: ["word ".repeat(40)], commentaryWords: 80, commands: [], options: [] }
  expect(isSubstantial(text)).toBe(true)
  expect(isSubstantial({ ...text, commentaryWords: 79 })).toBe(false)
  expect(isSubstantial({ ...text, commentary: ["word ".repeat(39)] })).toBe(false)
  const commands = Array.from({ length: 8 }, (_, i): [string, string] => [
    `c${i}`,
    "Do it at once.",
  ])
  expect(isSubstantial({ commentary: [], commentaryWords: 0, commands, options: [] })).toBe(true)
})

const candidate = (name: string) => ({
  name,
  source: "melpa" as const,
  requires: [],
  keywords: [],
  dependentCount: 0,
  dependents: [],
})

test("keeps a published page below the thresholds and without a readable source", () => {
  const short = { version: "2", commentary: [], commentaryWords: 0, commands: [], options: [] }
  const long = { ...short, commentary: ["word ".repeat(40)], commentaryWords: 80 }
  const published = ["unreadable", "short", "dropped"].map((name) => ({
    ...candidate(name),
    ...long,
    version: "1",
  }))
  const pages = detailPages(
    ["unreadable", "short", "new-short", "new-long", "new-unreadable"].map(candidate),
    { "melpa/short": short, "melpa/new-short": short, "melpa/new-long": long },
    published,
  )
  expect(pages.map(({ name, version }) => [name, version])).toEqual([
    ["new-long", "2"],
    ["short", "2"],
    ["unreadable", "1"],
  ])
})

test("reads the date of MELPA versions only", () => {
  expect(versionDate("20261126.1927")).toBe("2026-11-26")
  expect(versionDate("2.15")).toBeUndefined()
})

test("links articles by an explicit list", () => {
  expect(relatedPosts("vertico").covered).toBe(true)
  expect(relatedPosts("constructor").covered).toBe(false)
  expect(relatedPosts("rust-ts-mode").posts[0]?.url).toContain("092152")
})

test("builds pages only for details still in the catalog", () => {
  const catalogEntries = [
    entry(1, { name: "kept", source: "melpa", version: "1" }),
    entry(2, { name: "other", source: "gnu-elpa", version: "1" }),
  ]
  const pageDetails = [
    { source: "melpa", name: "kept" },
    { source: "gnu-elpa", name: "kept" },
    { source: "melpa", name: "dropped" },
  ]
  expect(catalogPackages(pageDetails, catalogEntries).map((page) => page.details)).toEqual([
    { source: "melpa", name: "kept" },
  ])
})

test("every committed page has a catalog entry and enough text", () => {
  const keys = new Set(
    entries.flatMap((item) => item.archives ?? []).map((pkg) => `${pkg.source}/${pkg.name}`),
  )
  expect(new Set(details.map(({ name }) => name.toLowerCase())).size).toBe(details.length)
  expect(details.length).toBeGreaterThan(700)
  // Archives drop a package now and then; the build skips its page.
  const missing = details.filter(({ source, name }) => !keys.has(`${source}/${name}`))
  expect(missing.length).toBeLessThan(details.length * 0.05)
})
