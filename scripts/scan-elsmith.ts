import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import * as z from "zod"
import { catalogSchema, type Entry } from "../src/catalog.ts"
import { checkPackages } from "../src/checks.ts"
import { publishedCatalog } from "./catalog-import.ts"

const report = z.object({
  Diagnostics: z.array(
    z.object({
      Code: z.string().min(1),
      Message: z.string(),
      Severity: z.enum(["warning", "error"]),
      Line: z.int().nonnegative(),
      Character: z.int().nonnegative(),
    }),
  ),
})

function checkFile(directory: string, file: string): unknown {
  const output = execFileSync(
    "elsmith",
    [
      "--output",
      "json",
      "check",
      "check-file",
      "--workspace-root",
      directory,
      "--file",
      join(directory, file),
    ],
    {
      encoding: "utf8",
      timeout: 60000,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    },
  )
  return JSON.parse(output)
}

function lispFiles(directory: string, prefix = ""): string[] {
  return readdirSync(join(directory, prefix), { withFileTypes: true }).flatMap((entry) => {
    const file = join(prefix, entry.name)
    if (entry.isDirectory() && entry.name !== ".git") return lispFiles(directory, file)
    return entry.isFile() && file.endsWith(".el") ? [file] : []
  })
}

function scanPackage(directory: string, key: string, run: typeof checkFile) {
  const files = lispFiles(directory).toSorted()
  if (!files.length) throw new Error("No .el files")
  const byRule = new Map<string, number>()
  const results = files.flatMap((file) => {
    const { Diagnostics } = report.parse(run(directory, file))
    return Diagnostics.map(({ Code, Message, Severity, Line, Character }) => {
      byRule.set(Code, (byRule.get(Code) ?? 0) + 1)
      return {
        ruleId: Code,
        level: Severity,
        message: { text: Message },
        locations: [
          {
            physicalLocation: {
              artifactLocation: {
                uri: [...key.split("/"), ...file.split("/")].map(encodeURIComponent).join("/"),
              },
              region: { startLine: Line + 1, startColumn: Character + 1 },
            },
          },
        ],
      }
    })
  })
  const warnings = results.filter((result) => result.level === "warning").length
  return {
    files: files.length,
    warnings,
    errors: results.length - warnings,
    byRule: Object.fromEntries(byRule),
    results,
  }
}

export function scanCatalog(entries: Entry[], root: string, run = checkFile) {
  const keys = new Set(entries.flatMap(checkPackages).map((pkg) => pkg.key))
  const runs = []
  const failures: Record<string, string> = {}
  const missing: string[] = []
  for (const key of [...keys].toSorted()) {
    if (key.split("/").some((segment) => segment === ".." || segment === "."))
      throw new Error("Invalid package path")
    const directory = resolve(root, key)
    if (!existsSync(directory)) {
      missing.push(key)
      continue
    }
    try {
      const { results, ...summary } = scanPackage(directory, key, run)
      runs.push({
        tool: { driver: { name: "elsmith" } },
        automationDetails: { id: key + "/" },
        properties: { package: key, ...summary },
        results,
      })
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") throw error
      failures[key] = String(error)
    }
  }
  return { version: "2.1.0", runs, properties: { missing, failures } }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [root, output, ...extra] = process.argv.slice(2)
  if (!root || !output || extra.length)
    throw new Error("Usage: scan-elsmith SOURCE_ROOT OUTPUT.sarif")
  const { entries } = catalogSchema.parse(JSON.parse(publishedCatalog(process.cwd())))
  const sarif = scanCatalog(entries, root)
  writeFileSync(output, JSON.stringify(sarif) + "\n")
  const failed = Object.keys(sarif.properties.failures).length
  console.log(
    `Scanned ${sarif.runs.length}, failed ${failed}, missing ${sarif.properties.missing.length}`,
  )
  if (failed || !sarif.runs.length) process.exitCode = 1
}
