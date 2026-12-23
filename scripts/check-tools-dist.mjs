// Check every page of the built site for s.conao3.com/tools/elispore/.
import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const origin = "https://s.conao3.com"
const base = "/tools/elispore/"
const dist = new URL("../dist-tools/", import.meta.url).pathname
const read = (file) => readFileSync(join(dist, file), "utf8")
const names = readdirSync(dist, { recursive: true })
const pages = names.filter((name) => name.endsWith(".html"))
const seen = { title: new Map(), description: new Map(), canonical: new Map() }
const one = (html, pattern, file) => {
  const found = [...html.matchAll(pattern)].map((match) => match[1])
  assert.equal(found.length, 1, `${file}: ${pattern} matches ${found.length} times`)
  assert.ok(found[0], `${file}: ${pattern} is empty`)
  return found[0]
}
function assertFile(url, file) {
  assert.ok(url.startsWith(base), `${file} refers to ${url}`)
  const path = decodeURIComponent(url.slice(base.length).replace(/[?#].*$/, ""))
  const target = path === "" || path.endsWith("/") ? `${path}index.html` : path
  assert.ok(existsSync(join(dist, target)), `${file} refers to missing ${url}`)
}

let links = 0
for (const name of names.filter((file) => /\.(html|xml|txt)$/.test(file) || file === "_headers")) {
  const text = read(name)
  assert.doesNotMatch(text, /[\u00b7\u30fb\u2014]|&mdash;|&middot;/, `${name} has a banned symbol`)
  assert.ok(!text.includes("elispore.conao3.com"), `${name} refers to the other site`)
}
for (const file of pages) {
  const html = read(file)
  for (const [, url] of html.matchAll(/\s(?:href|src)="(\/[^"]*)"/g)) {
    assertFile(url, file)
    links++
  }
  if (file === "404.html") {
    assert.match(html, /<meta name="robots" content="noindex" \/>/)
    continue
  }
  const url =
    origin +
    base +
    file
      .replace(/index\.html$/, "")
      .split("/")
      .map(encodeURIComponent)
      .join("/")
  one(html, /<h1[^>]*>([\s\S]*?)<\/h1>/g, file)
  assert.equal(one(html, /<link rel="canonical" href="([^"]*)"/g, file), url)
  assert.equal(one(html, /<meta property="og:url" content="([^"]*)"/g, file), url)
  assertFile(
    one(html, /<meta property="og:image" content="([^"]*)"/g, file).slice(origin.length),
    file,
  )
  for (const [key, pattern] of [
    ["title", /<title>([^<]*)<\/title>/g],
    ["description", /<meta\s+name="description"\s+content="([^"]*)"/g],
    ["canonical", /<link rel="canonical" href="([^"]*)"/g],
  ]) {
    const value = one(html, pattern, file)
    assert.ok(!seen[key].has(value), `${file} and ${seen[key].get(value)} share a ${key}`)
    seen[key].set(value, file)
  }
  const json = JSON.parse(
    one(html, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g, file),
  )
  assert.ok(json["@graph"].length > 0, file)
}

const locations = (file) =>
  [...read(file).matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1])
const parts = locations("sitemap.xml")
const listed = parts.flatMap((part) => locations(part.slice((origin + base).length)))
assert.equal(new Set(listed).size, listed.length)
assert.deepEqual(new Set(listed), new Set(seen.canonical.keys()))
assert.ok(!existsSync(join(dist, "robots.txt")))
const rules = read("_headers")
  .split("\n")
  .filter((line) => /^\S/.test(line))
assert.ok(rules.length > 0 && rules.every((rule) => rule.startsWith(base)))
assert.ok(names.length < 20_000, "Workers Static Assets accepts 20,000 files on the free plan")
console.log(`${listed.length} pages, ${links} local links and ${names.length} files checked`)
