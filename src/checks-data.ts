import { archiveSources, isGithubRepository, type Entry, type Source } from "./catalog-types.ts"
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
export type SearchChecks = Omit<Checks, "rules"> & { rules: SearchCheckRule[] }
export type SearchChecksPayload = Omit<SearchChecks, "results"> & {
  /** `failed` and `skipped` are indexes into `rules`. */
  results: Record<string, { version: string; failed: number[]; skipped?: number[]; error?: string }>
}
export type PackageCheck = CheckResult & { key: string; source: Source; name: string }
export type ChecksState<T extends SearchChecks = Checks> =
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

/** Parse a report whose results refer to its rules in the way that `ruleIdParser` reads. */
function parseReport<Rule extends SearchCheckRule>(
  value: unknown,
  parseReportRule: (item: unknown) => Rule,
  ruleIdParser: (rules: Rule[]) => (item: unknown, field: string) => string,
) {
  const input = parseRecord(value, "checks")
  const version = parseInteger(input.version, "checks version")
  if (version <= 0) invalid("checks version")
  const generatedAt = parseDateTime(input.generatedAt, "checks date")
  const rules = parseArray(input.rules, "rules", parseReportRule)
  if (new Set(rules.map(({ id }) => id)).size !== rules.length) invalid("duplicate rule ID")

  const parseRuleId = ruleIdParser(rules)
  function parseResult(item: unknown): CheckResult {
    const raw = parseRecord(item, "check result")
    const result: CheckResult = {
      version: parseString(raw.version, "checked version"),
      failed: parseArray(raw.failed, "failed rule", parseRuleId),
    }
    if (raw.skipped !== undefined) {
      result.skipped = parseArray(raw.skipped, "skipped rule", parseRuleId)
    }
    if (raw.error !== undefined) result.error = parseString(raw.error, "check error")
    return result
  }
  const results = Object.fromEntries(
    Object.entries(parseRecord(input.results, "check results")).map(([key, item]) => [
      key,
      parseResult(item),
    ]),
  )
  return { version, generatedAt, rules, results }
}

/** Accept the same reports as `checksSchema`, without Zod in the browser. */
export function parseChecksPayload(value: unknown): Checks {
  return parseReport(value, parseRule, (rules) => {
    const ids = new Set(rules.map(({ id }) => id))
    return (item, field) => {
      const id = parseString(item, field)
      return ids.has(id) ? id : invalid(field)
    }
  })
}

/** The report for the search page, without the sources of the rules. */
export function encodeSearchChecks(checks: SearchChecks): SearchChecksPayload {
  const indexes = new Map(checks.rules.map(({ id }, index) => [id, index]))
  const ruleIndex = (id: string) => indexes.get(id) ?? invalid("rule in check result")
  return {
    version: checks.version,
    generatedAt: checks.generatedAt,
    rules: checks.rules.map(({ id, title, description, level }) => ({
      id,
      title,
      description,
      level,
    })),
    results: Object.fromEntries(
      Object.entries(checks.results).map(([key, { version, failed, skipped, error }]) => [
        key,
        {
          version,
          failed: failed.map(ruleIndex),
          ...(skipped?.length && { skipped: skipped.map(ruleIndex) }),
          ...(error !== undefined && { error }),
        },
      ]),
    ),
  }
}

/** The report from the payload of `encodeSearchChecks`, with rule IDs in its results. */
export function parseSearchChecksPayload(value: unknown): SearchChecks {
  return parseReport(
    value,
    parseSearchRule,
    (rules) => (item, field) => rules[parseInteger(item, field)]?.id ?? invalid(field),
  )
}

export function needsGithubRepositoryCheck(entry: Entry): boolean {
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

export function checkPackages(entry: Entry) {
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

export function entryChecks(entry: Entry, report: SearchChecks | null): PackageCheck[] {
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
