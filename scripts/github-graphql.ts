import { execFileSync } from "node:child_process"
import * as z from "zod"

const MAX_API_RETRIES = 3

function sleepSync(ms: number) {
  if (ms <= 0) return
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

export const notFoundErrorSchema = z.object({
  type: z.literal("NOT_FOUND"),
  path: z.tuple([z.string()]),
})

export function graphqlBatchResultSchema<T extends z.ZodType>(itemSchema: T) {
  return z.object({
    data: z.record(z.string(), itemSchema.nullable()),
    errors: z.array(notFoundErrorSchema).optional(),
  })
}

const partialNotFoundEnvelopeSchema = z.object({
  data: z.record(z.string(), z.unknown()),
  errors: z.array(notFoundErrorSchema),
})

export function repositoryField(alias: string, repository: string, fields: string) {
  const [owner, name] = repository.split("/")
  return `${alias}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) {
    ${fields}
  }`
}

export interface GhApiOptions {
  maxRetries?: number
  baseDelayMs?: number
  exec?: (args: string[]) => string
}

export function ghApi(path: string, args: string[] = [], options: GhApiOptions = {}): unknown {
  const maxRetries = options.maxRetries ?? MAX_API_RETRIES
  const baseDelayMs = options.baseDelayMs ?? (process.env.VITEST ? 5 : 500)
  const exec =
    options.exec ??
    ((cliArgs: string[]) =>
      execFileSync("gh", cliArgs, { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 }))

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return JSON.parse(exec(["api", path, ...args]))
    } catch (cause) {
      if (
        path === "graphql" &&
        cause &&
        typeof cause === "object" &&
        "stdout" in cause &&
        typeof cause.stdout === "string"
      ) {
        try {
          const parsed: unknown = JSON.parse(cause.stdout)
          if (partialNotFoundEnvelopeSchema.safeParse(parsed).success) {
            return parsed
          }
        } catch {
          // Not a valid JSON stdout envelope; fall through to retry handling.
        }
      }
      if (attempt < maxRetries) {
        sleepSync(baseDelayMs * 2 ** attempt)
        continue
      }
      throw cause
    }
  }
  throw new Error("Unreachable retry exhaustion")
}

export function graphqlLookup(
  query: string,
  runApi: (path: string, args: string[]) => unknown = (path, args) => ghApi(path, args),
): unknown {
  try {
    return runApi("graphql", ["-f", `query=${query}`])
  } catch (cause) {
    if (
      cause &&
      typeof cause === "object" &&
      "stdout" in cause &&
      typeof cause.stdout === "string"
    ) {
      try {
        const result: unknown = JSON.parse(cause.stdout)
        if (partialNotFoundEnvelopeSchema.safeParse(result).success) return result
      } catch {
        throw cause
      }
    }
    throw cause
  }
}

export function assertNoExcessiveShrinkage(
  previousCounts: Readonly<Record<string, number>>,
  nextCounts: Readonly<Record<string, number>>,
  options: { allowShrink?: boolean; maxDropRatio?: number } = {},
): void {
  const allowShrink = options.allowShrink ?? process.env.ELISPORE_ALLOW_CATALOG_SHRINK === "1"
  if (allowShrink) return
  const maxDropRatio = options.maxDropRatio ?? 0.1
  for (const [source, previous] of Object.entries(previousCounts)) {
    if (previous <= 0) continue
    const next = nextCounts[source] ?? 0
    if (next < previous) {
      const dropRatio = (previous - next) / previous
      if (dropRatio > maxDropRatio + 1e-12) {
        const percent = (dropRatio * 100).toFixed(1)
        throw new Error(
          `Snapshot shrinkage guard triggered for ${source}: ${previous} -> ${next} (-${percent}%, max allowed ${(maxDropRatio * 100).toFixed(1)}%). Set ELISPORE_ALLOW_CATALOG_SHRINK=1 to override.`,
        )
      }
    }
  }
}
