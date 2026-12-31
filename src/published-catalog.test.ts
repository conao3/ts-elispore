import { fileURLToPath } from "node:url"
import { expect, test } from "vite-plus/test"
import { publishedCatalog } from "../scripts/catalog-import"
import { catalogSchema, type Entry } from "./catalog"
import { parseQuery, searchEntries } from "./query"
import { installationSnippet } from "./snippet"

const sampleEntry: Entry = {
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

const published = catalogSchema.parse(
  JSON.parse(publishedCatalog(fileURLToPath(new URL("..", import.meta.url)))),
)
const ada = published.entries.find((item) => item.name === "ada-mode")!

test("does not treat unknown repository activity as zero stars or an early push, while defaulting missing archived and fork to false", () => {
  expect(ada.stars).toBeUndefined()
  expect(ada.updated).toBeUndefined()
  expect(ada.archived).toBeUndefined()
  expect(ada.fork).toBeUndefined()
  for (const query of ["stars:0", "pushed:<2026-01-01", "archived:true", "fork:true"]) {
    expect(searchEntries([ada], query, "stars")).toEqual([])
    expect(searchEntries([ada], `-${query}`, "stars")).toEqual([ada])
  }
  expect(searchEntries([ada], "archived:false", "stars")).toEqual([ada])
  expect(searchEntries([ada], "-archived:false", "stars")).toEqual([])
  expect(searchEntries([ada], "fork:false", "stars")).toEqual([ada])
  expect(searchEntries([ada], "-fork:false", "stars")).toEqual([])
  const known = { ...sampleEntry, stars: 0, updated: "2025-01-01T00:00:00Z" }
  for (const sort of ["stars", "updated"])
    expect(searchEntries([ada, known], "", sort)).toEqual([known, ada])
})

test("does not use package names as repository identities or owners", () => {
  expect(ada.ownerType).toBeUndefined()
  for (const query of ["user:ada-mode", "org:ada-mode", "repo:ada-mode"]) {
    expect(searchEntries([ada], query, "stars")).toEqual([])
    expect(searchEntries([ada], `-${query}`, "stars")).toEqual([ada])
  }
  expect(searchEntries([ada], "ada-mode source:gnu-elpa", "stars")).toEqual([ada])
})

test.each([
  ["annotation", "agda/agda", "", "src/data/emacs-mode"],
  ["compile-multi-embark", "mohkale/compile-multi", "", "extensions/compile-multi-embark"],
  ["elnode", "jcaw/elnode", "melpa", ""],
  ["ess", "emacs-ess/ESS", "", "lisp"],
  ["easysession", "jamescherti/easysession.el", "", ""],
  ["guava-themes", "bormoge/guava-themes", "", ""],
  ["treemacs", "Alexander-Miller/treemacs", "", "src/elisp"],
  ["cider", "clojure-emacs/cider", "", "lisp"],
  ["project-persist", "rdallasgray/project-persist", "", "lib"],
])(
  "generates the installation example from the real %s recipe",
  (name, repository, branch, directory) => {
    const found = published.entries.find((item) => item.name === repository)!
    const melpa = found.melpaRecipes?.find((recipe) => recipe.name === name)
    expect(melpa).toBeDefined()
    const imported = {
      ...found,
      melpaRecipes: [{ name: "other-package", fetcher: "github" }, melpa!],
    }
    const options = [
      `:url "https://github.com/${repository}"`,
      ...(branch ? [`:branch "${branch}"`] : []),
      ...(directory ? [`:lisp-dir "${directory}"`] : []),
    ]
    expect(installationSnippet(imported, "leaf", parseQuery(name))).toBe(
      `(leaf ${name}\n  :vc (${options.join(" ")}))`,
    )
  },
)
