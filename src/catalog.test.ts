import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { expect, test } from "vite-plus/test"
import { safeUrl } from "../scripts/package-archives"
import { buildAboutHtml, escapeHtml, serializeJsonLd } from "../vite.config"
import { archivePackageSchema, catalogSchema, normalizeSafeUrl, type Entry } from "./catalog"
import { checkPrefix, parseQuery, searchEntries, setQualifier } from "./query"
import { installationExample } from "./snippet"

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

test("applies and removes explicit archived and fork filtering", () => {
  expect(searchEntries([{ ...entry, archived: true }], "archived:false", "stars")).toEqual([])
  expect(searchEntries([{ ...entry, archived: true }], "", "stars")).toHaveLength(1)
  expect(searchEntries([{ ...entry, fork: true }], "fork:false", "stars")).toEqual([])
  expect(searchEntries([{ ...entry, fork: true }], "fork:true", "stars")).toHaveLength(1)
  expect(searchEntries([{ ...entry, fork: true }], "", "stars")).toHaveLength(1)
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

test("matches normalized topic aliases without substring matching", () => {
  const theme = { ...entry, topics: ["emacs-themes", "dark-theme"] }
  const mode = { ...second, topics: ["emacs-mode"] }
  for (const query of ["topic:theme", "topic:EMACS-THEMES", "topic:color-theme"]) {
    expect(searchEntries([theme, mode], query, "stars")).toEqual([theme])
  }
  expect(searchEntries([theme, mode], "topic:major-mode", "stars")).toEqual([mode])
  expect(searchEntries([entry, second], "topic:action", "stars")).toEqual([second])
  expect(searchEntries([entry], "topic:complete", "stars")).toEqual([])
  expect(searchEntries([{ ...entry, topics: [] }], "topic:theme", "stars")).toEqual([])
})

test("combines licenses with OR while retaining other filters", () => {
  const mit = { ...second, license: "MIT" }
  const unknown = { ...entry, license: null }
  const entries = [entry, mit, unknown]
  expect(searchEntries(entries, "license:gpl-3.0 license:mit", "stars")).toEqual([entry, mit])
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

test("combines multiple owners with OR and intersects with repo", () => {
  expect(searchEntries([entry, second], "user:minad user:oantolin", "stars")).toEqual([
    entry,
    second,
  ])
  expect(
    searchEntries([entry, second], "user:minad user:oantolin repo:oantolin/embark", "stars"),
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
    "fork:yes",
    "pushed:yesterday",
  ])
    expect(() => parseQuery(query)).toThrow()
})

test("quotes values added through controls", () => {
  expect(setQualifier("user:minad", "language", "Emacs Lisp")).toBe(
    'user:minad language:"Emacs Lisp"',
  )
})

test("rejects non-web links and aligns safeUrl with gitUrl protocol and username rules", () => {
  for (const url of [
    "javascript:alert(1)",
    "file:///tmp/package",
    "https://user:secret@github.com/owner/repo",
    "https://user@github.com/owner/repo",
  ])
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

  const gitProtocols = ["http:", "https:", "git:", "ssh:"]
  expect(safeUrl("ssh://git@github.com/owner/repo.git", gitProtocols)).toBe(
    "ssh://git@github.com/owner/repo.git",
  )
  expect(normalizeSafeUrl("ssh://git@github.com/owner/repo.git", gitProtocols)).toBe(
    "ssh://git@github.com/owner/repo.git",
  )
  expect(
    archivePackageSchema.safeParse({
      name: "demo",
      source: "melpa",
      gitUrl: "ssh://git@github.com/owner/repo.git",
    }).success,
  ).toBe(true)
  for (const badGitUrl of [
    "https://git@github.com/owner/repo.git",
    "ssh://git:password@github.com/owner/repo.git",
  ]) {
    expect(safeUrl(badGitUrl, gitProtocols)).toBeUndefined()
    expect(
      archivePackageSchema.safeParse({
        name: "demo",
        source: "melpa",
        gitUrl: badGitUrl,
      }).success,
    ).toBe(false)
  }
})

test("escapes /about/ HTML once, escapes < in JSON-LD, and asserts all 6 head replacements", () => {
  expect(escapeHtml(`A & B <script>"x"</script>`)).toBe(
    "A &amp; B &lt;script&gt;&quot;x&quot;&lt;/script&gt;",
  )
  expect(serializeJsonLd({ text: "</script><script>" })).toBe(
    '{"text":"\\u003c/script>\\u003cscript>"}',
  )
  const indexHtml = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8")
  const preloads = ["catalog-search-a", "checks-search-b"]
    .map(
      (name) =>
        `<link rel="preload" href="/assets/${name}.json" as="fetch" crossorigin fetchpriority="low">`,
    )
    .join("\n")
  const versions = '<meta name="elispore-checks-versions" content="/assets/checks-versions-c.json">'
  const module = '<script type="module" crossorigin src="/assets/index-a.js"></script>'
  const builtHtml = indexHtml.replace(
    "</head>",
    () =>
      `${preloads}\n${versions}\n${module}\n<link rel="modulepreload" href="/assets/b.js">\n</head>`,
  )
  const aboutHtml = buildAboutHtml(builtHtml, {
    kind: "app",
    checksHref: "/checks.json",
    chunkHref: "/assets/about-a.js",
  })
  expect(aboutHtml).toContain('content="About Elispore &amp; Package Checks"')
  expect(aboutHtml).not.toContain("&amp;amp;")
  expect(aboutHtml.match(/as="fetch"/g)).toHaveLength(1)
  expect(aboutHtml).toContain('<link rel="preload" href="/checks.json" as="fetch"')
  expect(aboutHtml).toContain(module)
  expect(aboutHtml).toContain('<link rel="modulepreload" crossorigin href="/assets/about-a.js" />')
  const staticHtml = buildAboutHtml(builtHtml, { kind: "static" })
  expect(staticHtml).toContain('content="About Elispore &amp; Package Checks"')
  expect(staticHtml).not.toMatch(/as="fetch"|modulepreload|\/assets\//)
  for (const html of [aboutHtml, staticHtml])
    expect(html).not.toMatch(/preconnect|checks-versions|fetchpriority/)
  expect(() => buildAboutHtml(indexHtml, { kind: "static" })).toThrow(
    /Expected 2 search data preload/,
  )
  expect(() =>
    buildAboutHtml("<html><head><title>Only title</title></head></html>", { kind: "static" }),
  ).toThrow(/Expected 1 meta\[name="description"\]/)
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
})

test("generates a leaf VC declaration", () => {
  expect(installationExample(entry, "leaf", [], "vc").code).toBe(
    '(leaf vertico\n  :vc (:url "https://github.com/minad/vertico"))',
  )
})

test("removes the repository .el suffix for the leaf name", () => {
  expect(
    installationExample(
      {
        ...entry,
        name: "conao3/leaner-ts-mode.el",
        url: "https://github.com/conao3/leaner-ts-mode.el",
      },
      "leaf",
      [],
      "vc",
    ).code,
  ).toBe('(leaf leaner-ts-mode\n  :vc (:url "https://github.com/conao3/leaner-ts-mode.el"))')
})

test("generates a use-package VC declaration when selected", () => {
  expect(installationExample(entry, "use-package", [], "vc").code).toBe(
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
  expect(
    installationExample(imported, "leaf", parseQuery('repo:owner/monorepo "PKG-MODE"'), "vc").code,
  ).toBe(`(leaf pkg-mode\n  ${options})`)
  expect(installationExample(imported, "use-package", parseQuery("mode"), "vc").code).toBe(
    `(use-package pkg-mode\n  ${options})`,
  )
  for (const filters of [parseQuery("repo:owner/monorepo"), parseQuery("pkg")]) {
    expect(installationExample(imported, "leaf", filters, "vc").code).toBe(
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
    expect(installationExample(imported, "leaf", parseQuery(query), "vc").code).toBe(
      `(leaf ${name}\n  :vc (:url "https://github.com/minad/vertico"))`,
    )
  }
})
