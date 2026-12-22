import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vite-plus/test"

const FORBIDDEN_SYMBOLS: ReadonlyArray<{ char: string; code: string; label: string }> = [
  { char: "\u00b7", code: "U+00B7", label: "middle dot" },
  { char: "\u30fb", code: "U+30FB", label: "katakana middle dot" },
  { char: "\u2014", code: "U+2014", label: "em dash" },
]

const EXCLUDED_LEAN_PREFIXES = ["checker/src/lib.rs", "checker/lean/", "checker/audit/"]

export function isLeanExcludedPath(relPath: string): boolean {
  const normalized = relPath.replaceAll("\\", "/")
  return EXCLUDED_LEAN_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(prefix),
  )
}

export function findForbiddenSymbols(
  content: string,
  relPath: string,
): Array<{ file: string; line: number; code: string }> {
  if (isLeanExcludedPath(relPath)) return []
  const findings: Array<{ file: string; line: number; code: string }> = []
  const lines = content.split(/\r?\n/)
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? ""
    for (const symbol of FORBIDDEN_SYMBOLS) {
      if (line.includes(symbol.char)) {
        findings.push({ file: relPath, line: index + 1, code: symbol.code })
      }
    }
  }
  return findings
}

function collectFiles(dir: string, extensions: ReadonlySet<string>): string[] {
  const results: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      results.push(...collectFiles(full, extensions))
    } else if (extensions.has(path.extname(entry))) {
      results.push(full)
    }
  }
  return results
}

describe("public documentation and UI wording symbols", () => {
  it("detects every forbidden symbol in dummy strings and skips Lean proof files", () => {
    const dummy = "bad\u00b7one\nbad\u30fbtwo\nbad\u2014three"
    expect(findForbiddenSymbols(dummy, "README.md")).toEqual([
      { file: "README.md", line: 1, code: "U+00B7" },
      { file: "README.md", line: 2, code: "U+30FB" },
      { file: "README.md", line: 3, code: "U+2014" },
    ])
    expect(findForbiddenSymbols(dummy, "checker/src/lib.rs")).toEqual([])
    expect(findForbiddenSymbols(dummy, "checker/lean/Elispore.lean")).toEqual([])
    expect(findForbiddenSymbols(dummy, "checker/audit/Audit/Policy.lean")).toEqual([])
  })

  it("contains zero U+00B7, U+30FB, or U+2014 in docs, HTML, public text, and src/", () => {
    const root = process.cwd()
    const explicitFiles = ["README.md", "checker/README.md", "AGENTS.md", "index.html"].map((rel) =>
      path.join(root, rel),
    )
    const publicFiles = readdirSync(path.join(root, "public"))
      .filter((name) => name.endsWith(".html") || name.endsWith(".txt"))
      .map((name) => path.join(root, "public", name))
    const srcFiles = collectFiles(path.join(root, "src"), new Set([".ts", ".tsx", ".css"]))

    const findings: Array<{ file: string; line: number; code: string }> = []
    for (const absPath of [...explicitFiles, ...publicFiles, ...srcFiles]) {
      const relPath = path.relative(root, absPath).replaceAll("\\", "/")
      const text = readFileSync(absPath, "utf8")
      findings.push(...findForbiddenSymbols(text, relPath))
    }
    expect(findings).toEqual([])
  })
})
