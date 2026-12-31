import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gzipSync } from "node:zlib"
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test"
import {
  archiveRepositories,
  lookupGithubMetadata,
  readGithubMetadata,
  refreshGithubMetadata,
} from "../scripts/github-metadata"
import { archiveSnapshot, type ArchiveRecord } from "../scripts/package-archives"

function repository(id: number, name: string, isFork = false) {
  return {
    databaseId: id,
    nameWithOwner: name,
    description: null,
    url: `https://github.com/${name}`,
    stargazerCount: 7,
    pushedAt: "2026-03-04T05:06:07Z",
    isArchived: true,
    isFork,
    owner: { __typename: "Organization" },
    primaryLanguage: { name: "Emacs Lisp" },
    licenseInfo: { spdxId: "GPL-3.0" },
    repositoryTopics: { nodes: [{ topic: { name: "completion" } }] },
  }
}
function requested(query: string): [string, string][] {
  return Array.from(
    query.matchAll(/(r\d+): repository\(owner: "(.*?)", name: "(.*?)"\)/g),
    ([, key, owner, name]) => [key!, `${owner}/${name}`],
  )
}
function answer(query: string) {
  return {
    data: Object.fromEntries(
      requested(query).map(([key, name], i) => [key, repository(i + 1, name)]),
    ),
  }
}

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "elispore-metadata-"))
  mkdirSync(join(root, "examples"))
  vi.spyOn(console, "log").mockImplementation(() => {})
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})
function writeArchives(names: string[]) {
  const records: ArchiveRecord[] = names.map((name) => ({
    name,
    source: "gnu-elpa",
    gitUrl: `https://github.com/Owner/${name}`,
  }))
  writeFileSync(
    join(root, archiveSnapshot),
    gzipSync(records.map((record) => JSON.stringify(record)).join("\n")),
  )
}

test("collects each GitHub repository of the archives once", () => {
  expect(
    archiveRepositories([
      { name: "b", source: "melpa", gitUrl: "https://github.com/Owner/Tools.git" },
      { name: "a", source: "gnu-elpa", gitUrl: "https://github.com/owner/tools" },
      { name: "c", source: "melpa", gitUrl: "https://codeberg.org/owner/c" },
      { name: "d", source: "nongnu-elpa" },
    ]),
  ).toEqual(["owner/tools"])
})

test("looks repositories up in batches of 50 and keeps the requested name of a renamed one", () => {
  const names = Array.from({ length: 51 }, (_, i) => `owner/p${i}`)
  const query = vi.fn(answer)
  expect(lookupGithubMetadata(names, query)).toHaveLength(51)
  expect(query.mock.calls.map(([text]) => requested(text).length)).toEqual([50, 1])
  expect(
    lookupGithubMetadata(["former/old"], () => ({
      data: { r0: repository(9, "Owner/New", true) },
    })),
  ).toEqual([
    {
      repository: "former/old",
      entry: {
        id: 9,
        name: "Owner/New",
        description: "",
        url: "https://github.com/Owner/New",
        stars: 7,
        updated: "2026-03-04T05:06:07Z",
        archived: true,
        fork: true,
        topics: ["completion"],
        license: "GPL-3.0",
        language: "Emacs Lisp",
        ownerType: "Organization",
      },
    },
  ])
})

test("skips deleted repositories and rejects incomplete or forbidden responses", () => {
  const names = ["owner/gone", "owner/kept"]
  const data = { r0: null, r1: repository(2, "owner/kept") }
  expect(
    lookupGithubMetadata(names, () => ({ data, errors: [{ type: "NOT_FOUND", path: ["r0"] }] })),
  ).toMatchObject([{ repository: "owner/kept" }])
  expect(() => lookupGithubMetadata(names, () => ({ data }))).toThrow("owner/gone")
  expect(() =>
    lookupGithubMetadata(names, () => ({ data, errors: [{ type: "FORBIDDEN", path: ["r0"] }] })),
  ).toThrow()
})

test("writes a reproducible snapshot and keeps it when the result shrinks too far", () => {
  writeArchives(["one", "two"])
  refreshGithubMetadata(root, answer)
  expect([...readGithubMetadata(root).keys()]).toEqual(["owner/one", "owner/two"])
  writeArchives(["one"])
  expect(() => refreshGithubMetadata(root, answer)).toThrow(/shrinkage guard/)
  expect(readGithubMetadata(root).size).toBe(2)
})
