import {
  invalid,
  parseArray,
  parseBoolean,
  parseCount,
  parseInteger,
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

/** The catalog without the fields that only package pages and external readers use. */
export function slimCatalogForSearch(catalog: Catalog): Catalog {
  return {
    ...catalog,
    entries: catalog.entries.map((entry) => ({
      ...entry,
      ...(entry.archives && {
        archives: entry.archives.map(({ name, source, version, gitUrl }) => ({
          name,
          source,
          ...(version !== undefined && { version }),
          ...(gitUrl !== undefined && { gitUrl }),
        })),
      }),
      ...(entry.melpaRecipes && {
        melpaRecipes: entry.melpaRecipes.map(({ name, fetcher, branch, lispDir }) => ({
          name,
          fetcher,
          ...(branch !== undefined && { branch }),
          ...(lispDir !== undefined && { lispDir }),
        })),
      }),
    })),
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

function parseNullableString(value: unknown, field: string): string | null {
  return value === null ? null : parseString(value, field)
}

function parseArchivePackage(value: unknown): ArchivePackage {
  const input = parseRecord(value, "archive package")
  const source = parseString(input.source, "archive source")
  const pkg: ArchivePackage = {
    name: parsePackageName(input.name, "archive package name"),
    source: isArchiveSource(source) ? source : invalid("archive source"),
  }
  if (input.summary !== undefined) pkg.summary = parseString(input.summary, "archive summary")
  if (input.version !== undefined) pkg.version = parseString(input.version, "archive version")
  if (input.url !== undefined) pkg.url = parseUrl(input.url, "archive URL", webProtocols)
  if (input.gitUrl !== undefined) {
    pkg.gitUrl = parseUrl(input.gitUrl, "archive Git URL", gitProtocols)
  }
  return pkg
}

function parseMelpaRecipe(value: unknown): MelpaRecipe {
  const input = parseRecord(value, "MELPA recipe")
  const recipe: MelpaRecipe = {
    name: parsePackageName(input.name, "MELPA recipe name"),
    fetcher: parseText(input.fetcher, "MELPA recipe fetcher"),
  }
  for (const key of ["repo", "url", "branch", "commit"] as const) {
    if (input[key] !== undefined) recipe[key] = parseText(input[key], `MELPA recipe ${key}`)
  }
  for (const key of ["files", "lispDir"] as const) {
    if (input[key] !== undefined) recipe[key] = parseString(input[key], `MELPA recipe ${key}`)
  }
  return recipe
}

function parseEntry(value: unknown): Entry {
  const input = parseRecord(value, "entry")
  const entry: Entry = {
    id: parseInteger(input.id, "entry ID"),
    name: parseEntryName(input.name, "entry name"),
    description: parseString(input.description, "entry description"),
    url: parseUrl(input.url, "entry URL", webProtocols),
    topics: parseArray(input.topics, "entry topics", parseString),
    license: parseNullableString(input.license, "entry license"),
    language: parseNullableString(input.language ?? null, "entry language"),
  }
  if (input.stars !== undefined) entry.stars = parseCount(input.stars, "entry stars")
  if (input.updated !== undefined) entry.updated = parseUtcDateTime(input.updated, "entry update")
  if (input.archived !== undefined) entry.archived = parseBoolean(input.archived, "entry archived")
  if (input.fork !== undefined) entry.fork = parseBoolean(input.fork, "entry fork")
  if (input.ownerType !== undefined) {
    entry.ownerType =
      input.ownerType === "User" || input.ownerType === "Organization"
        ? input.ownerType
        : invalid("entry owner type")
  }
  if (input.packageName !== undefined) {
    entry.packageName = parsePackageName(input.packageName, "entry package name")
  }
  if (input.melpaRecipes !== undefined) {
    entry.melpaRecipes = parseArray(input.melpaRecipes, "MELPA recipes", parseMelpaRecipe)
  }
  if (input.archives !== undefined) {
    entry.archives = parseArray(input.archives, "archive packages", parseArchivePackage)
  }
  if (input.sources !== undefined) {
    entry.sources = parseArray(input.sources, "entry sources", parseSource)
  }
  return entry
}

/** Accept the same catalogs as `catalogSchema`, without Zod in the browser. */
export function parseCatalogPayload(value: unknown): Catalog {
  const input = parseRecord(value, "catalog")
  const entries = parseArray(input.entries, "catalog entries", parseEntry)
  if (new Set(entries.map(({ id }) => id)).size !== entries.length) invalid("duplicate entry ID")
  return {
    generatedAt: parseUtcDateTime(input.generatedAt, "catalog date"),
    sources: parseArray(input.sources, "catalog sources", parseString),
    entries,
  }
}
