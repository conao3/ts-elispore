import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vite-plus/test"
import { publishedCatalog } from "../scripts/catalog-import"
import {
  catalogSchema,
  encodeSearchCatalog,
  parseSearchCatalogPayload,
  type SearchEntry,
} from "./catalog"
import { checksSchema, encodeSearchChecks, parseSearchChecksPayload } from "./checks"
import { samePackageRow, type PackageRowProps } from "./components/package-row"
import { buildInitialSnapshot } from "./initial-snapshot"
import { matchingPackage, parseQuery, searchEntries } from "./query"
import { isEqual, reuseChecks, reuseEntries } from "./reuse"
import { defaultQuery } from "./search-state"

const root = new URL("..", import.meta.url)
const catalog = catalogSchema.parse(JSON.parse(publishedCatalog(fileURLToPath(root))))
const checks = checksSchema.parse(
  JSON.parse(readFileSync(new URL("public/checks.json", root), "utf8")),
)
const snapshot = buildInitialSnapshot(catalog, checks)
const fullEntries = parseSearchCatalogPayload(encodeSearchCatalog(catalog)).entries
const fullChecks = parseSearchChecksPayload(encodeSearchChecks(checks))

it("compares JSON values by content", () => {
  const value = { a: [1, { b: null }], c: "" }
  expect(isEqual(value, structuredClone(value))).toBe(true)
  for (const other of [
    { a: [1, { b: null }] },
    { a: [1, { b: undefined }], c: "" },
    { a: [{ b: null }, 1], c: "" },
    { a: { 0: 1, 1: { b: null } }, c: "" },
    { a: [1, { b: null }], d: "" },
    null,
    [],
  ])
    expect(isEqual(value, other)).toBe(false)
})

describe("rows of the prerendered results when the full data arrives", () => {
  const callbacks = { onToggleOpen: () => {}, onOwner: () => {}, onTopic: () => {} }
  const filters = parseQuery(defaultQuery)
  const row = (entry: SearchEntry, report: PackageRowProps["checks"]): PackageRowProps => ({
    ...callbacks,
    entry,
    checks: report,
    preferredPackage: matchingPackage(entry, filters),
    opened: false,
  })
  const entries = searchEntries(reuseEntries(snapshot.entries, fullEntries), filters, "stars")
  const report = reuseChecks(snapshot.checks, fullChecks)
  const pairs = snapshot.entries.map(
    (entry, index) => [row(entry, snapshot.checks), row(entries[index]!, report)] as const,
  )

  it("do not render again", () => {
    expect(pairs).toHaveLength(30)
    for (const [before, after] of pairs) expect(samePackageRow(before, after)).toBe(true)
  })

  it("keep the content of the full data", () => {
    expect(report).toEqual(fullChecks)
    expect(reuseEntries(snapshot.entries, fullEntries)).toEqual(fullEntries)
  })

  it("render again when something that they show changes", () => {
    const [before] = pairs[0]!
    const { entry } = before
    const [key = "", result] =
      Object.entries(snapshot.checks.results).find(([name]) =>
        entry.archives?.some((pkg) => `${pkg.source}/${pkg.name}` === name),
      ) ?? []
    expect(result).toBeDefined()
    const changedEntry = reuseEntries([entry], [{ ...entry, stars: 0 }])[0]!
    const changedResult = reuseChecks(snapshot.checks, {
      ...fullChecks,
      results: { ...fullChecks.results, [key]: { failed: [], error: "Timed out" } },
    })
    const changedRules = reuseChecks(snapshot.checks, {
      ...fullChecks,
      rules: fullChecks.rules.slice(1),
    })
    for (const after of [
      { ...before, entry: changedEntry },
      { ...before, checks: changedResult },
      { ...before, checks: changedRules },
      { ...before, checks: { ...report, generatedAt: "2026-01-01T00:00:00Z" } },
      { ...before, checks: null },
      { ...before, opened: true },
      { ...before, preferredPackage: "other" },
      { ...before, onTopic: () => {} },
    ]) {
      expect(samePackageRow(before, after)).toBe(false)
      expect(samePackageRow(after, before)).toBe(false)
    }
  })
})
