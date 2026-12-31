import * as z from "zod"

z.config({ jitless: true })
export const archiveSourceSchema = z.enum(["melpa", "gnu-elpa", "nongnu-elpa"])
export const sourceSchema = z.enum(["github", ...archiveSourceSchema.options])
export type Source = z.infer<typeof sourceSchema>
export const sourceLabels: Record<Source, string> = {
  github: "GitHub search",
  melpa: "MELPA",
  "gnu-elpa": "GNU ELPA",
  "nongnu-elpa": "NonGNU ELPA",
}
export const packageNameSchema = z.string().regex(/^[a-zA-Z0-9@][a-zA-Z0-9@+_.-]*$/)

export function normalizeSafeUrl(
  value?: string,
  protocols: readonly string[] = ["https:", "http:"],
): string | undefined {
  const url = value ? URL.parse(value) : null
  if (!url || !protocols.includes(url.protocol) || url.password) return undefined
  if (url.username) {
    if (url.protocol !== "ssh:" || !/^[a-zA-Z0-9._-]+$/.test(url.username)) {
      return undefined
    }
  }
  return url.href
}

const webUrl = z
  .url({ protocol: /^https?$/ })
  .refine(
    (value) => normalizeSafeUrl(value, ["https:", "http:"]) !== undefined,
    "Web URL must not contain credentials.",
  )
const gitUrl = z
  .url({ protocol: /^(https?|git|ssh)$/ })
  .refine(
    (value) => normalizeSafeUrl(value, ["https:", "http:", "git:", "ssh:"]) !== undefined,
    "Git URL contains disallowed credentials.",
  )
const repositoryName = z.string().regex(/^[a-z0-9-]+\/[a-z0-9_.-]+$/i)
export const archivePackageSchema = z.object({
  name: packageNameSchema,
  source: archiveSourceSchema,
  summary: z.string().optional(),
  version: z.string().optional(),
  url: webUrl.optional(),
  gitUrl: gitUrl.optional(),
})
export type ArchivePackage = z.infer<typeof archivePackageSchema>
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
export type Entry = z.infer<typeof entrySchema>
