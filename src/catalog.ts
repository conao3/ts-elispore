import * as z from "zod"
import {
  allSources,
  archiveSources,
  gitProtocols,
  normalizeSafeUrl,
  packageNamePattern,
  repositoryNamePattern,
  webProtocols,
} from "./catalog-types.ts"

export * from "./catalog-types.ts"

z.config({ jitless: true })
export const archiveSourceSchema = z.enum(archiveSources)
export const sourceSchema = z.enum(allSources)
export const packageNameSchema = z.string().regex(packageNamePattern)

const webUrl = z
  .string()
  .refine(
    (value) => normalizeSafeUrl(value, webProtocols) !== undefined,
    "Web URL must be a valid http(s) URL without credentials.",
  )
const gitUrl = z
  .string()
  .refine(
    (value) => normalizeSafeUrl(value, gitProtocols) !== undefined,
    "Git URL must be a valid URL without disallowed credentials.",
  )
const repositoryName = z.string().regex(repositoryNamePattern)
export const archivePackageSchema = z.object({
  name: packageNameSchema,
  source: archiveSourceSchema,
  summary: z.string().optional(),
  version: z.string().optional(),
  url: webUrl.optional(),
  gitUrl: gitUrl.optional(),
})
export const melpaRecipeSchema = z.object({
  name: packageNameSchema,
  fetcher: z.string().min(1),
  repo: z.string().min(1).optional(),
  url: z.string().min(1).optional(),
  branch: z.string().min(1).optional(),
  commit: z.string().min(1).optional(),
  files: z.string().optional(),
  lispDir: z.string().optional(),
})
export const entrySchema = z.object({
  id: z.int(),
  name: z.union([repositoryName, packageNameSchema]),
  description: z.string(),
  url: webUrl,
  stars: z.int().nonnegative().optional(),
  updated: z.iso.datetime().optional(),
  archived: z.boolean().optional(),
  fork: z.boolean().optional(),
  topics: z.array(z.string()),
  license: z.string().nullable(),
  language: z.string().nullable().default(null),
  ownerType: z.enum(["User", "Organization"]).optional(),
  packageName: packageNameSchema.optional(),
  melpaRecipes: z.array(melpaRecipeSchema).optional(),
  archives: z.array(archivePackageSchema).optional(),
  sources: z.array(sourceSchema).optional(),
})
export const catalogSchema = z.object({
  generatedAt: z.iso.datetime(),
  sources: z.array(z.string()),
  entries: z
    .array(entrySchema)
    .refine(
      (entries) => new Set(entries.map(({ id }) => id)).size === entries.length,
      "Package IDs must be unique.",
    ),
})
