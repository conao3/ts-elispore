import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vite-plus/test"
import { scanCatalog } from "../scripts/scan-elsmith"
import { entrySchema } from "./catalog"

const diagnostic = {
  Code: "unused-local",
  Message: "Unused binding",
  Line: 1,
  Character: 3,
  Severity: "warning",
}
function fixture(files: string[]) {
  const root = mkdtempSync(join(tmpdir(), "elsmith-"))
  for (const file of files) {
    mkdirSync(join(root, file, ".."), { recursive: true })
    writeFileSync(join(root, file), "(provide 'demo)")
  }
  return root
}

test("isolates failed scans, deduplicates catalog keys and records missing sources", ({
  onTestFinished,
}) => {
  const root = fixture([
    "melpa/a/a.el",
    "melpa/b/b.el",
    "melpa/c/README",
    "github/user/demo/demo.el",
  ])
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const repo = entrySchema.parse({
    id: 1,
    name: "user/demo",
    description: "",
    url: "https://github.com/user/demo",
    sources: ["github"],
    stars: 1,
    license: null,
    updated: "2026-01-01T00:00:00Z",
    topics: [],
  })
  const arch = {
    ...repo,
    sources: undefined,
    archives: ["a", "b", "c", "d"].map((name) => ({ source: "melpa" as const, name })),
  }
  const output = scanCatalog([arch, arch, repo], root, (_, file) => {
    if (file === "a.el") throw new Error("process failed")
    if (file === "b.el") return { Diagnostics: [{}] }
    return { Diagnostics: [] }
  })
  expect(output.properties.missing).toEqual(["melpa/d"])
  expect(Object.keys(output.properties.failures)).toEqual(["melpa/a", "melpa/b", "melpa/c"])
  expect(output.runs.map((run) => run.properties)).toEqual([
    { package: "github/user/demo", files: 1, warnings: 0, errors: 0, byRule: {} },
  ])
})

test("batch CLI stores per-package SARIF from offline elsmith JSON reports", ({
  onTestFinished,
}) => {
  const root = fixture([
    "melpa/0x0/lib/a b.el",
    "melpa/0x0/demo.el",
    "melpa/0x0/.git/skipped.el",
    "melpa/0x0/README",
  ])
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const output = join(root, "report.sarif")
  writeFileSync(
    join(root, "elsmith"),
    `#!/usr/bin/env node
const [,,...args]=process.argv
if(args.slice(0,5).join(" ")!=="--output json check check-file --workspace-root" || args[6]!=="--file" || !args[7].startsWith(args[5]+"/")) process.exit(252)
const warning=${JSON.stringify(diagnostic)}
console.log(JSON.stringify({Diagnostics:args[7].endsWith("demo.el")?[warning,{...warning,Code:"syntax",Severity:"error"}]:[warning]}))
`,
    { mode: 0o755 },
  )
  execFileSync(process.execPath, ["scripts/scan-elsmith.ts", root, output], {
    env: { ...process.env, PATH: root + ":" + process.env.PATH },
  })
  const sarif = JSON.parse(readFileSync(output, "utf8"))
  expect(sarif.version).toBe("2.1.0")
  expect(sarif.runs).toHaveLength(1)
  expect(sarif.runs[0].properties).toEqual({
    package: "melpa/0x0",
    files: 2,
    warnings: 2,
    errors: 1,
    byRule: { "unused-local": 2, syntax: 1 },
  })
  expect(sarif.runs[0].results[2]).toEqual({
    ruleId: "unused-local",
    level: "warning",
    message: { text: "Unused binding" },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: "melpa/0x0/lib/a%20b.el" },
          region: { startLine: 2, startColumn: 4 },
        },
      },
    ],
  })
}, 15000)
