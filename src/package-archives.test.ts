import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { gzipSync } from "node:zlib"
import { http, HttpResponse } from "msw"
import { setupServer } from "msw/node"
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vite-plus/test"
import { mergeCatalog } from "../scripts/catalog-import"
import {
  archiveSnapshot,
  parseElpa,
  parseMelpa,
  readArchiveSnapshot,
  refreshArchiveSnapshot,
} from "../scripts/package-archives"
import type { Entry } from "./catalog"
import { installationExample } from "./snippet"

const mswServer = setupServer()

beforeAll(() => {
  mswServer.listen()
})

afterEach(() => {
  mswServer.resetHandlers()
})

afterAll(() => {
  mswServer.close()
})

test("reads ELPA vectors without evaluating Lisp or requiring repository URLs", () => {
  const packages = parseElpa(
    '(1 ; format version\n (demo . [(1 2) ((emacs (27))) "Summary\\" inside" tar ((:url . "https://codeberg.org/owner/demo"))]) (other . [(2) nil "Other" tar]))',
    "gnu-elpa",
  )
  expect(packages).toEqual([
    {
      name: "demo",
      source: "gnu-elpa",
      summary: 'Summary" inside',
      version: "1.2",
      requires: [["emacs", [27]]],
      url: "https://codeberg.org/owner/demo",
      gitUrl: "https://codeberg.org/owner/demo",
    },
    {
      name: "other",
      source: "gnu-elpa",
      summary: "Other",
      version: "2",
      requires: [],
      url: "https://elpa.gnu.org/packages/other.html",
    },
  ])
  expect(() => parseElpa('(progn (message "not data"))', "nongnu-elpa")).toThrow()
  expect(() => parseElpa('(1) (message "trailing")', "nongnu-elpa")).toThrow()
})

test("skips single malformed archive record with warning and fails when >5 records are malformed", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  try {
    const withOneMalformed =
      '(1 (good-one . [(1 0) nil "First" tar]) (+invalid-name . [(1 0) nil "Bad" tar]) (good-two . [(2 0) nil "Second" single]))'
    const parsed = parseElpa(withOneMalformed, "gnu-elpa")
    expect(parsed.map((p) => p.name)).toEqual(["good-one", "good-two"])
    expect(warn).toHaveBeenCalledTimes(1)

    const sixMalformed = [1, 2, 3, 4, 5, 6]
      .map((i) => `(+bad-${i} . [(1 0) nil "Bad ${i}" tar])`)
      .join(" ")
    expect(() =>
      parseElpa(`(1 (good . [(1 0) nil "Good" tar]) ${sixMalformed})`, "nongnu-elpa"),
    ).toThrow(/Too many malformed nongnu-elpa archive records/)

    const melpaOneBad = parseMelpa(
      {
        "valid-pkg": { fetcher: "github", repo: "owner/valid" },
        "+bad-recipe": { fetcher: "github", repo: "owner/bad" },
      },
      { "valid-pkg": { desc: "Valid", ver: [1, 0] } },
    )
    expect(melpaOneBad.map((p) => p.name)).toEqual(["valid-pkg"])
  } finally {
    warn.mockRestore()
  }
})

test("refreshArchiveSnapshot recovers from transient HTTP 500 and fails on persistent HTTP 500 or corrupt gzip", async () => {
  const root = mkdtempSync(join(tmpdir(), "elispore-archives-msw-"))
  mkdirSync(join(root, "examples"), { recursive: true })
  const log = vi.spyOn(console, "log").mockImplementation(() => {})
  try {
    let melpaAttempts = 0
    mswServer.use(
      http.get("https://melpa.org/recipes.json", () => {
        melpaAttempts++
        if (melpaAttempts < 3) {
          return new HttpResponse("Internal Server Error", { status: 500 })
        }
        return HttpResponse.json({ demo: { fetcher: "github", repo: "owner/demo" } })
      }),
      http.get("https://melpa.org/archive.json", () =>
        HttpResponse.json({ demo: { desc: "Demo", ver: [1, 0] } }),
      ),
      http.get("https://elpa.gnu.org/packages/archive-contents", () =>
        HttpResponse.text('(1 (gnu-demo . [(1 0) nil "GNU Demo" single]))'),
      ),
      http.get("https://elpa.nongnu.org/nongnu/archive-contents", () =>
        HttpResponse.text('(1 (nongnu-demo . [(2 0) nil "NonGNU Demo" tar]))'),
      ),
    )
    await refreshArchiveSnapshot(root, { retryDelayMs: 1 })
    expect(melpaAttempts).toBe(3)
    const snapshotRecords = readArchiveSnapshot(root)
    expect(snapshotRecords.map((r) => r.name)).toEqual(["demo", "gnu-demo", "nongnu-demo"])

    // Persistent HTTP 500 fails after retries and leaves existing valid snapshot intact
    mswServer.use(
      http.get(
        "https://melpa.org/recipes.json",
        () => new HttpResponse("Upstream outage", { status: 500 }),
      ),
    )
    await expect(refreshArchiveSnapshot(root, { retryDelayMs: 1 })).rejects.toThrow(/500/)
    expect(readArchiveSnapshot(root).map((r) => r.name)).toEqual([
      "demo",
      "gnu-demo",
      "nongnu-demo",
    ])

    // Corrupt gzip in existing snapshot causes readArchiveSnapshot / refreshArchiveSnapshot to fail cleanly
    const snapshotPath = join(root, archiveSnapshot)
    mkdirSync(dirname(snapshotPath), { recursive: true })
    writeFileSync(snapshotPath, Buffer.from("not-valid-gzip-bytes"))
    expect(() => readArchiveSnapshot(root)).toThrow()

    mswServer.use(
      http.get("https://melpa.org/recipes.json", () =>
        HttpResponse.json({ demo: { fetcher: "github", repo: "owner/demo" } }),
      ),
    )
    await expect(refreshArchiveSnapshot(root, { retryDelayMs: 1 })).rejects.toThrow()

    // Valid gzip containing malformed JSONL also fails cleanly
    writeFileSync(snapshotPath, gzipSync(Buffer.from('{"invalid":true}\n')))
    expect(() => readArchiveSnapshot(root)).toThrow()
  } finally {
    log.mockRestore()
    rmSync(root, { recursive: true, force: true })
  }
})

test("includes unbuilt MELPA recipes and distinguishes Git from Mercurial", () => {
  const records = parseMelpa(
    {
      "git-demo": { fetcher: "sourcehut", repo: "owner/demo", branch: "stable" },
      "hg-demo": { fetcher: "hg", url: "https://hg.sr.ht/~owner/demo" },
    },
    { "git-demo": { desc: "Example", ver: [2, 1] } },
  )
  expect(records[0]).toMatchObject({
    name: "git-demo",
    gitUrl: "https://git.sr.ht/~owner/demo",
    version: "2.1",
  })
  expect(records[1]).toMatchObject({ name: "hg-demo", source: "melpa" })
  expect(records[1]?.gitUrl).toBeUndefined()
  const merged = mergeCatalog(
    { generatedAt: "now", entries: [], sources: [] },
    [],
    {},
    records,
  ).entries
  const git = merged[0]!
  const hg = merged[1]!
  expect(installationExample(git, "leaf", [], "vc").code).toBe(
    '(leaf git-demo\n  :vc (:url "https://git.sr.ht/~owner/demo" :branch "stable"))',
  )
  expect(installationExample(hg, "leaf", [], "vc")).toEqual({
    code: null,
    note: "This package uses hg; :vc requires Git.",
    hasArchive: false,
  })
})

test("deduplicates exact package names across archives and preserves GitHub discovery metadata", () => {
  const discovery: Entry = {
    id: 7,
    name: "owner/repo",
    url: "https://github.com/owner/repo",
    description: "Discovery",
    stars: 80,
    updated: "",
    archived: false,
    topics: [],
    license: null,
    ownerType: "User",
    language: null,
  }
  const packages = parseMelpa(
    { demo: { fetcher: "github", repo: "owner/repo" } },
    { demo: { desc: "Archive", ver: [1] } },
  )
  const { entries } = mergeCatalog(
    { generatedAt: "now", entries: [discovery], sources: [] },
    [],
    {},
    [
      ...packages,
      { name: "demo", source: "gnu-elpa" },
      { name: "demo", source: "nongnu-elpa" },
      { name: "no-vcs", source: "gnu-elpa" },
    ],
  )
  expect(entries).toHaveLength(2)
  const noVcs = entries[0]!
  const repoEntry = entries[1]!
  expect(repoEntry).toMatchObject({
    ...discovery,
    sources: ["github", "melpa", "gnu-elpa", "nongnu-elpa"],
  })
  expect(
    installationExample({ ...repoEntry, url: "https://github.com/owner/other" }, "leaf", [], "vc")
      .code,
  ).toBe('(leaf demo\n  :vc (:url "https://github.com/owner/repo"))')
  expect(installationExample(noVcs, "use-package", [], "vc")).toEqual({
    code: null,
    note: "No Git repository URL is available for :vc.",
    hasArchive: true,
  })
  expect(installationExample(noVcs, "use-package", [], "archive").code).toBe(
    "(use-package no-vcs\n  :ensure t)",
  )
})
