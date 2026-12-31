import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { gunzipSync, gzipSync } from "node:zlib"
import * as z from "zod"
import { entrySchema, type Entry } from "../src/catalog.ts"
import {
  assertNoExcessiveShrinkage,
  graphqlBatchResultSchema,
  graphqlLookup,
  repositoryField,
} from "./github-graphql.ts"
import {
  githubRepositoryName,
  readArchiveSnapshot,
  type ArchiveRecord,
} from "./package-archives.ts"

export const githubMetadataSnapshot = "examples/github-metadata.jsonl.gz"
const BATCH_SIZE = 50

const recordSchema = z.object({ repository: z.string(), entry: entrySchema })
export type GithubMetadata = z.infer<typeof recordSchema>

const repositorySchema = z.object({
  databaseId: z.int().positive(),
  nameWithOwner: z.string(),
  description: z.string().nullable(),
  url: z.string(),
  stargazerCount: z.number(),
  pushedAt: z.string().nullable(),
  isArchived: z.boolean(),
  isFork: z.boolean(),
  owner: z.object({ __typename: z.enum(["User", "Organization"]) }),
  primaryLanguage: z.object({ name: z.string() }).nullable(),
  licenseInfo: z.object({ spdxId: z.string().nullable() }).nullable(),
  repositoryTopics: z.object({
    nodes: z.array(z.object({ topic: z.object({ name: z.string() }) })),
  }),
})
const batchSchema = graphqlBatchResultSchema(repositorySchema)
const repositoryFields = `
  databaseId nameWithOwner description url stargazerCount pushedAt isArchived isFork
  owner { __typename }
  primaryLanguage { name }
  licenseInfo { spdxId }
  repositoryTopics(first: 20) { nodes { topic { name } } }
`

function metadataEntry(r: z.infer<typeof repositorySchema>): Entry {
  return entrySchema.parse({
    id: r.databaseId,
    name: r.nameWithOwner,
    description: r.description ?? "",
    url: r.url,
    stars: r.stargazerCount,
    updated: r.pushedAt ?? undefined,
    archived: r.isArchived,
    fork: r.isFork,
    topics: r.repositoryTopics.nodes.map(({ topic }) => topic.name),
    license: r.licenseInfo?.spdxId ?? null,
    language: r.primaryLanguage?.name ?? null,
    ownerType: r.owner.__typename,
  })
}

export function archiveRepositories(packages: readonly ArchiveRecord[]): string[] {
  const names = packages.flatMap(({ gitUrl }) => {
    const name = githubRepositoryName(gitUrl)?.toLowerCase()
    return name && /^[a-z0-9-]+\/[a-z0-9_.-]+$/.test(name) ? [name] : []
  })
  return [...new Set(names)].toSorted()
}

export function lookupGithubMetadata(
  repositories: readonly string[],
  query: (query: string) => unknown,
): GithubMetadata[] {
  const records: GithubMetadata[] = []
  for (let start = 0; start < repositories.length; start += BATCH_SIZE) {
    const batch = repositories.slice(start, start + BATCH_SIZE)
    const fields = batch.map((name, i) => repositoryField(`r${i}`, name, repositoryFields))
    const { data, errors } = batchSchema.parse(query(`{ ${fields.join("\n")} }`))
    const missing = new Set(errors?.map(({ path: [key] }) => key))
    for (const [i, repository] of batch.entries()) {
      const key = `r${i}`
      const value = data[key]
      if (value === null && missing.has(key)) continue
      if (!value) throw new Error(`Incomplete GitHub metadata response for ${repository}`)
      records.push({ repository, entry: metadataEntry(value) })
    }
  }
  return records
}

export function readGithubMetadata(root: string): Map<string, Entry> {
  const records = gunzipSync(readFileSync(join(root, githubMetadataSnapshot)))
    .toString("utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => recordSchema.parse(JSON.parse(line)))
  return new Map(records.map(({ repository, entry }) => [repository, entry]))
}

export function writeGithubMetadata(root: string, records: readonly GithubMetadata[]) {
  const lines = records
    .toSorted((a, b) => (a.repository < b.repository ? -1 : 1))
    .map((record) => JSON.stringify(recordSchema.parse(record)) + "\n")
  writeFileSync(join(root, githubMetadataSnapshot), gzipSync(lines.join("")))
}

export function refreshGithubMetadata(
  root: string,
  query: (query: string) => unknown = (q) => graphqlLookup(q),
) {
  const records = lookupGithubMetadata(archiveRepositories(readArchiveSnapshot(root)), query)
  if (existsSync(join(root, githubMetadataSnapshot))) {
    assertNoExcessiveShrinkage(
      { "github-metadata": readGithubMetadata(root).size },
      { "github-metadata": records.length },
    )
  }
  writeGithubMetadata(root, records)
  console.log(`Indexed metadata for ${records.length} archive repositories`)
}
