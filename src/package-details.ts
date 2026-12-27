import * as z from "zod"
import { archiveSourceSchema, packageNameSchema, type Entry } from "./catalog.ts"

const definition = z.tuple([z.string().min(1), z.string()])

/** What `elispore-check --details` reads from the source of a package. */
export const extractedSchema = z.object({
  version: z.string(),
  commentary: z.array(z.string()),
  commentaryWords: z.int().nonnegative(),
  commands: z.array(definition),
  options: z.array(definition),
})
export type Extracted = z.infer<typeof extractedSchema>

/** A package that has its own page. */
export const packageDetailsSchema = extractedSchema.extend({
  name: packageNameSchema,
  source: archiveSourceSchema,
  downloads: z.int().nonnegative().optional(),
  requires: z.array(z.tuple([z.string().min(1), z.string()])),
  dependentCount: z.int().nonnegative(),
  /** The most downloaded packages that require this one. */
  dependents: z.array(z.string()),
  keywords: z.array(z.string()),
})
export type PackageDetails = z.infer<typeof packageDetailsSchema>

/** Details that have a catalog entry, with the entry that supplies their page metadata. */
export function catalogPackages<T extends { source: string; name: string }>(
  details: T[],
  entries: Entry[],
): { details: T; entry: Entry }[] {
  const byPackage = new Map<string, Entry>()
  for (const entry of entries)
    for (const pkg of entry.archives ?? []) byPackage.set(`${pkg.source}/${pkg.name}`, entry)
  return details.flatMap((detail) => {
    const entry = byPackage.get(`${detail.source}/${detail.name}`)
    return entry ? [{ details: detail, entry }] : []
  })
}

export function isPopular(pkg: { stars?: number; downloads?: number; dependentCount: number }) {
  return (pkg.stars ?? 0) >= 200 || (pkg.downloads ?? 0) >= 50_000 || pkg.dependentCount >= 5
}

const words = (text: string) => text.split(/\s+/).filter(Boolean).length

/** Enough upstream text for a page: a long commentary or many definitions, of
 * which at least 40 words appear on the page. */
export function isSubstantial(pkg: Omit<Extracted, "version">) {
  const shown = [
    ...pkg.commentary,
    ...[...pkg.commands, ...pkg.options].map((item) => item.join(" ")),
  ]
  return (
    (pkg.commentaryWords >= 80 || pkg.commands.length + pkg.options.length >= 8) &&
    shown.reduce((sum, text) => sum + words(text), 0) >= 40
  )
}

/** MELPA versions start with the date of the packaged commit. */
export function versionDate(version: string): string | undefined {
  const match = /^(20\d\d)(\d\d)(\d\d)\./.exec(version)
  return match ? `${match[1]}-${match[2]}-${match[3]}` : undefined
}
