import {
  encodeSearchCatalog,
  parseSearchCatalogPayload,
  parseSource,
  type Catalog,
  type SearchEntry,
  type Source,
} from "./catalog-types"
import { deriveCategories, deriveLicenseOptions, deriveSourceOptions } from "./categories"
import {
  checkPackages,
  encodeSearchChecks,
  parseSearchChecksPayload,
  type SearchChecks,
} from "./checks-data"
import { searchEntries } from "./query"
import { defaultQuery } from "./search-state"
import { parseArray, parseCount, parseRecord, parseString } from "./validate"

export const initialSnapshotId = "elispore-initial"
export const initialPageLimit = 30

/** What the default search page shows before the catalog and the checks arrive. */
export type InitialSnapshot = {
  generatedAt: string
  totalEntries: number
  defaultResultCount: number
  categories: { label: string; topic: string; count: number }[]
  sourceOptions: Source[]
  licenseOptions: string[]
  entries: SearchEntry[]
  /** Every rule, with the results of the packages in `entries`. */
  checks: SearchChecks
}

export function buildInitialSnapshot(catalog: Catalog, checks: SearchChecks): InitialSnapshot {
  const searchable = parseSearchCatalogPayload(encodeSearchCatalog(catalog))
  const results = searchEntries(searchable.entries, defaultQuery, "stars")
  const entries = results.slice(0, initialPageLimit)
  const shownResults = entries.flatMap(checkPackages).flatMap(({ key }) => {
    const result = checks.results[key]
    return result ? [[key, result] as const] : []
  })
  return {
    generatedAt: searchable.generatedAt,
    totalEntries: searchable.entries.length,
    defaultResultCount: results.length,
    categories: deriveCategories(searchable.entries),
    sourceOptions: deriveSourceOptions(searchable.entries),
    licenseOptions: deriveLicenseOptions(searchable.entries),
    entries,
    checks: parseSearchChecksPayload(
      encodeSearchChecks({ ...checks, results: Object.fromEntries(shownResults) }),
    ),
  }
}

/** The JSON value of a snapshot, in the formats of the search payloads. */
export function encodeInitialSnapshot(snapshot: InitialSnapshot) {
  const { generatedAt, entries, checks } = snapshot
  return {
    ...snapshot,
    entries: encodeSearchCatalog({ generatedAt, sources: [], entries }).entries,
    checks: encodeSearchChecks(checks),
  }
}

/** JSON for a script element, without the symbols that the site's HTML excludes. */
export function serializeInitialSnapshot(snapshot: InitialSnapshot): string {
  return JSON.stringify(encodeInitialSnapshot(snapshot)).replace(
    /[<\u2028\u2029\u00b7\u30fb\u2014]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  )
}

function parseInitialSnapshot(value: unknown): InitialSnapshot {
  const input = parseRecord(value, "initial snapshot")
  const { generatedAt, entries } = parseSearchCatalogPayload({
    generatedAt: input.generatedAt,
    sources: [],
    entries: input.entries,
  })
  return {
    generatedAt,
    totalEntries: parseCount(input.totalEntries, "total entries"),
    defaultResultCount: parseCount(input.defaultResultCount, "default result count"),
    categories: parseArray(input.categories, "categories", (item) => {
      const category = parseRecord(item, "category")
      return {
        label: parseString(category.label, "category label"),
        topic: parseString(category.topic, "category topic"),
        count: parseCount(category.count, "category count"),
      }
    }),
    sourceOptions: parseArray(input.sourceOptions, "source options", parseSource),
    licenseOptions: parseArray(input.licenseOptions, "license options", parseString),
    entries,
    checks: parseSearchChecksPayload(input.checks),
  }
}

/** The snapshot in the current page, or null when it is absent or invalid. */
export function readInitialSnapshot(): InitialSnapshot | null {
  const text = document.getElementById(initialSnapshotId)?.textContent
  if (!text) return null
  try {
    return parseInitialSnapshot(JSON.parse(text))
  } catch {
    return null
  }
}
