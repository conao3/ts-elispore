import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, test } from "vite-plus/test"
import { packagePageNames } from "./components/package-row-details"
import {
  packageDescription,
  PackageIndex,
  PackagePage,
  type PackagePageData,
  packageSummary,
} from "./package-page"
import { sitemap } from "./prerender"

const page = (name: string, summary: string, commands = 0): PackagePageData => ({
  details: {
    name,
    source: "melpa",
    version: "1",
    commentary: [],
    commentaryWords: 0,
    commands: Array.from({ length: commands }, (_, i): [string, string] => [`c${i}`, ""]),
    options: [],
    requires: [],
    dependentCount: 0,
    dependents: [],
    keywords: [],
  },
  entry: {
    id: 1,
    name: `o/${name}`,
    description: "",
    url: `https://github.com/o/${name}`,
    topics: [],
    license: null,
    language: null,
    archives: [{ name, source: "melpa", version: "1", summary }],
  },
  checks: { version: 1, generatedAt: "2026-12-24T00:00:00Z", rules: [], results: {} },
})

test("ends the summary with one punctuation mark", () => {
  expect(packageDescription(page("a", "Select windows.", 1))).toBe(
    "Select windows. Install a in Emacs with leaf or use-package, and see its 1 command.",
  )
  expect(packageDescription(page("a", "ASCII boxes unlimited!"))).toMatch(
    /^ASCII boxes unlimited! /,
  )
  expect(packageDescription(page("a", "Fully awesome.."))).toMatch(/^Fully awesome\.\. Install/)
  expect(packageDescription(page("a", ""))).toMatch(/^Install a /)
})

test("removes extra spaces and symbol quotes", () => {
  expect(packageSummary(page("a", "Isearch with an overview.  Oh, man!"))).toBe(
    "Isearch with an overview. Oh, man!",
  )
  expect(packageDescription(page("a", "Zap to char using `avy'"))).toMatch(
    /^Zap to char using avy\. /,
  )
})

test("shortens the summary instead of the setup sentence", () => {
  const long = packageDescription(page("a", "word ".repeat(40), 3))
  expect(long.length).toBeLessThanOrEqual(160)
  expect(long).toMatch(/word… Install a in Emacs with leaf or use-package\.$/)
  // The counts go first.
  const medium = packageDescription(page("a", "word ".repeat(20), 3))
  expect(medium).toMatch(/word\. Install a in Emacs with leaf or use-package\.$/)
})

test("does not install a package with its own macro", () => {
  expect(packageDescription(page("leaf", "Macro"))).toBe(
    "Macro. Install leaf in Emacs with use-package.",
  )
})

const render = (data: PackagePageData) => renderToStaticMarkup(createElement(PackagePage, data))

test("shows an archive example that does not use the package's own macro", () => {
  expect(render(page("a", "Macro"))).toContain("(use-package a\n  :ensure t)")
  expect(render(page("leaf", "Macro"))).toContain("(use-package leaf\n  :ensure t)")
  const html = render(page("use-package", "Macro"))
  expect(html).toContain("(leaf use-package\n  :ensure t)")
  expect(html).not.toContain("(use-package use-package")
})

test("links each group of the package index to its heading", () => {
  const names = ["0x0", "avy", "Buttercup", "bbdb"]
  const html = renderToStaticMarkup(
    createElement(PackageIndex, { pages: names.map((name) => page(name, "Summary")) }),
  )
  const links = [...html.matchAll(/<a href="#(letter-[^"]*)">([^<]*)<\/a>/g)]
  const headings = [...html.matchAll(/<h2 id="(letter-[^"]*)">([^<]*)<\/h2>/g)]
  const groups = [
    ["letter-other", "#"],
    ["letter-a", "A"],
    ["letter-b", "B"],
  ]
  expect(links.map(([, id, letter]) => [id, letter])).toEqual(groups)
  expect(headings.map(([, id, letter]) => [id, letter])).toEqual(groups)
})

test("lists the pages in the sitemap by address only", () => {
  const xml = sitemap(["https://example.org/a/", "https://example.org/b/"])
  expect(xml.match(/<loc>[^<]*<\/loc>/g)).toEqual([
    "<loc>https://example.org/a/</loc>",
    "<loc>https://example.org/b/</loc>",
  ])
  expect(xml).not.toContain("lastmod")
})

const withLicense = (license: string | null) => {
  const data = page("a", "Macro")
  return render({ ...data, entry: { ...data.entry, license } })
}

test("shows the license only when it is known", () => {
  expect(withLicense("MIT")).toContain("<dt>License</dt><dd>MIT</dd>")
  expect(withLicense("NOASSERTION")).not.toContain("<dt>License</dt>")
  expect(withLicense(null)).not.toContain("<dt>License</dt>")
})

const samplePackagePages = new Set(["embark", "magit", "magit-section"])
const hasSamplePage = (name: string) => samplePackagePages.has(name)

test("collects package page links across multi-package entries with preferred first", () => {
  const embark = {
    ...page("embark", "Summary").entry,
    name: "oantolin/embark",
    archives: [
      { name: "avy-embark-collect", source: "melpa" as const, version: "1", summary: "" },
      { name: "embark", source: "melpa" as const, version: "1", summary: "" },
    ],
  }
  expect(packagePageNames(embark, "avy-embark-collect", hasSamplePage)).toEqual(["embark"])
  const magit = {
    ...page("magit", "Summary").entry,
    name: "magit/magit",
    archives: [
      { name: "magit", source: "melpa" as const, version: "1", summary: "" },
      { name: "magit-section", source: "melpa" as const, version: "1", summary: "" },
      { name: "git-commit", source: "melpa" as const, version: "1", summary: "" },
    ],
  }
  expect(packagePageNames(magit, "magit", hasSamplePage)).toEqual(["magit", "magit-section"])
  expect(packagePageNames(magit, "magit-section", hasSamplePage)).toEqual([
    "magit-section",
    "magit",
  ])
  expect(packagePageNames(page("none", "Summary").entry, "none", hasSamplePage)).toEqual([])
})
