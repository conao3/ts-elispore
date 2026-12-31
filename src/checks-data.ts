import {
  archiveSources,
  isGithubRepository,
  type SearchEntry,
  type Source,
} from "./catalog-types.ts"
import {
  invalid,
  parseArray,
  parseDateTime,
  parseInteger,
  parseRecord,
  parseString,
  parseText,
} from "./validate.ts"

export type CheckRuleSource = { label: string; url: string; quote: string }
export type CheckRule = {
  id: string
  title: string
  description: string
  level: "required" | "advice"
  sources: CheckRuleSource[]
}
/** A rule without the quotes that only `/about/` shows. */
export type SearchCheckRule = Omit<CheckRule, "sources">
export type CheckResult = {
  version: string
  failed: string[]
  skipped?: string[] | undefined
  error?: string | undefined
}
export type Checks = {
  version: number
  generatedAt: string
  rules: CheckRule[]
  results: Record<string, CheckResult>
}
/** A result without the checked version, which `CheckVersions` holds. */
export type SearchCheckResult = Omit<CheckResult, "version">
export type SearchChecks = Omit<Checks, "rules" | "results"> & {
  rules: SearchCheckRule[]
  results: Record<string, SearchCheckResult>
}
export type SearchChecksPayload = Omit<SearchChecks, "results"> & {
  /** The distinct lists of skipped rules, as indexes into `rules`. */
  skipped: number[][]
  /** `failed` has indexes into `rules`, and `skipped` is an index into the lists above. */
  results: Record<string, { failed: number[]; skipped?: number; error?: string }>
}
/** The checked version of each package, by the keys of the check results. */
export type CheckVersions = Record<string, string>
export type PackageCheck = SearchCheckResult & { key: string; source: Source; name: string }
export type ChecksState<T = Checks> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "error" }

function parseRuleSource(value: unknown): CheckRuleSource {
  const input = parseRecord(value, "rule source")
  const url = parseString(input.url, "rule source URL")
  if (!URL.parse(url)) invalid("rule source URL")
  return {
    label: parseText(input.label, "rule source label"),
    url,
    quote: parseText(input.quote, "rule source quote"),
  }
}

function parseSearchRule(value: unknown): SearchCheckRule {
  const input = parseRecord(value, "rule")
  return {
    id: parseText(input.id, "rule ID"),
    title: parseString(input.title, "rule title"),
    description: parseString(input.description, "rule description"),
    level:
      input.level === "required" || input.level === "advice" ? input.level : invalid("rule level"),
  }
}

function parseRule(value: unknown): CheckRule {
  const rule = parseSearchRule(value)
  const input = parseRecord(value, "rule")
  const sources = parseArray(input.sources, "rule sources", parseRuleSource)
  if (!sources.length) invalid("rule sources")
  return { ...rule, sources }
}

function parseReport<Rule extends SearchCheckRule, Result extends SearchCheckResult>(
  input: Record<string, unknown>,
  parseReportRule: (item: unknown) => Rule,
  resultParser: (rules: Rule[]) => (item: Record<string, unknown>) => Result,
) {
  const version = parseInteger(input.version, "checks version")
  if (version <= 0) invalid("checks version")
  const generatedAt = parseDateTime(input.generatedAt, "checks date")
  const rules = parseArray(input.rules, "rules", parseReportRule)
  if (new Set(rules.map(({ id }) => id)).size !== rules.length) invalid("duplicate rule ID")
  const parseResult = resultParser(rules)
  const results = Object.fromEntries(
    Object.entries(parseRecord(input.results, "check results")).map(([key, item]) => [
      key,
      parseResult(parseRecord(item, "check result")),
    ]),
  )
  return { version, generatedAt, rules, results }
}

/** Accept the same reports as `checksSchema`, without Zod in the browser. */
export function parseChecksPayload(value: unknown): Checks {
  return parseReport(parseRecord(value, "checks"), parseRule, (rules) => {
    const ids = new Set(rules.map(({ id }) => id))
    const parseRuleId = (item: unknown, field: string) => {
      const id = parseString(item, field)
      return ids.has(id) ? id : invalid(field)
    }
    return (input) => {
      const result: CheckResult = {
        version: parseString(input.version, "checked version"),
        failed: parseArray(input.failed, "failed rule", parseRuleId),
      }
      if (input.skipped !== undefined) {
        result.skipped = parseArray(input.skipped, "skipped rule", parseRuleId)
      }
      if (input.error !== undefined) result.error = parseString(input.error, "check error")
      return result
    }
  })
}

/** The report for the search page, without the sources of the rules and the checked versions. */
export function encodeSearchChecks(checks: SearchChecks): SearchChecksPayload {
  const indexes = new Map(checks.rules.map(({ id }, index) => [id, index]))
  const ruleIndex = (id: string) => indexes.get(id) ?? invalid("rule in check result")
  const skippedLists: number[][] = []
  const skippedIndexes = new Map<string, number>()
  const skippedIndex = (ids: string[]) => {
    const list = ids.map(ruleIndex)
    const key = list.join()
    const index = skippedIndexes.get(key) ?? skippedLists.push(list) - 1
    skippedIndexes.set(key, index)
    return index
  }
  const results = Object.fromEntries(
    Object.entries(checks.results).map(([key, { failed, skipped, error }]) => [
      key,
      {
        failed: failed.map(ruleIndex),
        ...(skipped?.length && { skipped: skippedIndex(skipped) }),
        ...(error !== undefined && { error }),
      },
    ]),
  )
  return {
    version: checks.version,
    generatedAt: checks.generatedAt,
    rules: checks.rules.map(({ id, title, description, level }) => ({
      id,
      title,
      description,
      level,
    })),
    skipped: skippedLists,
    results,
  }
}

/** The report from the payload of `encodeSearchChecks`, with rule IDs in its results. */
export function parseSearchChecksPayload(value: unknown): SearchChecks {
  const report = parseRecord(value, "checks")
  return parseReport(report, parseSearchRule, (rules) => {
    const parseRuleIndex = (item: unknown, field: string) =>
      rules[parseInteger(item, field)]?.id ?? invalid(field)
    const skippedLists = parseArray(report.skipped, "skipped rules", (list, field) =>
      parseArray(list, field, parseRuleIndex),
    )
    return (input) => {
      const result: SearchCheckResult = {
        failed: parseArray(input.failed, "failed rule", parseRuleIndex),
      }
      if (input.skipped !== undefined) {
        result.skipped =
          skippedLists[parseInteger(input.skipped, "skipped rules")] ?? invalid("skipped rules")
      }
      if (input.error !== undefined) result.error = parseString(input.error, "check error")
      return result
    }
  })
}

export function encodeCheckVersions(checks: Pick<Checks, "results">): CheckVersions {
  return Object.fromEntries(
    Object.entries(checks.results).map(([key, { version }]) => [key, version]),
  )
}

export function parseCheckVersions(value: unknown): CheckVersions {
  return Object.fromEntries(
    Object.entries(parseRecord(value, "checked versions")).map(([key, version]) => [
      key,
      parseString(version, "checked version"),
    ]),
  )
}

export function needsGithubRepositoryCheck(entry: SearchEntry): boolean {
  if (entry.sources?.length === 1 && entry.sources[0] === "github") {
    return true
  }
  if (!isGithubRepository(entry) || !entry.melpaRecipes?.length) return false
  return entry.melpaRecipes.some(
    (recipe) =>
      !(entry.archives ?? []).some(
        (pkg) =>
          pkg.source === "melpa" &&
          pkg.name.toLowerCase() === recipe.name.toLowerCase() &&
          Boolean(pkg.version),
      ),
  )
}

export function checkPackages(entry: SearchEntry) {
  const packages: { source: Source; name: string; key: string }[] = []
  if (entry.archives?.length) {
    for (const { source, name } of entry.archives) {
      packages.push({ source, name, key: `${source}/${name}` })
    }
  }
  if (needsGithubRepositoryCheck(entry)) {
    packages.push({ source: "github", name: entry.name, key: `github/${entry.name}` })
  }
  return [...new Map(packages.map((pkg) => [pkg.key, pkg])).values()]
}

export function entryChecks(entry: SearchEntry, report: SearchChecks | null): PackageCheck[] {
  if (!report) return []
  return checkPackages(entry).flatMap((pkg) => {
    const result = report.results[pkg.key]
    return result ? [{ ...pkg, ...result }] : []
  })
}

export function applicableRules(
  pkg: PackageCheck | undefined,
  rules: SearchCheckRule[],
  level: CheckRule["level"],
) {
  if (!pkg) return []
  return rules.filter((rule) => rule.level === level && !pkg.skipped?.includes(rule.id))
}

export function checkScore(
  packages: PackageCheck[],
  rules: SearchCheckRule[],
  preferredPackageName?: string,
) {
  const normalizedPreferred = preferredPackageName?.toLowerCase()
  const candidates =
    normalizedPreferred &&
    packages.some(
      (pkg) => pkg.name.toLowerCase() === normalizedPreferred && pkg.error === undefined,
    )
      ? packages.filter((pkg) => pkg.name.toLowerCase() === normalizedPreferred)
      : packages
  const primary = [...archiveSources, "github" as const]
    .map((source) => candidates.find((pkg) => pkg.source === source && pkg.error === undefined))
    .find((pkg) => pkg !== undefined)
  const required = applicableRules(primary, rules, "required")
  if (!primary || !required.length) return null
  const passed = required.filter((rule) => !primary.failed.includes(rule.id)).length
  return { passed, total: required.length }
}
