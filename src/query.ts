import { packageNameSchema, type Entry, type Source } from "./catalog"
import { normalizeTopic } from "./topics"

export type Filter = { raw: string; key: string | null; value: string; exclude: boolean }
const supported = new Set([
  "user",
  "org",
  "repo",
  "package",
  "topic",
  "license",
  "archived",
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

const qualifier = /^(-?)([a-z]+):([\s\S]*)$/i
const comparison = /^(>=|<=|>|<)?(.+)$/

function unquote(value: string): string {
  return (
    value.startsWith('"') && value.endsWith('"')
      ? value.slice(1, -1).replace(/\\(["\\])/g, "$1")
      : value
  ).toLowerCase()
}

function parseDate(value: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return
  const timestamp = Date.parse(value)
  if (Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value)
    return value
}

function parseStars(value: string): number | undefined {
  const number = Number(value)
  if (/^\d+$/.test(value) && Number.isSafeInteger(number)) return number
}

function comparisonPredicate<T extends string | number>(
  condition: string,
  parse: (value: string) => T | undefined,
): ((value: T | undefined) => boolean) | undefined {
  if (condition.includes("..")) {
    const [lower, upper, ...rest] = condition.split("..")
    const lo = parse(lower),
      hi = parse(upper)
    if (!rest.length && lo !== undefined && hi !== undefined && lo <= hi)
      return (value) => value !== undefined && value >= lo && value <= hi
    return
  }
  const match = comparison.exec(condition)
  if (!match) return
  const [, operator, target] = match
  const right = parse(target)
  if (right === undefined) return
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
    const match = qualifier.exec(raw)
    if (!match) {
      const term = unquote(raw)
      return term.trim() ? [{ raw, key: null, value: term, exclude: false }] : []
    }
    const key = match[2].toLowerCase(),
      tokenValue = unquote(match[3])
    if (!supported.has(key))
      throw new Error(`Unsupported filter: ${key}. Use ${[...supported].join(", ")}.`)
    if (!tokenValue.trim()) throw new Error(`Enter a value for ${key}:.`)
    if (key === "archived" && !["true", "false"].includes(tokenValue))
      throw new Error("Use archived:true or archived:false.")
    if (key === "package" && !packageNameSchema.safeParse(tokenValue).success)
      throw new Error("Use an exact package name, such as package:annotation.")
    if (key === "pushed" && !comparisonPredicate(tokenValue, parseDate))
      throw new Error(
        "Use a valid date or range, such as pushed:>=2026-01-01 or pushed:2026-01-01..2026-01-31.",
      )
    if (key === "stars" && !comparisonPredicate(tokenValue, parseStars))
      throw new Error("Use a whole number or range, such as stars:>=1000 or stars:1000..2000.")
    return [{ raw, key, value: tokenValue, exclude: match[1] === "-" }]
  })
}

function qualifierToken(key: string, value: string, exclude = false): string {
  const quoted = /[\s"]/.test(value) ? '"' + value.replace(/[\\"]/g, "\\$&") + '"' : value
  return `${exclude ? "-" : ""}${key}:${quoted}`
}

export function setQualifier(
  query: string,
  key: string,
  value: string,
  append = false,
  exclude = false,
): string {
  let tokens = tokenize(query)
  if (!append) tokens = tokens.filter((token) => qualifier.exec(token)?.[2].toLowerCase() !== key)
  if (value) {
    const token = qualifierToken(key, value, exclude)
    if (!tokens.some((existing) => existing.toLowerCase() === token.toLowerCase()))
      tokens.push(token)
  }
  return tokens.join(" ")
}

export function setSelectedQualifiers(query: string, key: string, values: string[]): string {
  const tokens = tokenize(query).filter((token) => {
    const match = qualifier.exec(token)
    return match?.[2].toLowerCase() !== key || match[1] === "-"
  })
  tokens.push(...[...new Set(values)].map((value) => qualifierToken(key, value)))
  return tokens.join(" ")
}

export function inferredPackageName(entry: Entry): string {
  return (entry.name.split("/").at(-1) ?? "").replace(/\.el$/i, "")
}

export function packageNames(entry: Entry): string[] {
  const names = new Map<string, string>()
  for (const { name } of [...(entry.melpaRecipes ?? []), ...(entry.archives ?? [])]) {
    if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name)
  }
  return names.size ? [...names.values()] : [inferredPackageName(entry)]
}

function matchFilters(filters: Filter[]): (entry: Entry) => boolean {
  type Matcher = (entry: Entry) => boolean
  const required: Matcher[] = []
  const terms: Filter[] = []
  const groups = new Map<string, Matcher[]>()
  for (const filter of filters) {
    const { key, value, exclude } = filter
    let match: Matcher
    switch (key) {
      case null:
        terms.push(filter)
        continue
      case "user":
      case "org":
        match = (entry) => {
          const [owner, repository] = entry.name.toLowerCase().split("/")
          return (
            Boolean(repository) &&
            owner === value &&
            (key === "user" || entry.ownerType === "Organization")
          )
        }
        break
      case "repo":
        match = (entry) => entry.name.includes("/") && entry.name.toLowerCase() === value
        break
      case "package":
        match = (entry) => packageNames(entry).some((name) => name.toLowerCase() === value)
        break
      case "source":
        match = (entry) => entry.sources?.some((source) => source === value) ?? false
        break
      case "topic": {
        const normalized = normalizeTopic(value)
        match = (entry) => entry.topics.some((topic) => normalizeTopic(topic) === normalized)
        break
      }
      case "license": {
        const ids = [value, `${value}-only`, `${value}-or-later`]
        match = (entry) => ids.includes(entry.license?.toLowerCase() ?? "")
        break
      }
      case "archived":
        match = (entry) => entry.archived === (value === "true")
        break
      case "pushed": {
        const predicate = comparisonPredicate(value, parseDate)
        match = (entry) => predicate?.(entry.updated?.slice(0, 10) || undefined) ?? false
        break
      }
      case "stars": {
        const predicate = comparisonPredicate(value, parseStars)
        match = (entry) => predicate?.(entry.stars) ?? false
        break
      }
      case "language":
        match = (entry) => entry.language?.toLowerCase() === value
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
    if (!exclude && group) {
      const alternatives = groups.get(group)
      if (alternatives) alternatives.push(match)
      else groups.set(group, [match])
    } else {
      required.push(exclude ? (entry) => !match(entry) : match)
    }
  }
  for (const alternatives of groups.values())
    required.push((entry) => alternatives.some((match) => match(entry)))
  if (terms.length) {
    required.push((entry) => {
      const haystack = [
        entry.name,
        entry.description,
        ...entry.topics,
        ...(entry.melpaRecipes?.map(({ name }) => name) ?? []),
        ...(entry.archives?.map(({ name }) => name) ?? []),
      ]
        .join(" ")
        .toLowerCase()
      return terms.every(({ value, exclude }) => haystack.includes(value) !== exclude)
    })
  }
  return (entry) => required.every((match) => match(entry))
}

export function matches(entry: Entry, filters: Filter[]): boolean {
  return matchFilters(filters)(entry)
}

export function checkPrefix(entries: Entry[], filters: Filter[]) {
  const terms = filters.filter(({ key, exclude, value }) => key === null && !exclude && value)
  if (terms.length !== 1) return
  const prefix = terms[0].value.replace(/-+$/, "")
  if (!packageNameSchema.safeParse(prefix).success) return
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
    if (entry.sources?.includes("github")) add(inferredPackageName(entry), "github")
  }
  return {
    prefix,
    packages: Array.from(found, ([name, sources]) => ({ name, sources: [...sources] })).sort(
      (a, b) => a.name.localeCompare(b.name, "en"),
    ),
  }
}
export function searchEntries(entries: Entry[], query: string | Filter[], sort: string): Entry[] {
  const filters = typeof query === "string" ? parseQuery(query) : query
  function byName(a: Entry, b: Entry) {
    return a.name.localeCompare(b.name, "en") || a.id - b.id
  }
  return entries
    .filter(matchFilters(filters))
    .sort((a, b) =>
      sort === "stars"
        ? Number(a.stars === undefined) - Number(b.stars === undefined) ||
          (b.stars ?? 0) - (a.stars ?? 0) ||
          byName(a, b)
        : sort === "updated"
          ? (b.updated ? Date.parse(b.updated) : -Infinity) -
              (a.updated ? Date.parse(a.updated) : -Infinity) || byName(a, b)
          : byName(a, b),
    )
}
