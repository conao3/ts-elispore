import { writeFileSync } from "node:fs"
import { posix } from "node:path"
import { pathToFileURL } from "node:url"
import * as z from "zod"
import { readList } from "../src/recipe-form.ts"
import { readStagedRecipes } from "./catalog-import.ts"
import { graphqlBatchResultSchema, graphqlLookup, repositoryField } from "./github-graphql.ts"
import { githubRepository, type Recipe } from "./melpa.ts"

function directoryDepth(directory: string): number {
  return directory ? directory.split("/").length : 0
}

function candidateDirectories(name: string, files?: string) {
  const directories = new Map([
    ["", 2],
    ["lisp", 3],
  ])
  for (const form of files ? readList(files) : []) {
    if (form.kind !== "string") continue
    const parts = form.value.replace(/^(?:\.\/)+/, "").split("/")
    const pattern = parts.pop()
    if (pattern === undefined) continue
    if (parts.some((part) => !part || part === ".." || /[*?[\]]/.test(part))) continue
    const directory = parts.join("/")
    if (directory) directories.set(directory, 1)
    else if (posix.matchesGlob(`${name}.el`, pattern)) directories.set("", 0)
  }
  return [...directories].map(([path, priority]) => ({
    path,
    priority,
    depth: directoryDepth(path),
  }))
}

const directoryObjectSchema = z.record(z.string(), z.string())
const directoryFieldsSchema = z.record(z.string(), directoryObjectSchema.nullable())
const resultSchema = graphqlBatchResultSchema(directoryFieldsSchema)

export function resolveDirectories(recipes: Recipe[], query: (query: string) => unknown) {
  const resolved = new Map<string, string>()
  const staged = recipes.flatMap((melpa) => {
    const name = githubRepository(melpa)
    return name ? [{ name, melpa }] : []
  })
  for (let start = 0; start < staged.length; start += 25) {
    const batch = staged.slice(start, start + 25).map(({ name, melpa }) => ({
      name,
      melpa,
      directories: candidateDirectories(melpa.name, melpa.files),
    }))
    const fields = batch.map(({ name, melpa, directories }, i) =>
      repositoryField(
        `r${i}`,
        name,
        directories
          .map(({ path: dir }, index) => {
            const path = `${dir ? dir + "/" : ""}${melpa.name}.el`
            return `d${index}: object(expression: ${JSON.stringify(`${melpa.branch ?? "HEAD"}:${path}`)}) { __typename }`
          })
          .join("\n"),
      ),
    )
    const { data, errors } = resultSchema.parse(query(`{ ${fields.join("\n")} }`))
    const missing = new Set(errors?.map(({ path: [key] }) => key))
    for (const [i, { melpa, directories }] of batch.entries()) {
      const key = `r${i}`
      const result = data[key]
      if (result === null && missing.has(key)) continue
      if (!result || directories.some((_, index) => !(`d${index}` in result)))
        throw new Error(`Incomplete GitHub response for ${melpa.name}`)
      const found = directories.filter((_, index) => result[`d${index}`]?.["__typename"] === "Blob")
      const compare = (a: (typeof found)[number], b: (typeof found)[number]) =>
        a.priority - b.priority || a.depth - b.depth
      found.sort(compare)
      const [first, second] = found
      if (first && (!second || compare(first, second) < 0)) {
        resolved.set(melpa.name, first.path)
      }
    }
  }
  return Object.fromEntries([...resolved].toSorted(([a], [b]) => a.localeCompare(b, "en")))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const recipes = readStagedRecipes(process.cwd())
  const directories = resolveDirectories(recipes, (q) => graphqlLookup(q))
  writeFileSync("examples/melpa-lisp-dirs.json", JSON.stringify(directories, null, 2) + "\n")
  const found = Object.values(directories)
  console.log(
    `Resolved ${found.filter(Boolean).length} subdirectories, ${found.filter((dir) => !dir).length} root paths, ${recipes.length - found.length} unresolved`,
  )
}
