import { expect, test } from "vite-plus/test"
import { oneYearAgoDate, packageCount, relativeTime } from "./presentation"
import { tokenizeSnippet } from "./snippet"

test("formats relative dates at day, month and year boundaries", () => {
  const now = Date.parse("2026-11-21T00:00:00Z")
  expect(relativeTime("2026-11-21", now)).toBe("Today")
  expect(relativeTime("2026-11-18", now)).toBe("3d ago")
  expect(relativeTime("2026-06-21", now)).toBe("5mo ago")
  expect(relativeTime("2024-11-21", now)).toBe("2y ago")
})

test("counts packages in the singular and plural", () => {
  expect([0, 1, 2, 1234].map(packageCount)).toEqual([
    "0 packages",
    "1 package",
    "2 packages",
    "1,234 packages",
  ])
})

test("computes one-year-ago UTC date across leap years and year boundaries", () => {
  expect(oneYearAgoDate(new Date("2026-12-22T10:24:33Z"))).toBe("2025-12-22")
  expect(oneYearAgoDate(new Date("2024-02-29T23:59:59Z"))).toBe("2023-02-28")
  expect(oneYearAgoDate(new Date("2025-02-28T12:00:00Z"))).toBe("2024-02-28")
  expect(oneYearAgoDate(new Date("2025-01-01T00:00:00Z"))).toBe("2024-01-01")
  expect(oneYearAgoDate(new Date("2027-01-01T00:00:01Z"))).toBe("2026-01-01")
})

test("tokenization preserves snippets exactly, including empty input and escaped strings", () => {
  for (const format of ["leaf", "use-package"] as const) {
    const code = `(${format} vertico\n  :vc (:url "https://github.com/minad/vertico"))`
    const tokens = tokenizeSnippet(code)
    expect(tokens.map((t) => t.text).join("")).toBe(code)
    expect(tokens.some((t) => t.kind === "form")).toBe(true)
    expect(tokens.some((t) => t.kind === "keyword")).toBe(true)
    expect(tokens.some((t) => t.kind === "string")).toBe(true)
  }
  expect(tokenizeSnippet("")).toEqual([])
  const unusual = '("a\\"b" :url'
  expect(
    tokenizeSnippet(unusual)
      .map((t) => t.text)
      .join(""),
  ).toBe(unusual)
})
