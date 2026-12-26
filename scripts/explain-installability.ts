import { readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"
import * as z from "zod"
import { packageNameSchema } from "../src/catalog.ts"
import { readArchiveSnapshot, type ArchiveRecord } from "./package-archives.ts"

const release = z
  .string()
  .regex(/^\d+(\.\d+)*$/)
  .refine((s) => s.split(".").every((n) => Number.isSafeInteger(Number(n))))
const builtinsSchema = z.record(release, z.record(packageNameSchema, release))
const defaults = ["27.2", "28.2", "29.4", "30.1"]

function compare(a: string, b: string) {
  const left = a.split(".").map(Number)
  const right = b.split(".").map(Number)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0)
    if (difference) return difference
  }
  return 0
}

type Blocker = {
  path: string[]
  reason: "missing" | "unknown-requirements" | "version" | "emacs"
  required?: string
  available?: string
}

// A fixed set of releases makes each unsatisfied edge fatal for every parent.
// Propagate one witness per package, including through cycles and shared subgraphs.
function blockers(
  packages: Map<string, ArchiveRecord>,
  emacs: string,
  builtins: Map<string, string>,
  bump?: { name: string; minimum: string },
) {
  const parents = new Map<string, string[]>()
  const blocked = new Map<string, Blocker>()
  for (const [name, pkg] of packages) {
    if (!pkg.requires) {
      blocked.set(name, { path: [name], reason: "unknown-requirements" })
      continue
    }
    for (const [dep, numbers] of pkg.requires) {
      const required = numbers.join(".")
      const builtin = dep === "emacs" ? undefined : builtins.get(dep)
      if (builtin && compare(builtin, required) >= 0) continue
      const archive = packages.get(dep)?.version
      const available =
        dep === "emacs"
          ? emacs
          : builtin && (!archive || compare(builtin, archive) > 0)
            ? builtin
            : archive
      if (!available || compare(available, required) < 0) {
        blocked.set(name, {
          path: [name, dep],
          reason: !available ? "missing" : dep === "emacs" ? "emacs" : "version",
          required,
          available,
        })
        break
      }
      if (dep !== "emacs") {
        const list = parents.get(dep) ?? []
        list.push(name)
        parents.set(dep, list)
      }
    }
    if (bump?.name === name && compare(emacs, bump.minimum) < 0 && !blocked.has(name)) {
      blocked.set(name, {
        path: [name, "emacs"],
        reason: "emacs",
        required: bump.minimum,
        available: emacs,
      })
    }
  }
  // Map iteration visits appended entries in breadth-first order.
  for (const [name, blocker] of blocked) {
    for (const parent of parents.get(name) ?? []) {
      if (!blocked.has(parent)) blocked.set(parent, { ...blocker, path: [parent, ...blocker.path] })
    }
  }
  return blocked
}

export function explainInstallability(
  records: ArchiveRecord[],
  name: string,
  targets = defaults,
  minimum?: string,
  builtins: z.infer<typeof builtinsSchema> = {},
) {
  builtinsSchema.parse(builtins)
  packageNameSchema.parse(name)
  z.array(release).min(1).parse(targets)
  if (minimum !== undefined) release.parse(minimum)
  const packages = new Map<string, ArchiveRecord>()
  for (const record of records) {
    const current = packages.get(record.name)
    if (record.version && (!current?.version || compare(record.version, current.version) > 0))
      packages.set(record.name, record)
  }
  const pkg = packages.get(name)
  if (!pkg) throw new Error("No archive release for " + name)
  return targets.map((emacs) => {
    const bundled = new Map(Object.entries(builtins[emacs] ?? {}))
    const before = blockers(packages, emacs, bundled)
    const blocker = before.get(name)
    const result = {
      emacs,
      name,
      source: pkg.source,
      version: pkg.version,
      installable: !blocker,
      blocker,
    }
    if (minimum === undefined) return result
    const after = blockers(packages, emacs, bundled, { name, minimum })
    const impacted = Array.from(after, ([dependent, cause]) => ({ name: dependent, ...cause }))
      .filter((item) => item.name !== name && !before.has(item.name))
      .toSorted((a, b) => a.name.localeCompare(b.name, "en"))
    return {
      ...result,
      bump: { minimum, installable: !after.has(name), blocker: after.get(name), impacted },
    }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      builtins: { type: "string" },
      emacs: { type: "string", multiple: true },
      bump: { type: "string" },
    },
  })
  if (positionals.length !== 1)
    throw new Error(
      "Usage: explain-installability PACKAGE [--emacs VERSION]... [--bump VERSION] [--builtins FILE]",
    )
  console.log(
    JSON.stringify(
      explainInstallability(
        readArchiveSnapshot(process.cwd()),
        positionals[0]!,
        values.emacs,
        values.bump,
        values.builtins ? JSON.parse(readFileSync(values.builtins, "utf8")) : {},
      ),
      null,
      2,
    ),
  )
}
