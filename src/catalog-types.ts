import {
  invalid,
  parseArray,
  parseCalendarDate,
  parseCount,
  parseRecord,
  parseString,
  parseText,
  parseUtcDateTime,
} from "./validate.ts"

export const archiveSources = ["melpa", "gnu-elpa", "nongnu-elpa"] as const
export const allSources = ["github", ...archiveSources] as const
export type ArchiveSource = (typeof archiveSources)[number]
export type Source = (typeof allSources)[number]
export const sourceLabels: Record<Source, string> = {
  github: "GitHub search",
  melpa: "MELPA",
  "gnu-elpa": "GNU ELPA",
  "nongnu-elpa": "NonGNU ELPA",
}
export const packageNamePattern = /^[a-zA-Z0-9@][a-zA-Z0-9@+_.-]*$/
export const repositoryNamePattern = /^[a-z0-9-]+\/[a-z0-9_.-]+$/i
export const webProtocols = ["https:", "http:"] as const
export const gitProtocols = ["https:", "http:", "git:", "ssh:"] as const

export type ArchivePackage = {
  name: string
  source: ArchiveSource
  summary?: string | undefined
  version?: string | undefined
  url?: string | undefined
  gitUrl?: string | undefined
}
export type MelpaRecipe = {
  name: string
  fetcher: string
  repo?: string | undefined
  url?: string | undefined
  branch?: string | undefined
  commit?: string | undefined
  files?: string | undefined
  lispDir?: string | undefined
}
export type Entry = {
  id: number
  name: string
  description: string
  url: string
  stars?: number | undefined
  updated?: string | undefined
  archived?: boolean | undefined
  fork?: boolean | undefined
  topics: string[]
  license: string | null
  language: string | null
  ownerType?: "User" | "Organization" | undefined
  packageName?: string | undefined
  melpaRecipes?: MelpaRecipe[] | undefined
  archives?: ArchivePackage[] | undefined
  sources?: Source[] | undefined
}
export type Catalog = {
  generatedAt: string
  sources: string[]
  entries: Entry[]
}
/** An entry of the search page, which identifies entries by their unique `name`. */
export type SearchEntry = Omit<Entry, "id">
export type SearchCatalog = Omit<Catalog, "entries"> & { entries: SearchEntry[] }

export function isArchiveSource(value: string): value is ArchiveSource {
  return archiveSources.some((source) => source === value)
}

export function isSource(value: string): value is Source {
  return allSources.some((source) => source === value)
}

export function isPackageName(value: string): boolean {
  return packageNamePattern.test(value)
}

export function normalizeSafeUrl(
  value?: string,
  protocols: readonly string[] = webProtocols,
): string | undefined {
  const url = value ? URL.parse(value) : null
  if (!url || !protocols.includes(url.protocol) || url.password) return undefined
  if (url.username) {
    if (url.protocol !== "ssh:" || !/^[a-zA-Z0-9._-]+$/.test(url.username)) {
      return undefined
    }
  }
  return url.href
}

/** Whether the entry is a repository on GitHub, for a URL that the catalog accepts. */
export function isGithubRepository(entry: Pick<Entry, "name" | "url">): boolean {
  return (
    repositoryNamePattern.test(entry.name) && /^https?:\/\/github\.com(?:\/|$)/i.test(entry.url)
  )
}

/**
 * The version of every archive package in a parsed search catalog. The search page needs to know
 * only that the archive has built the package.
 */
export const searchCatalogVersion = "*"

const defaultLanguage = "Emacs Lisp"
const defaultArchiveSource = "melpa"

/** The package name that a repository or package name suggests. */
export function repositoryPackageName(name: string): string {
  return name.slice(name.lastIndexOf("/") + 1).replace(/\.el$/i, "")
}

export function inferredPackageName(entry: Pick<Entry, "name" | "packageName">): string {
  return entry.packageName ?? repositoryPackageName(entry.name)
}

type SearchArchivePackage = {
  /** Absent when it is the inferred package name of the entry. */
  name?: string
  /** Absent for `melpa`. */
  source?: ArchiveSource
  /** Set when the archive has no version of the package. */
  unbuilt?: true
  /** Absent when it is the URL of the entry, and null when the package has no Git URL. */
  gitUrl?: string | null
}
type SearchMelpaRecipe = {
  /** Absent when it is the inferred package name of the entry. */
  name?: string
  /** Absent for `github`. */
  fetcher?: string
  branch?: string
  lispDir?: string
}
type SearchCatalogEntry = {
  name: string
  /** Absent when it is empty. */
  description?: string
  /** Absent when the entry is the GitHub repository in `name`. */
  url?: string
  stars?: number
  /** The UTC date of the last push. */
  updated?: string
  archived?: true
  fork?: true
  /** Absent when there are none. */
  topics?: string[]
  /** Absent when it is unknown. */
  license?: string
  /** Absent for Emacs Lisp, and null when it is unknown. */
  language?: string | null
  ownerType?: "Organization"
  /** Absent when the name of the entry suggests it. */
  packageName?: string
  melpaRecipes?: SearchMelpaRecipe[]
  archives?: SearchArchivePackage[]
  /** Absent when it is only `melpa`, and null when the entry has no list. */
  sources?: Source[] | null
}
export type SearchCatalogPayload = {
  generatedAt: string
  sources: string[]
  entries: SearchCatalogEntry[]
}

function githubRepositoryUrl(name: string): string {
  return `https://github.com/${name}`
}

function encodeSearchEntry(entry: SearchEntry): SearchCatalogEntry {
  const { name, description, url, stars, updated, topics, license, language, sources } = entry
  const inferredName = inferredPackageName(entry)
  const packageName = (value: string) => (value === inferredName ? {} : { name: value })
  return {
    name,
    ...(description && { description }),
    ...((!repositoryNamePattern.test(name) || url !== githubRepositoryUrl(name)) && { url }),
    ...(stars !== undefined && { stars }),
    ...(updated !== undefined && { updated: updated.slice(0, 10) }),
    ...(entry.archived && { archived: true }),
    ...(entry.fork && { fork: true }),
    ...(topics.length > 0 && { topics }),
    ...(license !== null && { license }),
    ...(language !== defaultLanguage && { language }),
    ...(entry.ownerType === "Organization" && { ownerType: entry.ownerType }),
    ...(inferredName !== repositoryPackageName(name) && { packageName: inferredName }),
    ...(entry.melpaRecipes && {
      melpaRecipes: entry.melpaRecipes.map(({ name: recipe, fetcher, branch, lispDir }) => ({
        ...packageName(recipe),
        ...(fetcher !== "github" && { fetcher }),
        ...(branch !== undefined && { branch }),
        ...(lispDir !== undefined && { lispDir }),
      })),
    }),
    ...(entry.archives && {
      archives: entry.archives.map(({ name: pkg, source, version, gitUrl }) => ({
        ...packageName(pkg),
        ...(source !== defaultArchiveSource && { source }),
        ...(!version && { unbuilt: true }),
        ...(gitUrl !== url && { gitUrl: gitUrl ?? null }),
      })),
    }),
    ...(!(sources?.length === 1 && sources[0] === defaultArchiveSource) && {
      sources: sources ?? null,
    }),
  }
}

function requireUniqueNames(entries: readonly { name: string }[]) {
  if (new Set(entries.map(({ name }) => name)).size !== entries.length)
    invalid("duplicate entry name")
}

/** The fields of the search page, without those that `parseSearchCatalogPayload` restores. */
export function encodeSearchCatalog(catalog: SearchCatalog): SearchCatalogPayload {
  requireUniqueNames(catalog.entries)
  return {
    generatedAt: catalog.generatedAt,
    sources: catalog.sources,
    entries: catalog.entries.map(encodeSearchEntry),
  }
}

function parsePackageName(value: unknown, field: string): string {
  const name = parseString(value, field)
  return isPackageName(name) ? name : invalid(field)
}

function parseEntryName(value: unknown, field: string): string {
  const name = parseString(value, field)
  return repositoryNamePattern.test(name) || isPackageName(name) ? name : invalid(field)
}

function parseUrl(value: unknown, field: string, protocols: readonly string[]): string {
  const url = parseString(value, field)
  return normalizeSafeUrl(url, protocols) === undefined ? invalid(field) : url
}

export function parseSource(value: unknown, field: string): Source {
  const source = parseString(value, field)
  return isSource(source) ? source : invalid(field)
}

/** Accept only `true`, since the payload leaves out the default. */
function parseFlag(value: unknown, field: string): true {
  return value === true ? value : invalid(field)
}

function parseArchivePackage(
  value: unknown,
  inferredName: string,
  entryUrl: string,
): ArchivePackage {
  const input = parseRecord(value, "archive package")
  const { name = inferredName, source = defaultArchiveSource } = input
  const pkg: ArchivePackage = {
    name: parsePackageName(name, "archive package name"),
    source:
      typeof source === "string" && isArchiveSource(source) ? source : invalid("archive source"),
  }
  if (input.unbuilt === undefined) pkg.version = searchCatalogVersion
  else parseFlag(input.unbuilt, "unbuilt archive package")
  if (input.gitUrl === undefined) pkg.gitUrl = entryUrl
  else if (input.gitUrl !== null) {
    pkg.gitUrl = parseUrl(input.gitUrl, "archive Git URL", gitProtocols)
  }
  return pkg
}

function parseMelpaRecipe(value: unknown, inferredName: string): MelpaRecipe {
  const input = parseRecord(value, "MELPA recipe")
  const { name = inferredName } = input
  const recipe: MelpaRecipe = {
    name: parsePackageName(name, "MELPA recipe name"),
    fetcher:
      input.fetcher === undefined ? "github" : parseText(input.fetcher, "MELPA recipe fetcher"),
  }
  if (input.branch !== undefined) recipe.branch = parseText(input.branch, "MELPA recipe branch")
  if (input.lispDir !== undefined) {
    recipe.lispDir = parseString(input.lispDir, "MELPA recipe Lisp directory")
  }
  return recipe
}

function parseEntryUrl(value: unknown, name: string): string {
  if (value !== undefined) return parseUrl(value, "entry URL", webProtocols)
  return repositoryNamePattern.test(name) ? githubRepositoryUrl(name) : invalid("entry URL")
}

function parseEntry(value: unknown): SearchEntry {
  const input = parseRecord(value, "entry")
  const name = parseEntryName(input.name, "entry name")
  const url = parseEntryUrl(input.url, name)
  const { description = "", topics = [], license, language = defaultLanguage } = input
  const entry: SearchEntry = {
    name,
    description: parseString(description, "entry description"),
    url,
    topics: parseArray(topics, "entry topics", parseString),
    license: license === undefined ? null : parseString(license, "entry license"),
    language: language === null ? null : parseString(language, "entry language"),
  }
  if (input.stars !== undefined) entry.stars = parseCount(input.stars, "entry stars")
  if (input.updated !== undefined) entry.updated = parseCalendarDate(input.updated, "entry update")
  if (input.archived !== undefined) entry.archived = parseFlag(input.archived, "entry archived")
  if (input.fork !== undefined) entry.fork = parseFlag(input.fork, "entry fork")
  if (input.ownerType !== undefined) {
    entry.ownerType =
      input.ownerType === "Organization" ? input.ownerType : invalid("entry owner type")
  }
  if (input.packageName !== undefined) {
    entry.packageName = parsePackageName(input.packageName, "entry package name")
  }
  const inferredName = inferredPackageName(entry)
  if (input.melpaRecipes !== undefined) {
    entry.melpaRecipes = parseArray(input.melpaRecipes, "MELPA recipes", (item) =>
      parseMelpaRecipe(item, inferredName),
    )
  }
  if (input.archives !== undefined) {
    entry.archives = parseArray(input.archives, "archive packages", (item) =>
      parseArchivePackage(item, inferredName, url),
    )
  }
  if (input.sources === undefined) entry.sources = [defaultArchiveSource]
  else if (input.sources !== null) {
    entry.sources = parseArray(input.sources, "entry sources", parseSource)
  }
  return entry
}

/**
 * The catalog of the search page from the payload of `encodeSearchCatalog`. An absent `archived`,
 * `fork`, `ownerType` or `packageName` means the default, as in the searches.
 */
export function parseSearchCatalogPayload(value: unknown): SearchCatalog {
  const input = parseRecord(value, "catalog")
  const entries = parseArray(input.entries, "catalog entries", parseEntry)
  requireUniqueNames(entries)
  return {
    generatedAt: parseUtcDateTime(input.generatedAt, "catalog date"),
    sources: parseArray(input.sources, "catalog sources", parseString),
    entries,
  }
}
