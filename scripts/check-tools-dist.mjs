// Check every page of the built site for s.conao3.com/tools/elispore/.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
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
    assert.ok(!html.includes("adsbygoogle"), "404.html has no adsbygoogle")
    assert.ok(!html.includes("ca-pub-"), "404.html has no ad client")
    continue
  }
  assert.equal(
    one(html, /<meta name="google-adsense-account" content="(ca-pub-6967466971667895)" \/>/g, file),
    "ca-pub-6967466971667895",
  )
  assert.equal(
    one(
      html,
      /(<script async src="https:\/\/pagead2\.googlesyndication\.com\/pagead\/js\/adsbygoogle\.js\?client=ca-pub-6967466971667895" crossorigin="anonymous"><\/script>)/g,
      file,
    ),
    '<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-6967466971667895" crossorigin="anonymous"></script>',
  )
  assert.equal(one(html, /data-ad-slot="(9347400490)"/g, file), "9347400490")
  assert.equal(one(html, />\s*(Advertisements)\s*</g, file), "Advertisements")
  assert.equal(
    one(html, /href="(https:\/\/s\.conao3\.com\/en\/privacy\/)"/g, file),
    "https://s.conao3.com/en/privacy/",
  )
  const url =
    origin +
    base +
    file
      .replace(/index\.html$/, "")
      .split("/")
      .map(encodeURIComponent)
      .join("/")
  one(html, /<h1[^>]*>([\s\S]*?)<\/h1>/g, file)
  const [, firstLink = ""] = /<body>[\s\S]*?<a ([^>]*)>/.exec(html) ?? []
  assert.match(firstLink, /class="skip-link"/, `${file} starts with the skip link`)
  const skipTarget = one(html, /<a [^>]*class="skip-link"[^>]*href="#([^"]*)"/g, file)
  assert.equal(skipTarget, file === "index.html" ? "query" : "main", file)
  one(html, new RegExp(`\\s(id="${skipTarget}")`, "g"), file)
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

const index = read("index.html")
const stylesheets = [...index.matchAll(/<link rel="stylesheet"[^>]*href="([^"]*)"/g)].map(
  (match) => match[1],
)
assert.equal(stylesheets.length, 1, "index.html links one stylesheet")
assert.match(stylesheets[0], /\/assets\/index-[^/]*\.css$/)
one(index, /(<script id="elispore-initial" type="application\/json">)/g, "index.html")
assert.equal([...index.matchAll(/class="package"/g)].length, 30, "index.html shows 30 packages")

const preloads = [...index.matchAll(/<link rel="preload"[^>]*as="fetch"[^>]*>/g)].map(
  ([tag]) => tag,
)
assert.equal(preloads.length, 2, "index.html preloads the catalog and the checks")
for (const tag of preloads)
  assert.match(tag, /\sfetchpriority="low"/, "the data preloads have a low priority")
for (const [name, pattern] of [
  ["catalog-search", /<link rel="preload"[^>]*href="([^"]*)"[^>]*data-elispore="catalog-search"/g],
  ["checks-search", /<link rel="preload"[^>]*href="([^"]*)"[^>]*data-elispore="checks-search"/g],
  ["checks-versions", /<meta name="elispore-checks-versions" content="([^"]*)"/g],
]) {
  const href = one(index, pattern, "index.html")
  assertFile(href, "index.html")
  const rel = href.slice(base.length)
  const [, hash] = new RegExp(`^assets/${name}-([0-9a-f]{8})\\.json$`).exec(rel) ?? []
  assert.equal(
    hash,
    createHash("sha256").update(read(rel)).digest("hex").slice(0, 8),
    `the ${name} payload has the hash of its content in its name`,
  )
}
assertFile(
  one(index, /<script type="module"[^>]*src="([^"]*\/assets\/index-[^"]*\.js)"/g, "index.html"),
  "index.html",
)
for (const name of names.filter((file) => /^assets\/.*\.js$/.test(file)))
  assert.doesNotMatch(
    read(name),
    /(?:catalog-search|checks-search|checks-versions)-[0-9a-f]{8}/,
    `${name} does not embed the name of a hashed data asset`,
  )

const about = read("about/index.html")
const aboutStylesheets = [...about.matchAll(/<link rel="stylesheet"[^>]*href="([^"]*)"/g)].map(
  (match) => match[1],
)
assert.deepEqual(aboutStylesheets, stylesheets, "about/index.html links the main stylesheet only")
assert.doesNotMatch(about, /<script[^>]*type="module"/, "about/index.html has no module script")
assert.doesNotMatch(about, /rel="modulepreload"/, "about/index.html preloads no module")
assert.doesNotMatch(about, /as="fetch"|\.json"/, "about/index.html requests no data")
const checkRules = JSON.parse(read("checks.json")).rules
const ruleCount = (level) => checkRules.filter((rule) => rule.level === level).length
assert.equal(
  [...about.matchAll(/class="about-rule"/g)].length,
  ruleCount("required"),
  "about/index.html shows every required rule",
)
const [, adviceRows = ""] =
  /<table class="advice-table">[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/.exec(about) ?? []
assert.equal(
  [...adviceRows.matchAll(/<tr /g)].length,
  ruleCount("advice"),
  "about/index.html shows every advice rule",
)
for (const [property, content] of Object.entries({
  "og:type": "article",
  "og:image": `${origin}${base}og/about.png`,
  "og:image:alt": "About Elispore &amp; Package Checks",
})) {
  assert.equal(
    one(
      about,
      new RegExp(`<meta property="${property}" content="([^"]*)"`, "g"),
      "about/index.html",
    ),
    content,
  )
}

const packageIndex = read("packages/index.html")
const letterLinks = [...packageIndex.matchAll(/<a href="#(letter-[^"]*)">([^<]*)<\/a>/g)]
const letterHeadings = [...packageIndex.matchAll(/<h2 id="(letter-[^"]*)">([^<]*)<\/h2>/g)]
assert.ok(letterLinks.length > 20, "packages/index.html has a link for each letter")
assert.deepEqual(
  letterLinks.map(([, id, letter]) => [id, letter]),
  letterHeadings.map(([, id, letter]) => [id, letter]),
  "the letter links of packages/index.html match its headings",
)

const locations = (file) =>
  [...read(file).matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1])
const parts = locations("sitemap.xml")
const listed = parts.flatMap((part) => locations(part.slice((origin + base).length)))
assert.equal(new Set(listed).size, listed.length)
assert.deepEqual(new Set(listed), new Set(seen.canonical.keys()))
for (const file of ["sitemap.xml", ...parts.map((part) => part.slice((origin + base).length))])
  assert.ok(!read(file).includes("<lastmod>"), `${file} has no modification dates`)
assert.ok(!existsSync(join(dist, "robots.txt")))
const headers = read("_headers")
assert.deepEqual(
  headers.match(/.*\n(?: .*\n)*? *Content-Security-Policy:.*/g)?.map((rule) => {
    const lines = rule.split("\n")
    return [lines[0], lines.at(-1).trim()]
  }),
  [
    [
      `${base}*`,
      "Content-Security-Policy: base-uri 'self'; object-src 'none'; frame-ancestors 'none'",
    ],
  ],
  "_headers has one Content-Security-Policy, which allows the ads",
)
const rules = headers.split("\n").filter((line) => /^\S/.test(line))
assert.ok(rules.length > 0 && rules.every((rule) => rule.startsWith(base)))
assert.ok(names.length < 20_000, "Workers Static Assets accepts 20,000 files on the free plan")
console.log(`${listed.length} pages, ${links} local links and ${names.length} files checked`)
