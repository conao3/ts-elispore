import { expect, test } from "vite-plus/test"
import { explainInstallability } from "../scripts/explain-installability"
import { parseElpa, parseMelpa, type ArchiveRecord } from "../scripts/package-archives"

const graph = [
  ...parseMelpa(
    { app: { fetcher: "github", repo: "user/app" } },
    { app: { ver: [20240101], deps: { middle: [1, 10] } } },
  ),
  ...parseElpa(
    `(1
 (middle . [(1 10) ((lib (2))) "Middle" tar])
 (lib . [(2 0) ((emacs (28 2))) "Lib" tar])
 (broken . [(1) ((lib (2)) (absent (1))) "Broken" tar])
 (old . [(1) ((middle (1 11))) "Old" tar]))`,
    "gnu-elpa",
  ),
]

test("traces MELPA and ELPA requirements to the target Emacs release", () => {
  const results = explainInstallability(graph, "app")
  expect(results.map((item) => item.installable)).toEqual([false, true, true, true])
  expect(results[0]?.blocker).toEqual({
    path: ["app", "middle", "lib", "emacs"],
    reason: "emacs",
    required: "28.2",
    available: "27.2",
  })
  expect(explainInstallability(graph, "app", ["28.2.0"])[0]?.installable).toBe(true)
})

test("only newly blocked downstream packages appear once, with paths", () => {
  const records: ArchiveRecord[] = [
    ...graph,
    {
      name: "both",
      source: "melpa",
      version: "1",
      requires: [
        ["middle", [1]],
        ["lib", [2]],
      ],
    },
  ]
  const impact = explainInstallability(records, "lib", undefined, "30.1").map((item) =>
    "bump" in item ? item.bump : undefined,
  )
  expect(impact.map((item) => item?.impacted.length)).toEqual([0, 3, 3, 0])
  expect(impact[1]?.impacted.map((item) => item.path)).toEqual([
    ["app", "middle", "lib", "emacs"],
    ["both", "lib", "emacs"],
    ["middle", "lib", "emacs"],
  ])
  expect(impact[3]?.installable).toBe(true)
})

test("distinguishes missing releases, outdated dependencies and incomplete snapshots", () => {
  expect(explainInstallability(graph, "broken")[1]?.blocker).toMatchObject({
    reason: "missing",
    path: ["broken", "absent"],
  })
  expect(explainInstallability(graph, "old")[1]?.blocker).toMatchObject({
    reason: "version",
    required: "1.11",
    available: "1.10",
  })
  expect(
    explainInstallability(
      [...graph, { name: "middle", source: "nongnu-elpa", version: "1.12" }],
      "app",
    )[1]?.blocker,
  ).toEqual({ reason: "unknown-requirements", path: ["app", "middle"] })
  expect(() => explainInstallability(graph, "missing")).toThrow(/No archive release/)
  expect(() => explainInstallability(graph, "app", ["28.x"])).toThrow()
  expect(() => explainInstallability(graph, "app", [], "30")).toThrow()
})

test("cycles terminate and propagate a blocker from outside the cycle", () => {
  const cycle = parseElpa(
    '(1 (a . [(1) ((b (1)) (lib (2))) "A" tar]) (b . [(1) ((a (1))) "B" tar]))',
    "nongnu-elpa",
  )
  const results = explainInstallability([...cycle, ...graph], "b")
  expect(results[0]?.blocker?.path).toEqual(["b", "a", "lib", "emacs"])
  expect(results[1]?.installable).toBe(true)
})

test("bundled versions can satisfy requirements without following the archive dependency", () => {
  const builtins = { "27.2": { lib: "1.9" }, "28.2": { lib: "2.0", absent: "1" } }
  const [old, current] = explainInstallability(
    graph,
    "broken",
    ["27.2", "28.2"],
    undefined,
    builtins,
  )
  expect(old?.installable).toBe(false)
  expect(current?.installable).toBe(true)
  const [result] = explainInstallability(graph, "lib", ["28.2"], "29", builtins)
  expect(result && "bump" in result && result.bump.impacted).toEqual([])
})
