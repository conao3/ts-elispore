import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { gunzipSync, gzipSync } from "node:zlib"
import * as z from "zod"
import {
  archivePackageSchema,
  melpaRecipeSchema,
  normalizeSafeUrl,
  packageNameSchema,
} from "../src/catalog.ts"
import { assertNoExcessiveShrinkage } from "./github-graphql.ts"

const MAX_SKIPPED_RECORDS = 5
const MAX_FETCH_RETRIES = 3

const version = z.array(z.int()).min(1)
const requirement = z.tuple([packageNameSchema, version])
const recordSchema = archivePackageSchema.extend({
  recipe: melpaRecipeSchema.optional(),
  requires: z.array(requirement).optional(),
})
export type ArchiveRecord = z.infer<typeof recordSchema>
export const archiveSnapshot = "examples/package-archives.jsonl.gz"
export const archiveUrls = {
  melpa: "https://melpa.org/",
  "gnu-elpa": "https://elpa.gnu.org/packages/",
  "nongnu-elpa": "https://elpa.nongnu.org/nongnu/",
}

const melpaRecipeValueSchema = melpaRecipeSchema.omit({ name: true })
const melpaReleaseValueSchema = z.object({
  desc: z.string().nullable().optional(),
  ver: version,
  deps: z.record(packageNameSchema, version).nullish(),
  props: z.object({ url: z.string().optional() }).nullish(),
})

const recipeHosts: Record<string, string> = {
  github: "https://github.com/",
  gitlab: "https://gitlab.com/",
  codeberg: "https://codeberg.org/",
  sourcehut: "https://git.sr.ht/",
}

export function safeUrl(value?: string, protocols: readonly string[] = ["https:", "http:"]) {
  return normalizeSafeUrl(value, protocols)
}

export function githubRepositoryName(url?: string) {
  const parsed = url && URL.parse(url)
  if (!parsed || parsed.hostname !== "github.com") return undefined
  return /^\/([\w.-]+\/[\w.-]+)\/?$/.exec(parsed.pathname)?.[1]?.replace(/\.git$/i, "")
}

function knownGitUrl(url?: string) {
  const safe = safeUrl(url, ["http:", "https:", "git:", "ssh:"])
  if (!safe) return undefined
  const { hostname, pathname, protocol } = new URL(safe)
  if (
    protocol === "git:" ||
    protocol === "ssh:" ||
    pathname.endsWith(".git") ||
    githubRepositoryName(safe) ||
    (["gitlab.com", "codeberg.org", "git.sr.ht"].includes(hostname) && !pathname.includes("/-/"))
  )
    return safe
  return undefined
}

export function parseMelpa(recipes: unknown, archive: unknown): ArchiveRecord[] {
  const rawRecipes = z.record(z.string(), z.unknown()).parse(recipes)
  const rawArchive = z.record(z.string(), z.unknown()).parse(archive)
  let skipped = 0
  function recordSkip(reason: string) {
    skipped++
    console.warn(`Skipping malformed melpa record (#${skipped}): ${reason}`)
    if (skipped > MAX_SKIPPED_RECORDS) {
      throw new Error(`Too many malformed melpa archive records (>${MAX_SKIPPED_RECORDS})`)
    }
  }
  const releases = new Map<string, z.infer<typeof melpaReleaseValueSchema>>()
  for (const [rawName, rawRelease] of Object.entries(rawArchive)) {
    const validName = packageNameSchema.safeParse(rawName)
    const validRelease = melpaReleaseValueSchema.safeParse(rawRelease)
    if (!validName.success || !validRelease.success) {
      recordSkip(`archive entry ${JSON.stringify(rawName)}`)
      continue
    }
    releases.set(validName.data, validRelease.data)
  }

  const out: ArchiveRecord[] = []
  for (const [rawName, rawFields] of Object.entries(rawRecipes)) {
    const validName = packageNameSchema.safeParse(rawName)
    const validFields = melpaRecipeValueSchema.safeParse(rawFields)
    if (!validName.success || !validFields.success) {
      recordSkip(`recipe entry ${JSON.stringify(rawName)}`)
      continue
    }
    const name = validName.data
    const fields = validFields.data
    const recipe = { ...fields, name }
    const host = recipeHosts[fields.fetcher]
    const repo =
      fields.repo && fields.fetcher === "sourcehut"
        ? "~" + fields.repo.replace(/^~/, "")
        : fields.repo
    const upstream = host && repo ? host + repo : fields.url
    const release = releases.get(name)
    const gitUrl =
      host || fields.fetcher === "git"
        ? safeUrl(upstream, ["http:", "https:", "git:", "ssh:"])
        : undefined
    const parsedRecord = recordSchema.safeParse({
      name,
      source: "melpa",
      summary: release?.desc ?? undefined,
      version: release?.ver.join("."),
      requires: release && Object.entries(release.deps ?? {}),
      url:
        safeUrl(upstream) ??
        safeUrl(release?.props?.url) ??
        `https://melpa.org/#/${encodeURIComponent(name)}`,
      gitUrl,
      recipe,
    })
    if (!parsedRecord.success) {
      recordSkip(`record ${name}`)
      continue
    }
    out.push(parsedRecord.data)
  }
  return out
}

export function readData(input: string) {
  const expression = /\s+|;[^\r\n]*|[()[\]]|"(?:\\[\s\S]|[^"\\])*"|[^\s()[\]";]+/gy
  let offset = 0
  function next() {
    while (offset < input.length) {
      expression.lastIndex = offset
      const match = expression.exec(input)
      if (!match) throw new Error(`Invalid archive syntax at offset ${offset}`)
      offset = expression.lastIndex
      if (!/^[\s;]/.test(match[0])) return match[0]
    }
    return undefined
  }
  function read(token: string, depth: number): unknown {
    if (depth > 32) throw new Error("ELPA archive nesting limit exceeded")
    if (token === "(" || token === "[") {
      const end = token === "(" ? ")" : "]"
      const items = []
      for (let part = next(); part; part = next()) {
        if (part === end) return items
        items.push(read(part, depth + 1))
      }
      throw new Error("Unclosed ELPA archive list or vector")
    }
    if (token === ")" || token === "]") throw new Error("Unexpected ELPA archive delimiter")
    if (/^-?\d+$/.test(token)) return Number(token)
    return token.startsWith('"')
      ? token
          .slice(1, -1)
          .replace(/\\([\s\S])/g, (_, char: string) =>
            char === "n" ? "\n" : char === "t" ? "\t" : char,
          )
      : token
  }
  const first = next()
  if (!first) throw new Error("Empty ELPA index")
  const result = read(first, 0)
  if (next()) throw new Error("Unexpected trailing ELPA data")
  return result
}

const elpaRecord = z.tuple([
  packageNameSchema,
  z.literal("."),
  z
    .tuple([version, z.union([z.literal("nil"), z.array(requirement)]), z.string(), z.string()])
    .rest(z.unknown()),
])

export function parseElpa(input: string, source: "gnu-elpa" | "nongnu-elpa"): ArchiveRecord[] {
  const [, ...rawPackages] = z
    .tuple([z.literal(1)])
    .rest(z.unknown())
    .parse(readData(input))
  let skipped = 0
  const out: ArchiveRecord[] = []
  for (const rawEntry of rawPackages) {
    const parsedEntry = elpaRecord.safeParse(rawEntry)
    if (!parsedEntry.success) {
      skipped++
      const label = Array.isArray(rawEntry) ? JSON.stringify(rawEntry[0]) : "non-list"
      console.warn(`Skipping malformed ${source} record (#${skipped}): ${label}`)
      if (skipped > MAX_SKIPPED_RECORDS) {
        throw new Error(`Too many malformed ${source} archive records (>${MAX_SKIPPED_RECORDS})`)
      }
      continue
    }
    const [name, , [numbers, deps, summary, , properties]] = parsedEntry.data
    const address = Array.isArray(properties)
      ? properties.find((field: unknown) => Array.isArray(field) && field[0] === ":url")
      : undefined
    const value = z.tuple([z.literal(":url"), z.literal("."), z.string()]).safeParse(address)
    const url = value.success ? value.data[2] : undefined
    const record = recordSchema.safeParse({
      name,
      source,
      summary,
      version: numbers.join("."),
      requires: deps === "nil" ? [] : deps,
      url: safeUrl(url) ?? `${archiveUrls[source]}${encodeURIComponent(name)}.html`,
      gitUrl: knownGitUrl(url),
    })
    if (!record.success) {
      skipped++
      console.warn(`Skipping malformed ${source} record (#${skipped}): ${name}`)
      if (skipped > MAX_SKIPPED_RECORDS) {
        throw new Error(`Too many malformed ${source} archive records (>${MAX_SKIPPED_RECORDS})`)
      }
      continue
    }
    out.push(record.data)
  }
  return out
}

export function readArchiveSnapshot(root: string) {
  return gunzipSync(readFileSync(join(root, archiveSnapshot)))
    .toString("utf8")
    .trimEnd()
    .split("\n")
    .filter(Boolean)
    .map((line) => recordSchema.parse(JSON.parse(line)))
}

function isRetryableHttpStatus(status: number) {
  return status === 408 || status === 429 || (status >= 500 && status <= 599)
}

async function delay(ms: number) {
  if (ms <= 0) return
  await new Promise((resolve) => setTimeout(resolve, ms))
}

export async function get(url: string, baseDelayMs = process.env.VITEST ? 5 : 500) {
  for (let attempt = 0; attempt <= MAX_FETCH_RETRIES; attempt++) {
    let response: Response
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    } catch (error) {
      if (attempt < MAX_FETCH_RETRIES) {
        await delay(baseDelayMs * 2 ** attempt)
        continue
      }
      throw error
    }
    if (!response.ok) {
      if (isRetryableHttpStatus(response.status) && attempt < MAX_FETCH_RETRIES) {
        await delay(baseDelayMs * 2 ** attempt)
        continue
      }
      throw new Error(`${url}: ${response.status} ${response.statusText}`)
    }
    return response
  }
  throw new Error(`${url}: retry limit exceeded`)
}

export async function refreshArchiveSnapshot(
  root: string,
  options: { allowShrink?: boolean; retryDelayMs?: number } = {},
) {
  const retryDelayMs = options.retryDelayMs
  const [recipes, releases, gnu, nongnu] = await Promise.all([
    get("https://melpa.org/recipes.json", retryDelayMs).then((r) => r.json()),
    get("https://melpa.org/archive.json", retryDelayMs).then((r) => r.json()),
    get(archiveUrls["gnu-elpa"] + "archive-contents", retryDelayMs).then((r) => r.text()),
    get(archiveUrls["nongnu-elpa"] + "archive-contents", retryDelayMs).then((r) => r.text()),
  ])
  const melpaPackages = parseMelpa(recipes, releases)
  const gnuPackages = parseElpa(gnu, "gnu-elpa")
  const nongnuPackages = parseElpa(nongnu, "nongnu-elpa")
  const snapshotPath = join(root, archiveSnapshot)
  if (existsSync(snapshotPath)) {
    const previous = readArchiveSnapshot(root)
    const previousCounts: Record<string, number> = {
      melpa: 0,
      "gnu-elpa": 0,
      "nongnu-elpa": 0,
    }
    for (const record of previous) {
      previousCounts[record.source] = (previousCounts[record.source] ?? 0) + 1
    }
    assertNoExcessiveShrinkage(
      previousCounts,
      {
        melpa: melpaPackages.length,
        "gnu-elpa": gnuPackages.length,
        "nongnu-elpa": nongnuPackages.length,
      },
      { allowShrink: options.allowShrink },
    )
  }
  const packages = [...melpaPackages, ...gnuPackages, ...nongnuPackages]
  writeFileSync(
    snapshotPath,
    gzipSync(packages.map((pkg) => JSON.stringify(pkg)).join("\n") + "\n"),
  )
  console.log(
    `Indexed MELPA: ${melpaPackages.length}, GNU ELPA: ${gnuPackages.length}, NonGNU ELPA: ${nongnuPackages.length}`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await refreshArchiveSnapshot(process.cwd())
}
