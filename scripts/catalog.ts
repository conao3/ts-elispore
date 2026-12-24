import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import * as z from "zod"
import { catalogSchema, entrySchema, packageNameSchema } from "../src/catalog.ts"
import {
  assertNoExcessiveShrinkage,
  ghApi,
  graphqlBatchResultSchema,
  graphqlLookup,
  repositoryField,
  type GhApiOptions,
} from "./github-graphql.ts"
import { refreshGithubMetadata } from "./github-metadata.ts"
import { refreshArchiveSnapshot } from "./package-archives.ts"

export { assertNoExcessiveShrinkage }

const repo = z.object({
  id: z.number(),
  full_name: z.string(),
  language: z.string().nullable(),
  owner: z.object({ type: z.enum(["User", "Organization"]) }),
  description: z.string().nullable(),
  html_url: z.string(),
  stargazers_count: z.number(),
  pushed_at: z.string(),
  archived: z.boolean(),
  fork: z.boolean(),
  topics: z.array(z.string()).default([]),
  license: z.object({ spdx_id: z.string() }).nullable(),
})

const searchResponseSchema = z.object({
  incomplete_results: z.boolean(),
  items: z.array(repo),
})

export function parseSearchResponse(value: unknown) {
  const parsed = searchResponseSchema.parse(value)
  if (parsed.incomplete_results) {
    throw new Error("GitHub search API returned incomplete_results: true")
  }
  return parsed
}

export function api(path: string, args: string[] = [], options?: GhApiOptions): unknown {
  return ghApi(path, args, options)
}

export function githubCatalogEntry(value: unknown, packageName?: string) {
  const r = repo.parse(value)
  return entrySchema.parse({
    packageName,
    id: r.id,
    name: r.full_name,
    description: r.description ?? "",
    url: r.html_url,
    stars: r.stargazers_count,
    updated: r.pushed_at,
    archived: r.archived,
    topics: r.topics,
    license: r.license?.spdx_id ?? null,
    language: r.language,
    ownerType: r.owner.type,
  })
}

export function recentPushedCutoff(now: Date = new Date()): string {
  const year = now.getUTCFullYear() - 1
  const month = String(now.getUTCMonth() + 1).padStart(2, "0")
  return `${year}-${month}-01`
}

export function discoveryQueries(now: Date = new Date()) {
  const cutoff = recentPushedCutoff(now)
  return [
    { q: 'language:"Emacs Lisp" stars:>=20 fork:false', pages: 4 },
    { q: "topic:emacs-package fork:false", pages: 2 },
    { q: "user:conao3 topic:emacs-package fork:false", pages: 1 },
    { q: `language:"Emacs Lisp" pushed:>${cutoff} fork:false`, pages: 2 },
    ...["emacs-packages", "emacs-theme", "emacs-mode", "org-mode", "melpa"].map((topic) => ({
      q: `topic:${topic} fork:false`,
      pages: 1,
    })),
  ]
}

const treeSchema = z
  .object({ entries: z.array(z.object({ name: z.string(), type: z.string() })).optional() })
  .nullable()
export const packageTreesSchema = z.object({ root: treeSchema, lisp: treeSchema })
const batchPackageTreesResultSchema = graphqlBatchResultSchema(packageTreesSchema)

export function hasPackageFiles(value: unknown): boolean {
  const trees = packageTreesSchema.parse(value)
  return [trees.root, trees.lisp].some((tree) =>
    tree?.entries?.some((entry) => entry.type === "blob" && entry.name.endsWith(".el")),
  )
}

function libraryFiles(tree: z.infer<typeof treeSchema>): string[] {
  return (tree?.entries ?? []).flatMap(({ name, type }) =>
    type === "blob" &&
    name.endsWith(".el") &&
    !name.startsWith(".") &&
    !/(?:-pkg|-autoloads|-tests?)\.el$/.test(name) &&
    !["test.el", "tests.el"].includes(name)
      ? [name.slice(0, -".el".length)]
      : [],
  )
}

export function mainPackageName(value: unknown): string | undefined {
  const trees = packageTreesSchema.parse(value)
  const [name, ...others] = [...libraryFiles(trees.root), ...libraryFiles(trees.lisp)]
  return others.length === 0 && packageNameSchema.safeParse(name).success ? name : undefined
}

export function packagesInBatch<T extends { full_name: string }>(
  batch: readonly T[],
  response: unknown,
): { repository: T; packageName?: string }[] {
  const { data, errors } = batchPackageTreesResultSchema.parse(response)
  const missing = new Set(errors?.map(({ path: [key] }) => key))
  const kept: { repository: T; packageName?: string }[] = []
  for (const [i, candidate] of batch.entries()) {
    const key = `r${i}`
    const trees = data[key]
    if (trees === null && missing.has(key)) continue
    if (!trees) {
      throw new Error(`Incomplete GitHub GraphQL tree response for ${candidate.full_name}`)
    }
    if (hasPackageFiles(trees))
      kept.push({ repository: candidate, packageName: mainPackageName(trees) })
  }
  return kept
}

export function filterBatchWithPackageFiles<T extends { full_name: string }>(
  batch: readonly T[],
  response: unknown,
): T[] {
  return packagesInBatch(batch, response).map(({ repository }) => repository)
}

export function isPackageCandidate(r: {
  full_name: string
  fork: boolean
  topics: string[]
}): boolean {
  const name = r.full_name.split("/")[1] ?? ""
  return (
    !r.fork &&
    !/^(?:awesome-.*|emacs|remacs)$/i.test(name) &&
    !r.topics.some((topic) => ["mirror", "style-guide", "styleguide"].includes(topic)) &&
    !/^(?:\.?emacs\.d|emacs-d|dotfiles|doom-?emacs|spacemacs|prelude|configuration|.*-configuration|.*-config)$/i.test(
      name,
    )
  )
}

function refresh() {
  const discovery = discoveryQueries()
  const all = new Map<number, z.infer<typeof repo>>()
  for (const { q, pages } of discovery) {
    for (let page = 1; page <= pages; page++) {
      const result = parseSearchResponse(
        api(
          `search/repositories?${new URLSearchParams({ q, per_page: "100", page: String(page), sort: q.includes("pushed") ? "updated" : "stars" })}`,
        ),
      )
      for (const r of result.items) all.set(r.id, r)
      if (result.items.length < 100) break
    }
  }
  const candidates = [...all.values()].filter(isPackageCandidate)
  const packages: { repository: z.infer<typeof repo>; packageName?: string }[] = []
  for (let start = 0; start < candidates.length; start += 25) {
    const batch = candidates.slice(start, start + 25)
    const fields = batch.map((r, i) =>
      repositoryField(
        `r${i}`,
        r.full_name,
        `
      root: object(expression: "HEAD:") { ... on Tree { entries { name type } } }
      lisp: object(expression: "HEAD:lisp") { ... on Tree { entries { name type } } }
    `,
      ),
    )
    const response = graphqlLookup(`{ ${fields.join("\n")} }`, api)
    packages.push(...packagesInBatch(batch, response))
  }
  const entries = packages
    .map(({ repository, packageName }) => githubCatalogEntry(repository, packageName))
    .toSorted((a, b) => a.name.localeCompare(b.name))
  if (existsSync("public/catalog.json")) {
    const previous = catalogSchema.parse(JSON.parse(readFileSync("public/catalog.json", "utf8")))
    assertNoExcessiveShrinkage({ github: previous.entries.length }, { github: entries.length })
  }
  const data = catalogSchema.parse({
    generatedAt: new Date().toISOString(),
    sources: discovery.map(({ q }) => q),
    entries,
  })
  writeFileSync("public/catalog.json", JSON.stringify(data, null, 2) + "\n")
  console.log(`Indexed ${entries.length} GitHub repositories`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await refreshArchiveSnapshot(process.cwd())
  refresh()
  if (process.env.ELISPORE_GITHUB_METADATA !== "skip") refreshGithubMetadata(process.cwd())
}
