import { expect, test } from "vite-plus/test"
import { countCatalogTopics, deriveCategories, deriveLicenseOptions } from "./categories"

test("ignores inherited names in category label lookup", () => {
  expect(deriveCategories([], ["__proto__", "constructor"]).slice(1)).toEqual([
    { label: "__proto__", topic: "__proto__", count: 0 },
    { label: "Constructor", topic: "constructor", count: 0 },
  ])
  expect(deriveCategories([{ topics: ["__proto__", "constructor"] }]).slice(1)).toEqual([
    { label: "__proto__", topic: "__proto__", count: 1 },
    { label: "Constructor", topic: "constructor", count: 1 },
  ])
})

test("preserves acronym casing in category labels", () => {
  expect(
    deriveCategories([
      { topics: ["html", "lsp", "ai", "css", "json", "yaml", "sql", "latex", "git"] },
    ])
      .slice(1)
      .map((c) => c.label),
  ).toEqual(["AI", "CSS", "Git", "HTML", "JSON", "LaTeX", "LSP", "SQL", "YAML"])
})

test("ranks informative topics by repository count and humanizes labels", () => {
  const entries = [
    { topics: ["emacs", "org-mode", "org-mode", "python"] },
    { topics: ["org-mode", "emacs-theme"] },
  ]
  const counts = countCatalogTopics(entries)
  expect(deriveCategories(entries, [], counts)).toEqual([
    { label: "All packages", topic: "", count: 2 },
    { label: "Org mode", topic: "org-mode", count: 2 },
    { label: "Python", topic: "python", count: 1 },
    { label: "Themes", topic: "theme", count: 1 },
  ])
})

test("limits the default topics to ten with deterministic ties", () => {
  const entries = Array.from({ length: 12 }, (_, i) => ({
    topics: [`topic-${String(i).padStart(2, "0")}`],
  }))
  expect(
    deriveCategories(entries)
      .slice(1)
      .map((c) => c.topic),
  ).toEqual(entries.slice(0, 10).map((e) => e.topics[0]))
})

test("appends selected rare, generic, and unknown topics without duplicates", () => {
  expect(
    deriveCategories(
      [{ topics: ["emacs", "org-mode"] }],
      ["emacs", "unknown", "org-mode", "unknown"],
    ).slice(1),
  ).toEqual([
    { label: "Org mode", topic: "org-mode", count: 1 },
    { label: "Emacs", topic: "emacs", count: 1 },
    { label: "Unknown", topic: "unknown", count: 0 },
  ])
})

test("labels selected topics as written while keeping normalized keys and counts", () => {
  const entries = [
    ...Array.from({ length: 10 }, (_, i) => ({ topics: [`topic-${i}`, `topic-${i}-extra`] })),
    ...Array.from({ length: 10 }, (_, i) => ({ topics: [`topic-${i}`] })),
    { topics: ["macos"] },
  ]
  expect(
    deriveCategories(entries, ["macos", "Emacs-Key-Bindings", "topic-1s", "lsps"]).slice(11),
  ).toEqual([
    { label: "Macos", topic: "maco", count: 1 },
    { label: "Key bindings", topic: "key-binding", count: 0 },
    { label: "LSP", topic: "lsp", count: 0 },
  ])
})

test("merges topic variants and counts each repository once", () => {
  expect(
    deriveCategories(
      [
        { topics: ["emacs-theme", "dark-theme", "themes", "emacs-mode", "major-mode"] },
        { topics: ["color-theme", "light-theme", "emacs-themes"] },
      ],
      ["EMACS-THEMES", "mode"],
    ),
  ).toEqual([
    { label: "All packages", topic: "", count: 2 },
    { label: "Themes", topic: "theme", count: 2 },
    { label: "Major modes", topic: "major-mode", count: 1 },
  ])
})

test("handles an empty catalog and empty topic lists", () => {
  expect(deriveCategories([])).toEqual([{ label: "All packages", topic: "", count: 0 }])
  expect(deriveCategories([{ topics: [] }])).toEqual([
    { label: "All packages", topic: "", count: 1 },
  ])
})

test("derives top licenses in single pass, excludes NOASSERTION, and breaks ties lexicographically", () => {
  const entries = [
    { license: "NOASSERTION" },
    { license: "NOASSERTION" },
    { license: "NOASSERTION" },
    { license: null },
    { license: "MIT" },
    { license: "MIT" },
    { license: "GPL-3.0-or-later" },
    { license: "Apache-2.0" },
    { license: "BSD-3-Clause" },
    { license: "MPL-2.0" },
    { license: "ISC" },
  ]
  expect(deriveLicenseOptions(entries)).toEqual([
    "MIT",
    "Apache-2.0",
    "BSD-3-Clause",
    "GPL-3.0-or-later",
    "ISC",
  ])
})
