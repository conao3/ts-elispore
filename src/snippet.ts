import type { SearchEntry } from "./catalog-types"
import { matchingPackage, type Filter } from "./query"

export type SnippetFormat = "leaf" | "use-package"
export type SnippetMethod = "vc" | "archive"

export function installationSnippet(
  entry: SearchEntry,
  format: SnippetFormat = "leaf",
  filters: Filter[] = [],
  method: SnippetMethod = "vc",
) {
  return installationExample(entry, format, filters, method).code
}

function packageSymbol(name: string): string {
  return /^(?:[+-]?\d|[+-]?\.\d)/.test(name) ? `\\${name}` : name
}

export function installationExample(
  entry: SearchEntry,
  format: SnippetFormat,
  filtersOrName: Filter[] | string,
  method: SnippetMethod,
) {
  const name =
    typeof filtersOrName === "string" ? filtersOrName : matchingPackage(entry, filtersOrName)
  const sameName = (pkg: { name: string }) => pkg.name.toLowerCase() === name.toLowerCase()
  const archives = entry.archives?.filter(sameName) ?? []
  const elpa = archives.filter((pkg) => pkg.source !== "melpa")
  const firstElpa = elpa[0]
  const hasArchive = firstElpa !== undefined
  if (!name || name === ".")
    return {
      code: null,
      note: "No package name is available for an installation example.",
      hasArchive,
    }
  if (method === "archive" && firstElpa) {
    return { code: `(${format} ${packageSymbol(firstElpa.name)}\n  :ensure t)`, hasArchive }
  }
  const recipe = entry.melpaRecipes?.find(sameName)
  const melpa = archives.find((pkg) => pkg.source === "melpa")
  const melpaGit = melpa?.gitUrl
  const url =
    melpaGit ??
    elpa.find((pkg) => pkg.gitUrl)?.gitUrl ??
    (archives.length === 0 ? entry.url : undefined)
  if (!url) {
    const note =
      recipe && !["git", "github", "gitlab", "codeberg", "sourcehut"].includes(recipe.fetcher)
        ? `This package uses ${recipe.fetcher}; :vc requires Git.`
        : "No Git repository URL is available for :vc."
    return { code: null, note, hasArchive }
  }
  const options = [`:url ${JSON.stringify(url)}`]
  if (recipe && (!melpa || melpaGit)) {
    if (recipe.branch) options.push(`:branch ${JSON.stringify(recipe.branch)}`)
    if (recipe.lispDir) options.push(`:lisp-dir ${JSON.stringify(recipe.lispDir)}`)
  }
  return { code: `(${format} ${packageSymbol(name)}\n  :vc (${options.join(" ")}))`, hasArchive }
}

export function tokenizeSnippet(code: string) {
  return (
    code.match(/"(?:\\.|[^"\\])*"|:[\w-]+|\b(?:leaf|use-package)\b|[()]|[^"():]+|./g) ?? []
  ).map((text) => ({
    text,
    kind: text.startsWith('"')
      ? "string"
      : text.startsWith(":")
        ? "keyword"
        : text === "leaf" || text === "use-package"
          ? "form"
          : text === "(" || text === ")"
            ? "paren"
            : "plain",
  }))
}
