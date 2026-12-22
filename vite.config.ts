import { defineConfig } from "vite-plus"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { publishedCatalog } from "./scripts/catalog-import.ts"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, relative } from "node:path"

const siteUrl = "https://elispore.conao3.com/"
const aboutUrl = new URL("about/", siteUrl).href
const aboutTitle = "About | Elispore"
const aboutDescription =
  "How Elispore collects Emacs packages from GitHub and runs Lean-defined package checks based on MELPA, GNU ELPA, and Emacs Lisp conventions."
const aboutOpenGraph: Record<string, string> = {
  title: aboutTitle,
  type: "article",
  url: aboutUrl,
  image: siteUrl + "og/about.png",
  "image:alt": "About Elispore & Package Checks",
  description: aboutDescription,
}
const aboutStructuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebPage",
      url: aboutUrl,
      name: aboutTitle,
      description: aboutDescription,
      inLanguage: "en",
      isPartOf: { "@type": "WebSite", "@id": siteUrl + "#website", name: "Elispore", url: siteUrl },
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Elispore", item: siteUrl },
        { "@type": "ListItem", position: 2, name: "About", item: aboutUrl },
      ],
    },
  ],
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c")
}

function replaceExactCount(
  input: string,
  pattern: RegExp,
  expectedCount: number,
  label: string,
  replacer: (...args: string[]) => string,
): string {
  let count = 0
  const output = input.replace(pattern, (...args: unknown[]) => {
    count++
    return replacer(...args.filter((arg): arg is string => typeof arg === "string"))
  })
  if (count !== expectedCount) {
    throw new Error(
      `Expected ${expectedCount} ${label} replacement(s) in about page HTML, got ${count}`,
    )
  }
  return output
}

export function buildAboutHtml(indexHtml: string): string {
  const seenOgProperties = new Set<string>()
  const out = replaceExactCount(indexHtml, /<head>[\s\S]*?<\/head>/, 1, "<head>", (head) => {
    let updated = head
    updated = replaceExactCount(
      updated,
      /<title>[^<]*<\/title>/,
      1,
      "<title>",
      () => `<title>${escapeHtml(aboutTitle)}</title>`,
    )
    updated = replaceExactCount(
      updated,
      /<meta\s+name="description"[^>]*>/,
      1,
      'meta[name="description"]',
      () => `<meta name="description" content="${escapeHtml(aboutDescription)}" />`,
    )
    updated = replaceExactCount(
      updated,
      /<link rel="canonical"[^>]*>/,
      1,
      'link[rel="canonical"]',
      () => `<link rel="canonical" href="${escapeHtml(aboutUrl)}" />`,
    )
    updated = replaceExactCount(
      updated,
      /<meta\s+property="og:(title|type|url|image|image:alt|description)"[^>]*>/g,
      Object.keys(aboutOpenGraph).length,
      "meta[property^=og:]",
      (_, property = "") => {
        const content = aboutOpenGraph[property]
        if (content === undefined) {
          throw new Error(`Unexpected OpenGraph property: ${property}`)
        }
        seenOgProperties.add(property)
        return `<meta property="og:${escapeHtml(property)}" content="${escapeHtml(content)}" />`
      },
    )
    updated = replaceExactCount(
      updated,
      /<script type="application\/ld\+json">[\s\S]*?<\/script>/,
      1,
      'script[type="application/ld+json"]',
      () => `<script type="application/ld+json">${serializeJsonLd(aboutStructuredData)}</script>`,
    )
    return updated
  })
  if (seenOgProperties.size !== Object.keys(aboutOpenGraph).length) {
    throw new Error(
      `Expected ${Object.keys(aboutOpenGraph).length} distinct OpenGraph properties, got ${seenOgProperties.size}`,
    )
  }
  return out
}

function isCatalogInputPath(root: string, filePath: string): boolean {
  const rel = relative(root, filePath).replaceAll("\\", "/")
  return (
    rel === "public/catalog.json" ||
    rel === "examples/melpa-lisp-dirs.json" ||
    rel === "examples/package-archives.jsonl.gz" ||
    rel.startsWith("examples/melpa/")
  )
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "elispore-about-page",
      writeBundle(options) {
        if (!options.dir) throw new Error("Expected a build output directory")
        const directory = join(options.dir, "about")
        mkdirSync(directory, { recursive: true })
        const index = readFileSync(join(options.dir, "index.html"), "utf8")
        const about = buildAboutHtml(index)
        writeFileSync(join(directory, "index.html"), about)
      },
    },
    {
      name: "elispore-catalog",
      configureServer(server) {
        let cachedCatalog: string | null = null
        const invalidate = (filePath: string) => {
          if (isCatalogInputPath(server.config.root, filePath)) {
            cachedCatalog = null
          }
        }
        server.watcher.on("change", invalidate)
        server.watcher.on("add", invalidate)
        server.watcher.on("unlink", invalidate)
        server.middlewares.use((request, response, next) => {
          if (request.url?.split("?")[0] !== "/catalog.json") {
            next()
            return
          }
          try {
            cachedCatalog ??= publishedCatalog(server.config.root)
            response.setHeader("Content-Type", "application/json")
            response.end(cachedCatalog)
          } catch (error) {
            next(error)
          }
        })
      },
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "catalog.json",
          source: publishedCatalog(process.cwd()),
        })
      },
    },
  ],
  fmt: {
    semi: false,
    doubleQuote: true,
    sortPackageJson: false,
    ignorePatterns: [".direnv/**", "public/checks.json", "checker/target/**", "checker/lean/**"],
  },
  lint: {
    ignorePatterns: [
      ".direnv/**",
      "dist/**",
      ".claude-dev/**",
      "checker/target/**",
      "public/checks.json",
    ],
    categories: { correctness: "error", suspicious: "warn" },
    options: { typeAware: true, typeCheck: true },
  },
  test: { include: ["src/**/*.test.{ts,tsx}"] },
  run: { tasks: { check: { command: "vp check && vp test" } } },
})
