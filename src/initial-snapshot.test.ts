import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { searchCatalogVersion, type Catalog, type Entry } from "./catalog-types"
import type { Checks } from "./checks-data"
import {
  buildInitialSnapshot,
  encodeInitialSnapshot,
  initialPageLimit,
  initialSnapshotId,
  readInitialSnapshot,
  serializeInitialSnapshot,
} from "./initial-snapshot"
import { renderSite } from "./prerender"

const bannedSymbols = /[\u00b7\u30fb\u2014]/

function makeEntry(id: number): Entry {
  return {
    id,
    name: `owner/package-${id}`,
    description: "Middle \u00b7 dots \u30fb and \u2014 dashes </script>\u2028",
    url: `https://github.com/owner/package-${id}`,
    stars: 1000 - id,
    updated: "2026-10-11T00:00:00Z",
    topics: ["completion"],
    license: "MIT",
    language: "Emacs Lisp",
    sources: ["github", "melpa"],
    archives: [{ name: `package-${id}`, source: "melpa", version: "1", summary: "Unused" }],
  }
}
const catalog: Catalog = {
  generatedAt: "2026-10-11T00:00:00Z",
  sources: [],
  entries: [
    { ...makeEntry(0), archived: true },
    { ...makeEntry(50), fork: true },
    ...Array.from({ length: 40 }, (_, index) => makeEntry(index + 1)).toReversed(),
  ],
}
const checks: Checks = {
  version: 7,
  generatedAt: "2026-12-22T00:00:00Z",
  rules: [
    {
      id: "main-file",
      title: "Main file",
      description: "",
      level: "required",
      sources: [{ label: "Manual", url: "https://example.org/", quote: "A \u2014 b" }],
    },
  ],
  results: Object.fromEntries(
    catalog.entries.map(({ id }) => [`melpa/package-${id}`, { version: "1", failed: [] }]),
  ),
}
const snapshot = buildInitialSnapshot(catalog, checks)

function stubSnapshotText(text: string | null) {
  vi.stubGlobal("document", {
    getElementById: (id: string) =>
      id === initialSnapshotId && text !== null ? { textContent: text } : null,
  })
}
afterEach(() => {
  vi.unstubAllGlobals()
})

describe("initial snapshot", () => {
  it("has the default results and only their check results", () => {
    expect(snapshot).toMatchObject({
      generatedAt: catalog.generatedAt,
      totalEntries: 42,
      defaultResultCount: 40,
      sourceOptions: ["github", "melpa"],
      licenseOptions: ["MIT"],
    })
    expect(snapshot.categories).toEqual([
      { label: "All packages", topic: "", count: 42 },
      { label: "Completion", topic: "completion", count: 42 },
    ])
    expect(snapshot.entries.map(({ name }) => name)).toEqual(
      Array.from({ length: initialPageLimit }, (_, index) => `owner/package-${index + 1}`),
    )
    expect(snapshot.entries[0]?.archives).toStrictEqual([
      { name: "package-1", source: "melpa", version: searchCatalogVersion },
    ])
    expect(snapshot.checks.rules).toEqual([
      { id: "main-file", title: "Main file", description: "", level: "required" },
    ])
    expect(Object.keys(snapshot.checks.results)).toEqual(
      snapshot.entries.map(({ name }) => name.replace("owner", "melpa")),
    )
  })

  it("serializes for a script element and reads the same value back", () => {
    const text = serializeInitialSnapshot(snapshot)
    expect(text).not.toMatch(bannedSymbols)
    expect(text).not.toMatch(/[<\u2028\u2029]/)
    expect(text).toContain("\\u00b7 dots \\u30fb and \\u2014 dashes \\u003c/script>\\u2028")
    stubSnapshotText(text)
    expect(readInitialSnapshot()).toStrictEqual(snapshot)
  })

  it("is null when the page has no valid snapshot", () => {
    stubSnapshotText(null)
    expect(readInitialSnapshot()).toBeNull()
    const payload = encodeInitialSnapshot(snapshot)
    stubSnapshotText(JSON.stringify(payload))
    expect(readInitialSnapshot()).not.toBeNull()
    for (const value of [
      null,
      { ...payload, generatedAt: "yesterday" },
      { ...payload, totalEntries: -1 },
      { ...payload, defaultResultCount: "40" },
      { ...payload, categories: [{ label: "All packages", topic: "" }] },
      { ...payload, sourceOptions: ["elpa"] },
      { ...payload, licenseOptions: [null] },
      { ...payload, entries: [{ stars: 1 }] },
      { ...payload, checks: { version: "invalid" } },
    ]) {
      stubSnapshotText(JSON.stringify(value))
      expect(readInitialSnapshot()).toBeNull()
    }
    stubSnapshotText("{")
    expect(readInitialSnapshot()).toBeNull()
  })
})

describe("prerendered search page", () => {
  const stylesheet = '<link rel="stylesheet" crossorigin href="/assets/index-a.css">'
  const page = `<html><head>${stylesheet}</head><body><div id="root"></div></body></html>`
  const files = renderSite({
    origin: "https://s.conao3.com",
    index: page,
    about: page,
    scripts: ["/assets/package-a.js"],
    styles: ["/assets/index-a.css", "/assets/package-a.css"],
    catalog,
    checks,
    details: [],
  })
  const html = files.get("index.html") ?? ""

  it("shows the default results with the stylesheet of the search page", () => {
    expect(html.match(/<link rel="stylesheet"/g)).toHaveLength(1)
    expect(html).toContain(stylesheet)
    expect(html).not.toContain("package-a.css")
    expect(html.match(/<h1/g)).toHaveLength(1)
    expect(html.match(/class="package"/g)).toHaveLength(30)
    expect(html.match(/aria-label="All 1 required package checks pass"/g)).toHaveLength(30)
    expect(html).toContain('<span id="count" aria-live="polite">40 packages</span>')
    expect(html).toContain('value="archived:false fork:false"')
    expect(html).toContain("Show more packages (30 of 40)")
    expect(html).toContain("Most starred")
    expect(html).not.toMatch(bannedSymbols)
  })

  it("has the snapshot after the root element", () => {
    const [, text = ""] =
      /<\/div>\s*<script id="elispore-initial" type="application\/json">([^<]*)<\/script><\/body>/.exec(
        html,
      ) ?? []
    stubSnapshotText(text)
    expect(readInitialSnapshot()).toStrictEqual(snapshot)
    expect(files.get("about/index.html")).not.toContain(initialSnapshotId)
  })

  it("links the package stylesheet on package pages", () => {
    expect(files.get("packages/index.html")).toContain("package-a.css")
  })
})
