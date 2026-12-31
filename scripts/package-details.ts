// Choose the packages that get their own page and read their source.
// The result is committed, so that builds need neither Rust nor the network.
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { gunzipSync, gzipSync } from "node:zlib"
import * as z from "zod"
import { catalogSchema, type ArchivePackage, type Entry } from "../src/catalog.ts"
import {
  extractedSchema,
  isPopular,
  isSubstantial,
  packageDetailsSchema,
  type Extracted,
  type PackageDetails,
} from "../src/package-details.ts"
import { publishedCatalog } from "./catalog-import.ts"
import { archiveUrls, get, readData } from "./package-archives.ts"

export const detailsSnapshot = "examples/package-details.jsonl.gz"
const sourceOrder = ["melpa", "gnu-elpa", "nongnu-elpa"] as const
const dependentLimit = 12

type Requires = [string, string][]
type Metadata = { requires: Requires; keywords: string[] }

const melpaSchema = z.record(
  z.string(),
  z.object({
    deps: z.record(z.string(), z.array(z.int())).nullish(),
    props: z.object({ keywords: z.array(z.string()).nullish() }).nullish(),
  }),
)
const elpaSchema = z
  .tuple([z.unknown()])
  .rest(
    z.tuple([
      z.string(),
      z.literal("."),
      z
        .tuple([
          z.unknown(),
          z.union([
            z.array(z.tuple([z.string(), z.union([z.array(z.number()), z.string()])])),
            z.string(),
          ]),
        ])
        .rest(z.unknown()),
    ]),
  )

export function melpaMetadata(value: unknown): Map<string, Metadata> {
  return new Map(
    Object.entries(melpaSchema.parse(value)).map(([name, { deps, props }]) => [
      name,
      {
        requires: Object.entries(deps ?? {}).map(([pkg, version]) => [pkg, version.join(".")]),
        keywords: props?.keywords ?? [],
      },
    ]),
  )
}

export function elpaMetadata(contents: string): Map<string, Metadata> {
  const [, ...packages] = elpaSchema.parse(readData(contents))
  return new Map(
    packages.map(([name, , [, requires]]) => [
      name,
      {
        requires: Array.isArray(requires)
          ? requires.map(([pkg, version]) => [pkg, Array.isArray(version) ? version.join(".") : ""])
          : [],
        keywords: [],
      },
    ]),
  )
}

export type Candidate = Omit<PackageDetails, keyof z.infer<typeof extractedSchema>> & {
  stars?: number
}

/** Every archived package with its popularity, listed once under its first archive. */
export function candidates(
  entries: Entry[],
  metadata: Record<ArchivePackage["source"], Map<string, Metadata>>,
  downloads: Record<string, number>,
): Candidate[] {
  const packages = new Map<string, { source: ArchivePackage["source"]; entry: Entry }>()
  for (const source of sourceOrder)
    for (const entry of entries)
      for (const pkg of entry.archives ?? [])
        if (pkg.source === source && pkg.version && !packages.has(pkg.name))
          packages.set(pkg.name, { source, entry })
  const dependents = new Map<string, string[]>()
  for (const [name, { source }] of packages)
    for (const [required] of metadata[source].get(name)?.requires ?? [])
      dependents.set(required, [...(dependents.get(required) ?? []), name])
  return [...packages].map(([name, { source, entry }]) => {
    const own = metadata[source].get(name)
    const users = dependents.get(name) ?? []
    return {
      name,
      source,
      stars: entry.stars,
      downloads: downloads[name],
      requires: own?.requires ?? [],
      keywords: own?.keywords ?? [],
      dependentCount: users.length,
      dependents: users
        .toSorted((a, b) => (downloads[b] ?? 0) - (downloads[a] ?? 0) || a.localeCompare(b, "en"))
        .slice(0, dependentLimit),
    }
  })
}

/**
 * The packages with a page, by name. A published page stays when its package falls below a
 * threshold, and it keeps its text when this run could not read the source of the package.
 */
export function detailPages(
  popular: Candidate[],
  extracted: Record<string, Extracted>,
  published: PackageDetails[],
): PackageDetails[] {
  const previous = new Map(published.map((page) => [page.name, page]))
  return popular
    .flatMap((pkg) => {
      const known = previous.get(pkg.name)
      const source = extracted[`${pkg.source}/${pkg.name}`]
      if (!source) return known ? [known] : []
      if (!known && !isSubstantial(source)) return []
      return [packageDetailsSchema.parse({ ...pkg, ...source })]
    })
    .toSorted((a, b) => (a.name < b.name ? -1 : 1))
}

export function readPackageDetails(root: string): PackageDetails[] {
  return gunzipSync(readFileSync(join(root, detailsSnapshot)))
    .toString("utf8")
    .trimEnd()
    .split("\n")
    .map((line) => packageDetailsSchema.parse(JSON.parse(line)))
}

async function refresh(root: string) {
  const [archive, counts, gnu, nongnu] = await Promise.all([
    get("https://melpa.org/archive.json").then((r) => r.json()),
    get("https://melpa.org/download_counts.json").then((r) => r.json()),
    get(archiveUrls["gnu-elpa"] + "archive-contents").then((r) => r.text()),
    get(archiveUrls["nongnu-elpa"] + "archive-contents").then((r) => r.text()),
  ])
  const all = candidates(
    catalogSchema.parse(JSON.parse(publishedCatalog(root))).entries,
    {
      melpa: melpaMetadata(archive),
      "gnu-elpa": elpaMetadata(gnu),
      "nongnu-elpa": elpaMetadata(nongnu),
    },
    z.record(z.string(), z.int().nonnegative()).parse(counts),
  )
  const published = existsSync(join(root, detailsSnapshot)) ? readPackageDetails(root) : []
  const publishedNames = new Set(published.map(({ name }) => name))
  const popular = all.filter((pkg) => publishedNames.has(pkg.name) || isPopular(pkg))
  const target = join(root, "checker/target")
  mkdirSync(target, { recursive: true })
  const output = join(target, "details.json")
  const result = spawnSync(
    "cargo",
    [
      "run",
      "--quiet",
      "--release",
      "--manifest-path",
      "checker/Cargo.toml",
      "--",
      "--details",
      output,
      "--only",
    ].concat(popular.map(({ source, name }) => `${source}/${name}`)),
    { cwd: root, env: { ...process.env, LEANFRAN_OFFLINE: "1" }, stdio: "inherit" },
  )
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error("Could not read the package sources")
  const extracted = z
    .record(z.string(), extractedSchema)
    .parse(JSON.parse(readFileSync(output, "utf8")))
  const pages = detailPages(popular, extracted, published)
  const names = new Set(pages.map(({ name }) => name))
  const missing = [...publishedNames].filter((name) => !names.has(name))
  if (missing.length)
    console.warn(`Published packages missing from the archives: ${missing.join(", ")}`)
  writeFileSync(
    join(root, detailsSnapshot),
    gzipSync(pages.map((page) => JSON.stringify(page)).join("\n") + "\n", { level: 9 }),
  )
  console.log(
    `Packages: ${all.length}; popular: ${popular.length}; with enough content: ${pages.length}`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await refresh(process.cwd())
}
