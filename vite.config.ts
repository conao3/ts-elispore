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
  "image:alt": "About Elispore &amp; Package Checks",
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
        const about = index.replace(/<head>[\s\S]*?<\/head>/, (head) =>
          head
            .replace(/<title>[^<]*<\/title>/, () => `<title>${aboutTitle}</title>`)
            .replace(
              /<meta\s+name="description"[^>]*>/,
              () => `<meta name="description" content="${aboutDescription}" />`,
            )
            .replace(
              /<link rel="canonical"[^>]*>/,
              () => `<link rel="canonical" href="${aboutUrl}" />`,
            )
            .replace(
              /<meta\s+property="og:(title|type|url|image|image:alt|description)"[^>]*>/g,
              (_, property: string) =>
                `<meta property="og:${property}" content="${aboutOpenGraph[property] ?? ""}" />`,
            )
            .replace(
              /<script type="application\/ld\+json">[\s\S]*?<\/script>/,
              () =>
                `<script type="application/ld+json">${JSON.stringify(aboutStructuredData)}</script>`,
            ),
        )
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
  test: { include: ["src/**/*.test.ts"] },
  run: { tasks: { check: { command: "vp check && vp test" } } },
})
