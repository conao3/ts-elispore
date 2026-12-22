import { describe, expect, it } from "vite-plus/test"
import { githubOnlyRepositories } from "../scripts/checks.ts"
import type { Entry } from "./catalog.ts"
import { checkScore, checksSchema, entryChecks, type PackageCheck } from "./checks.ts"
import { parseQuery } from "./query.ts"
import { matchingPackage } from "./snippet.ts"

function entry(name: string, sources?: Entry["sources"]): Entry {
  return {
    id: 1,
    name,
    sources,
    description: "",
    url: "https://github.com/" + name,
    topics: [],
    license: null,
    language: "Emacs Lisp",
  }
}

describe("checker GitHub inputs", () => {
  it("uses exact catalog names, includes unbuilt MELPA GitHub recipes, and excludes built archive entries", () => {
    const unbuiltMonorepo: Entry = {
      ...entry("owner/monorepo", ["github", "melpa"]),
      melpaRecipes: [{ name: "unbuilt-subpkg", fetcher: "github", repo: "owner/monorepo" }],
      archives: [{ name: "unbuilt-subpkg", source: "melpa" }],
    }
    const builtMelpa: Entry = {
      ...entry("owner/built", ["github", "melpa"]),
      melpaRecipes: [{ name: "built-pkg", fetcher: "github", repo: "owner/built" }],
      archives: [{ name: "built-pkg", source: "melpa", version: "20260101.1" }],
    }
    expect(
      githubOnlyRepositories([
        entry("Zed/emacs-Thing.el", ["github"]),
        entry("alice/thing", ["github"]),
        entry("alice/thing", ["github"]),
        entry("archive/thing", ["github", "melpa"]),
        unbuiltMonorepo,
        builtMelpa,
        entry("gnu/thing", ["gnu-elpa"]),
        entry("unknown/thing"),
      ]),
    ).toEqual(["Zed/emacs-Thing.el", "alice/thing", "owner/monorepo"])

    const report = checksSchema.parse({
      version: 7,
      generatedAt: "2026-12-22T00:00:00Z",
      rules: [
        {
          id: "main-file",
          title: "Main file",
          description: "Has main file",
          level: "required",
          sources: [{ label: "Doc", url: "https://example.org/main", quote: "Quote." }],
        },
        {
          id: "footer",
          title: "Footer",
          description: "Has footer",
          level: "required",
          sources: [{ label: "Doc", url: "https://example.org/footer", quote: "Quote." }],
        },
      ],
      results: {
        "github/owner/monorepo": { version: "etag-1", failed: ["footer"] },
        "melpa/eri": { version: "1.0", failed: ["footer"] },
        "melpa/annotation": { version: "1.0", failed: [] },
      },
    })
    expect(entryChecks(unbuiltMonorepo, report).map((p) => p.key)).toEqual([
      "github/owner/monorepo",
    ])

    // Score follows matchingPackage when filtering by package:annotation
    const agdaEntry: Entry = {
      ...entry("agda/agda", ["github", "melpa"]),
      archives: [
        { name: "eri", source: "melpa", version: "1.0" },
        { name: "annotation", source: "melpa", version: "1.0" },
      ],
      melpaRecipes: [
        { name: "eri", fetcher: "github", repo: "agda/agda" },
        { name: "annotation", fetcher: "github", repo: "agda/agda" },
      ],
    }
    const agdaChecks: PackageCheck[] = entryChecks(agdaEntry, report)
    expect(checkScore(agdaChecks, report.rules)).toEqual({ passed: 1, total: 2 })
    const preferred = matchingPackage(agdaEntry, parseQuery("package:annotation"))
    expect(preferred).toBe("annotation")
    expect(checkScore(agdaChecks, report.rules, preferred)).toEqual({ passed: 2, total: 2 })
  })

  it("accepts an empty catalog", () => {
    expect(githubOnlyRepositories([])).toEqual([])
  })
})
