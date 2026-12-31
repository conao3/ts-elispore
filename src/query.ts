import {
  allSources,
  inferredPackageName,
  isPackageName,
  isSource,
  type SearchEntry,
  type Source,
} from "./catalog-types"
import { normalizeTopic } from "./topics"

export type Filter = { raw: string; key: string | null; value: string }
export type QuerySegment = { kind: "text" | "key" | "value"; text: string }
const supported = new Set([
  "user",
  "org",
  "repo",
  "package",
  "topic",
  "license",
  "archived",
  "fork",
  "pushed",
  "stars",
  "language",
  "source",
])

export function tokenize(value: string): string[] {
  const tokens: string[] = []
  let current = "",
    quoted = false,
    escaped = false
  for (const char of value) {
    if (escaped) {
      escaped = false
    } else if (quoted && char === "\\") {
      escaped = true
    } else if (char === '"') {
      quoted = !quoted
    }
    if (/\s/.test(char) && !quoted) {
      if (current) tokens.push(current)
      current = ""
    } else current += char
  }
  if (quoted) throw new Error("Close the quotation mark to finish your query.")
  if (current) tokens.push(current)
  return tokens
}

const qualifier = /^([a-z]+):([\s\S]*)$/i
const githubRepositoryUrl =
  /^(?:https?:\/\/)?(?:www\.)?github\.com\/([a-z0-9-]+\/[a-z0-9_.-]+?)(?:\.git)?(?:[/?#].*)?$/i
const webUrl = /^https?:\/\//i
const comparison = /^(>=|<=|>|<)?(.+)$/

export function highlightQuery(value: string): QuerySegment[] {
  const segments: QuerySegment[] = []
  let i = 0
  while (i < value.length) {
    if (/\s/.test(value[i]!)) {
      const start = i
      while (i < value.length && /\s/.test(value[i]!)) i++
      segments.push({ kind: "text", text: value.slice(start, i) })
      continue
    }
    const start = i
    let quoted = false
    let escaped = false
    while (i < value.length) {
      const char = value[i]!
      if (escaped) {
        escaped = false
      } else if (quoted && char === "\\") {
        escaped = true
      } else if (char === '"') {
        quoted = !quoted
      } else if (/\s/.test(char) && !quoted) {
        break
      }
      i++
    }
    const token = value.slice(start, i)
    const match = qualifier.exec(token)
    if (match?.[1] && supported.has(match[1].toLowerCase()) && match[2]) {
      segments.push({ kind: "key", text: `${match[1]}:` })
      segments.push({ kind: "value", text: match[2] })
    } else {
      segments.push({ kind: "text", text: token })
    }
  }
  return segments
}

function unquote(value: string): string {
  if (!value.startsWith('"')) {
    if (value.includes('"')) {
      throw new Error("Unexpected quotation mark inside a search term.")
    }
    return value.toLowerCase()
  }
  let out = ""
  let escaped = false
  for (let i = 1; i < value.length; i++) {
    const char = value[i]!
    if (escaped) {
      out += char === '"' || char === "\\" ? char : `\\${char}`
      escaped = false
      continue
    }
    if (char === "\\") {
      escaped = true
      continue
    }
    if (char === '"') {
      if (i !== value.length - 1) {
        throw new Error("Unexpected quotation mark inside a search term.")
      }
      return out.toLowerCase()
    }
    out += char
  }
  throw new Error("Close the quotation mark to finish your query.")
}

function parseDate(value: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const timestamp = Date.parse(value)
  if (Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value)
    return value
  return undefined
}

function parseStars(value: string): number | undefined {
  const number = Number(value)
  if (/^\d+$/.test(value) && Number.isSafeInteger(number)) return number
  return undefined
}

function comparisonPredicate<T extends string | number>(
  condition: string,
  parse: (value: string) => T | undefined,
): ((value: T | undefined) => boolean) | undefined {
  if (condition.includes("..")) {
    const [lower, upper, ...rest] = condition.split("..")
    if (lower === undefined || upper === undefined) return undefined
    const lo = parse(lower),
      hi = parse(upper)
    if (!rest.length && lo !== undefined && hi !== undefined && lo <= hi)
      return (value) => value !== undefined && value >= lo && value <= hi
    return undefined
  }
  const match = comparison.exec(condition)
  if (!match) return undefined
  const [, operator, target] = match
  if (target === undefined) return undefined
  const right = parse(target)
  if (right === undefined) return undefined
  return (value) =>
    value !== undefined &&
    (operator === ">="
      ? value >= right
      : operator === "<="
        ? value <= right
        : operator === ">"
          ? value > right
          : operator === "<"
            ? value < right
            : value === right)
}

export function parseQuery(value: string): Filter[] {
  return tokenize(value).flatMap<Filter>((raw) => {
    const repository = githubRepositoryUrl.exec(raw)
    if (repository?.[1] && !/\/\.{1,2}$/.test(repository[1]))
      return [{ raw, key: "repo", value: repository[1].toLowerCase() }]
    const match = webUrl.test(raw) ? null : qualifier.exec(raw)
    if (!match) {
      const term = unquote(raw)
      return term.trim() ? [{ raw, key: null, value: term }] : []
    }
    const rawKey = match[1] ?? ""
    const rawValue = match[2] ?? ""
    const key = rawKey.toLowerCase(),
      tokenValue = unquote(rawValue)
    if (!supported.has(key))
      throw new Error(`Unsupported filter: ${key}. Use ${[...supported].join(", ")}.`)
    if (!tokenValue.trim()) throw new Error(`Enter a value for ${key}:.`)
    if (key === "archived" && !["true", "false"].includes(tokenValue))
      throw new Error("Use archived:true or archived:false.")
    if (key === "fork" && !["true", "false"].includes(tokenValue))
      throw new Error("Use fork:true or fork:false.")
    if (key === "source" && !isSource(tokenValue))
      throw new Error(`Use a valid source: ${allSources.join(", ")}.`)
    if (key === "package" && !isPackageName(tokenValue))
      throw new Error("Use an exact package name, such as package:annotation.")
    if (key === "pushed" && !comparisonPredicate(tokenValue, parseDate))
      throw new Error(
        "Use a valid date or range, such as pushed:>=2026-01-01 or pushed:2026-01-01..2026-01-31.",
      )
    if (key === "stars" && !comparisonPredicate(tokenValue, parseStars))
      throw new Error("Use a whole number or range, such as stars:>=1000 or stars:1000..2000.")
    return [{ raw, key, value: tokenValue }]
  })
}

function qualifierToken(key: string, value: string): string {
  const quoted = /[\s"]/.test(value) ? '"' + value.replace(/[\\"]/g, "\\$&") + '"' : value
  return `${key}:${quoted}`
}

export function setQualifier(query: string, key: string, value: string, append = false): string {
  let tokens = tokenize(query)
  if (!append) tokens = tokens.filter((token) => qualifier.exec(token)?.[1]?.toLowerCase() !== key)
  if (value) {
    const token = qualifierToken(key, value)
    if (!tokens.some((existing) => existing.toLowerCase() === token.toLowerCase()))
      tokens.push(token)
  }
  return tokens.join(" ")
}

export function setSelectedQualifiers(query: string, key: string, values: string[]): string {
  const tokens = tokenize(query).filter(
    (token) => qualifier.exec(token)?.[1]?.toLowerCase() !== key,
  )
  tokens.push(...[...new Set(values)].map((value) => qualifierToken(key, value)))
  return tokens.join(" ")
}

export function packageNames(entry: SearchEntry): string[] {
  return entryIndex(entry).packageNames
}

/** The package of the entry that the filters name best, or its first one. */
export function matchingPackage(entry: SearchEntry, filters: Filter[]): string {
  const names = packageNames(entry)
  const exactName = names.find((name) =>
    filters.some(({ key, value }) => key === "package" && value === name.toLowerCase()),
  )
  if (exactName) return exactName
  const terms = [
    ...new Set(filters.flatMap(({ key, value }) => (key === null && value ? [value] : []))),
  ]
  const ranked = names
    .map((name) => {
      const normalized = name.toLowerCase()
      return {
        name,
        matched: terms.filter((term) => normalized.includes(term)).length,
        exact: terms.includes(normalized),
      }
    })
    .filter(({ matched }) => matched > 0)
  ranked.sort(
    (a, b) =>
      b.matched - a.matched || Number(b.exact) - Number(a.exact) || a.name.length - b.name.length,
  )
  return ranked[0]?.name ?? names[0] ?? ""
}

type EntrySearchIndex = {
  nameLower: string
  hasSlash: boolean
  ownerLower: string
  hasRepository: boolean
  licenseLower: string
  languageLower: string
  updatedDate: string | undefined
  normalizedTopics: string[]
  packageNames: string[]
  packageNamesLower: string[]
  haystack: string | null
}

const entryIndexCache = new WeakMap<SearchEntry, EntrySearchIndex>()
const nameCollator = new Intl.Collator("en")

function entryIndex(entry: SearchEntry): EntrySearchIndex {
  const cached = entryIndexCache.get(entry)
  if (cached) return cached
  const nameLower = entry.name.toLowerCase()
  const slash = nameLower.indexOf("/")
  const ownerLower = slash === -1 ? nameLower : nameLower.slice(0, slash)
  const hasRepository = slash !== -1 && slash < nameLower.length - 1
  const names = new Map<string, string>()
  for (const { name } of [...(entry.melpaRecipes ?? []), ...(entry.archives ?? [])]) {
    const key = name.toLowerCase()
    if (!names.has(key)) names.set(key, name)
  }
  const resolvedNames = names.size ? [...names.values()] : [inferredPackageName(entry)]
  const indexed: EntrySearchIndex = {
    nameLower,
    hasSlash: slash !== -1,
    ownerLower,
    hasRepository,
    licenseLower: entry.license?.toLowerCase() ?? "",
    languageLower: entry.language?.toLowerCase() ?? "",
    updatedDate: entry.updated?.slice(0, 10),
    normalizedTopics: entry.topics.map(normalizeTopic),
    packageNames: resolvedNames,
    packageNamesLower: resolvedNames.map((name) => name.toLowerCase()),
    haystack: null,
  }
  entryIndexCache.set(entry, indexed)
  return indexed
}

function entryHaystack(entry: SearchEntry): string {
  const indexed = entryIndex(entry)
  if (indexed.haystack !== null) return indexed.haystack
  indexed.haystack = [
    entry.name,
    entry.description,
    ...entry.topics,
    ...(entry.melpaRecipes?.map(({ name }) => name) ?? []),
    ...(entry.archives?.map(({ name }) => name) ?? []),
  ]
    .join(" ")
    .toLowerCase()
  return indexed.haystack
}

function matchFilters(filters: Filter[]): (entry: SearchEntry) => boolean {
  type Matcher = (entry: SearchEntry) => boolean
  const required: Matcher[] = []
  const terms: Filter[] = []
  const groups = new Map<string, Matcher[]>()
  for (const filter of filters) {
    const { key, value } = filter
    let match: Matcher
    switch (key) {
      case null:
        terms.push(filter)
        continue
      case "user":
      case "org":
        match = (entry) => {
          const indexed = entryIndex(entry)
          return (
            indexed.hasRepository &&
            indexed.ownerLower === value &&
            (key === "user" || entry.ownerType === "Organization")
          )
        }
        break
      case "repo":
        match = (entry) => {
          const indexed = entryIndex(entry)
          return indexed.hasSlash && indexed.nameLower === value
        }
        break
      case "package":
        match = (entry) => entryIndex(entry).packageNamesLower.includes(value)
        break
      case "source":
        match = (entry) => entry.sources?.some((source) => source === value) ?? false
        break
      case "topic": {
        const normalized = normalizeTopic(value)
        match = (entry) => entryIndex(entry).normalizedTopics.includes(normalized)
        break
      }
      case "license": {
        const ids = [value, `${value}-only`, `${value}-or-later`]
        match = (entry) => ids.includes(entryIndex(entry).licenseLower)
        break
      }
      case "archived":
        match = (entry) => (entry.archived ?? false) === (value === "true")
        break
      case "fork":
        match = (entry) => (entry.fork ?? false) === (value === "true")
        break
      case "pushed": {
        const predicate = comparisonPredicate(value, parseDate)
        match = (entry) => predicate?.(entryIndex(entry).updatedDate) ?? false
        break
      }
      case "stars": {
        const predicate = comparisonPredicate(value, parseStars)
        match = (entry) => predicate?.(entry.stars) ?? false
        break
      }
      case "language":
        match = (entry) => entryIndex(entry).languageLower === value
        break
      default:
        match = () => false
    }
    const group =
      key === "user" || key === "org"
        ? "owner"
        : key === "license" || key === "source"
          ? key
          : undefined
    if (group) {
      const alternatives = groups.get(group)
      if (alternatives) alternatives.push(match)
      else groups.set(group, [match])
    } else {
      required.push(match)
    }
  }
  for (const alternatives of groups.values())
    required.push((entry) => alternatives.some((match) => match(entry)))
  if (terms.length) {
    required.push((entry) => {
      const haystack = entryHaystack(entry)
      return terms.every(({ value }) => haystack.includes(value))
    })
  }
  return (entry) => required.every((match) => match(entry))
}

/** SearchEntry names are unique, so every sort order that ends with this comparison is total. */
function byEntryName(a: SearchEntry, b: SearchEntry): number {
  return nameCollator.compare(a.name, b.name) || (a.name < b.name ? -1 : 1)
}

function byStars(a: SearchEntry, b: SearchEntry): number {
  return (
    Number(a.stars === undefined) - Number(b.stars === undefined) ||
    (b.stars ?? 0) - (a.stars ?? 0) ||
    byEntryName(a, b)
  )
}

/** The latest UTC day first, and entries without a known push last. */
function byUpdatedDate(a: SearchEntry, b: SearchEntry): number {
  const left = entryIndex(a).updatedDate ?? ""
  const right = entryIndex(b).updatedDate ?? ""
  return left === right ? byStars(a, b) : left < right ? 1 : -1
}

export function checkPrefix(entries: SearchEntry[], filters: Filter[]) {
  const terms = filters.filter(({ key, value }) => key === null && value)
  const firstTerm = terms[0]
  if (terms.length !== 1 || !firstTerm) return undefined
  const prefix = firstTerm.value.replace(/-+$/, "")
  if (!isPackageName(prefix)) return undefined
  const found = new Map<string, Set<Source>>()
  function add(name: string, source: Source) {
    name = name.toLowerCase()
    if (name !== prefix && !name.startsWith(prefix + "-")) return
    const sources = found.get(name) ?? new Set<Source>()
    sources.add(source)
    found.set(name, sources)
  }
  for (const entry of entries) {
    for (const pkg of entry.archives ?? []) add(pkg.name, pkg.source)
    for (const recipe of entry.melpaRecipes ?? []) add(recipe.name, "melpa")
    if (
      !entry.melpaRecipes?.length &&
      !entry.archives?.length &&
      entry.sources?.includes("github")
    ) {
      add(inferredPackageName(entry), "github")
    }
  }
  return {
    prefix,
    packages: Array.from(found, ([name, sources]) => ({ name, sources: [...sources] })).toSorted(
      (a, b) => a.name.localeCompare(b.name, "en"),
    ),
  }
}

export function searchEntries<T extends SearchEntry>(
  entries: readonly T[],
  query: string | Filter[],
  sort: string,
): T[] {
  const filters = typeof query === "string" ? parseQuery(query) : query
  const found = entries.filter(matchFilters(filters))
  return found.toSorted(
    sort === "updated" ? byUpdatedDate : sort === "stars" ? byStars : byEntryName,
  )
}
