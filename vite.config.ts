import { defineConfig, runnerImport, type Plugin } from "vite-plus"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { publishedCatalog } from "./scripts/catalog-import.ts"
import { readPackageDetails } from "./scripts/package-details.ts"
import { adsenseHead } from "./src/adsense.ts"
import { catalogSchema, slimCatalogForSearch } from "./src/catalog.ts"
import { checksSchema } from "./src/checks.ts"
import { catalogPackages } from "./src/package-details.ts"
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"

// Two sites are built from this repository. `ELISPORE_SITE=tools` selects the
// one below s.conao3.com, which also has a page for each notable package.
const productionUrl = "https://elispore.conao3.com/"
const toolsOrigin = "https://s.conao3.com"
const toolsBase = "/tools/elispore/"
const tools = process.env.ELISPORE_SITE === "tools"
const siteUrl = tools ? toolsOrigin + toolsBase : productionUrl
const aboutUrl = new URL("about/", siteUrl).href
const aboutTitle = "About | Elispore"
const aboutDescription = tools
  ? "How Elispore collects Emacs packages from MELPA, GNU ELPA, NonGNU ELPA, and GitHub, and which package checks it runs."
  : "How Elispore collects Emacs packages from MELPA, GNU ELPA, NonGNU ELPA, and GitHub, and runs Lean-defined package checks based on MELPA and Emacs Lisp conventions."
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

export function buildAboutHtml(indexHtml: string, aboutChunkHref?: string): string {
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
    updated = updated.replace(
      /\s*<link\s+rel="preload"\s+href="[^"]*catalog(?:-search)?\.json"[^>]*>/g,
      "",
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
    if (aboutChunkHref) {
      updated = updated.replace(
        "</head>",
        () =>
          `  <link rel="modulepreload" crossorigin href="${escapeHtml(aboutChunkHref)}" />\n  </head>`,
      )
    }
    return updated
  })
  if (seenOgProperties.size !== Object.keys(aboutOpenGraph).length) {
    throw new Error(
      `Expected ${Object.keys(aboutOpenGraph).length} distinct OpenGraph properties, got ${seenOgProperties.size}`,
    )
  }
  return out
}

/** The catalog for the search page, from the JSON text of the published catalog. */
function searchCatalog(published: string): string {
  const catalog = catalogSchema.parse(JSON.parse(published))
  return JSON.stringify(catalogSchema.parse(slimCatalogForSearch(catalog)))
}

function isCatalogInputPath(root: string, filePath: string): boolean {
  const rel = relative(root, filePath).replaceAll("\\", "/")
  return (
    rel === "public/catalog.json" ||
    rel === "examples/melpa-lisp-dirs.json" ||
    rel === "examples/package-archives.jsonl.gz" ||
    rel === "examples/github-metadata.jsonl.gz" ||
    rel.startsWith("examples/melpa/")
  )
}

function packagePages(): Plugin {
  const id = "virtual:package-pages"
  return {
    name: "elispore-package-pages",
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    load(resolved) {
      if (resolved !== `\0${id}`) return undefined
      const names = tools
        ? catalogPackages(
            readPackageDetails(process.cwd()),
            catalogSchema.parse(JSON.parse(publishedCatalog(process.cwd()))).entries,
          ).map(({ details }) => details.name)
        : []
      return `export const packagePages = ${JSON.stringify(names)}\nexport const hasPackagePages = ${names.length > 0}`
    },
  }
}

/** Replace the files that describe the other site and write the static pages. */
function toolsSite(): Plugin {
  let root = ""
  let outDir = ""
  let scripts: string[] = []
  let styles: string[] = []
  return {
    name: "elispore-tools-site",
    apply: "build",
    configResolved(config) {
      root = config.root
      outDir = join(root, config.build.outDir)
    },
    transformIndexHtml: (html) =>
      html
        .replaceAll(productionUrl, siteUrl)
        .replaceAll('href="/catalog-search.json"', `href="${toolsBase}catalog-search.json"`)
        .replaceAll('href="/checks.json"', `href="${toolsBase}checks.json"`)
        .replaceAll("Elispore | Emacs packages on GitHub", "Emacs package search | Elispore")
        .replace("</head>", () => `${adsenseHead}\n  </head>`),
    writeBundle(_, bundle) {
      const files = Object.values(bundle)
      const entry = files.find((file) => file.type === "chunk" && file.name === "package")
      const main = files.find((file) => file.type === "chunk" && file.name === "index")
      if (entry?.type !== "chunk" || main?.type !== "chunk") throw new Error("Missing page entry")
      scripts = [toolsBase + entry.fileName]
      styles = [
        ...(main.viteMetadata?.importedCss ?? []),
        ...(entry.viteMetadata?.importedCss ?? []),
      ].map((name) => toolsBase + name)
    },
    closeBundle: {
      order: "post",
      sequential: true,
      async handler() {
        const { module } = await runnerImport<typeof import("./src/prerender.tsx")>(
          "/src/prerender.tsx",
          {
            root,
            base: toolsBase,
            configFile: false,
            mode: "production",
            logLevel: "error",
            plugins: [react(), packagePages()],
          },
        )
        const read = (path: string) => readFileSync(join(outDir, path), "utf8")
        const site = module.renderSite({
          origin: toolsOrigin,
          index: read("index.html"),
          about: read("about/index.html"),
          scripts,
          styles,
          catalog: catalogSchema.parse(JSON.parse(read("catalog.json"))),
          checks: checksSchema.parse(JSON.parse(read("checks.json"))),
          details: readPackageDetails(root),
        })
        for (const [file, text] of site) {
          mkdirSync(dirname(join(outDir, file)), { recursive: true })
          writeFileSync(join(outDir, file), text)
        }
        cpSync(join(root, "tools-site"), outDir, { recursive: true })
        // Only the robots.txt at the root of a host has an effect.
        rmSync(join(outDir, "robots.txt"))
        writeFileSync(
          join(outDir, "_headers"),
          read("_headers")
            .replaceAll(productionUrl, siteUrl)
            .replaceAll(/^\//gm, toolsBase)
            .split("\n")
            .filter((line) => !line.trimStart().startsWith("Content-Security-Policy:"))
            .join("\n")
            .concat(
              ["favicon.ico", "favicon.svg", "apple-touch-icon.png", "icon.jpg"]
                .map(
                  (file) =>
                    `${toolsBase}${file}\n  Cache-Control: public, max-age=86400, stale-while-revalidate=604800\n`,
                )
                .join(""),
              ["sitemap.xml", "sitemap-core.xml", "sitemap-packages-1.xml"]
                .map(
                  (file) => `${toolsBase}${file}\n  Content-Type: application/xml; charset=utf-8\n`,
                )
                .join(""),
              `${toolsBase}llms.txt\n  Content-Type: text/plain; charset=utf-8\n`,
            ),
        )
        writeFileSync(
          join(outDir, "404.html"),
          read("404.html")
            .replaceAll('href="/', `href="${toolsBase}`)
            .replace(
              /(\s*)<a href="[^"]*about\/">/,
              (about, space) => `${space}<a href="${toolsBase}packages/">Packages</a>${about}`,
            ),
        )
        writeFileSync(
          join(outDir, "llms.txt"),
          read("llms.txt")
            .replaceAll(productionUrl, siteUrl)
            .replace(
              "\n## Data endpoints",
              () =>
                `- [Package pages](${siteUrl}packages/): Setup code, commands, user options, and check results, with one page for each widely used package.\n\n## Data endpoints`,
            ),
        )
      },
    },
  }
}

export default defineConfig({
  ...(tools && {
    base: toolsBase,
    build: {
      outDir: "dist-tools",
      rolldownOptions: { input: { index: "index.html", package: "src/package-copy.ts" } },
    },
  }),
  plugins: [
    react(),
    tailwindcss(),
    packagePages(),
    ...(tools ? [toolsSite()] : []),
    {
      name: "elispore-about-page",
      writeBundle(options, bundle) {
        if (!options.dir) throw new Error("Expected a build output directory")
        const directory = join(options.dir, "about")
        mkdirSync(directory, { recursive: true })
        const index = readFileSync(join(options.dir, "index.html"), "utf8")
        const aboutChunk = Object.values(bundle).find(
          (file) =>
            file.type === "chunk" &&
            file.facadeModuleId?.replaceAll("\\", "/").endsWith("/src/about.tsx"),
        )
        const aboutHref =
          aboutChunk?.type === "chunk"
            ? `${tools ? toolsBase : "/"}${aboutChunk.fileName}`
            : undefined
        const about = buildAboutHtml(index, aboutHref)
        writeFileSync(join(directory, "index.html"), about)
      },
    },
    {
      name: "elispore-catalog",
      configureServer(server) {
        let cachedCatalog: string | null = null
        let cachedSearchCatalog: string | null = null
        const invalidate = (filePath: string) => {
          if (isCatalogInputPath(server.config.root, filePath)) {
            cachedCatalog = null
            cachedSearchCatalog = null
          }
        }
        server.watcher.on("change", invalidate)
        server.watcher.on("add", invalidate)
        server.watcher.on("unlink", invalidate)
        server.middlewares.use((request, response, next) => {
          const path = request.url?.split("?")[0]
          if (path !== "/catalog.json" && path !== "/catalog-search.json") {
            next()
            return
          }
          try {
            cachedCatalog ??= publishedCatalog(server.config.root)
            if (path === "/catalog-search.json")
              cachedSearchCatalog ??= searchCatalog(cachedCatalog)
            response.setHeader("Content-Type", "application/json")
            response.end(path === "/catalog.json" ? cachedCatalog : cachedSearchCatalog)
          } catch (error) {
            next(error)
          }
        })
      },
      generateBundle() {
        const published = publishedCatalog(process.cwd())
        this.emitFile({ type: "asset", fileName: "catalog.json", source: published })
        this.emitFile({
          type: "asset",
          fileName: "catalog-search.json",
          source: searchCatalog(published),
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
      "dist-tools/**",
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
