import { defineConfig, runnerImport, type Plugin } from "vite-plus"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { publishedCatalog } from "./scripts/catalog-import.ts"
import { readPackageDetails } from "./scripts/package-details.ts"
import { adsenseHead } from "./src/adsense.ts"
import { catalogSchema, encodeSearchCatalog, parseSearchCatalogPayload } from "./src/catalog.ts"
import {
  checksSchema,
  encodeCheckVersions,
  encodeSearchChecks,
  parseCheckVersions,
  parseSearchChecksPayload,
} from "./src/checks.ts"
import { catalogPackages } from "./src/package-details.ts"
import { createHash } from "node:crypto"
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"

// Two sites are built from this repository. `ELISPORE_SITE=tools` selects the
// one below s.conao3.com, which also has a page for each notable package.
const productionUrl = "https://elispore.conao3.com/"
const toolsOrigin = "https://s.conao3.com"
const toolsBase = "/tools/elispore/"
/** The ad script loads code and frames from many hosts, so this policy leaves their sources open. */
const toolsSecurityPolicy = "base-uri 'self'; object-src 'none'; frame-ancestors 'none'"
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

/** `app` fetches the rules in the browser, and `static` has no JavaScript of the search page. */
export type AboutPage = { kind: "app"; checksHref: string; chunkHref: string } | { kind: "static" }

export function buildAboutHtml(indexHtml: string, page: AboutPage): string {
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
      /\s*<link\s+rel="preconnect"[^>]*>/g,
      2,
      "avatar preconnect",
      () => "",
    )
    updated = replaceExactCount(
      updated,
      /\s*<link\s+rel="preload"\s[^>]*as="fetch"[^>]*>/g,
      2,
      "search data preload",
      () => "",
    )
    updated = replaceExactCount(
      updated,
      /\s*<meta\s+name="elispore-checks-versions"[^>]*>/g,
      1,
      "checked versions URL",
      () => "",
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
    if (page.kind === "static") {
      updated = replaceExactCount(
        updated,
        /\s*<script type="module"[^>]*><\/script>/g,
        1,
        "module script",
        () => "",
      )
      return updated.replace(/\s*<link\s+rel="modulepreload"[^>]*>/g, "")
    }
    return updated.replace(
      "</head>",
      () =>
        `  <link rel="modulepreload" crossorigin href="${escapeHtml(page.chunkHref)}" />\n    <link rel="preload" href="${escapeHtml(page.checksHref)}" as="fetch" crossorigin="anonymous" />\n  </head>`,
    )
  })
  if (seenOgProperties.size !== Object.keys(aboutOpenGraph).length) {
    throw new Error(
      `Expected ${Object.keys(aboutOpenGraph).length} distinct OpenGraph properties, got ${seenOgProperties.size}`,
    )
  }
  return out
}

/** The catalog of the search page, from the JSON text of the published catalog. */
function searchCatalog(published: string): string {
  const payload = encodeSearchCatalog(catalogSchema.parse(JSON.parse(published)))
  parseSearchCatalogPayload(payload)
  return JSON.stringify(payload)
}

function publishedChecks(root: string) {
  return checksSchema.parse(JSON.parse(readFileSync(join(root, "public/checks.json"), "utf8")))
}

/** The package checks of the search page, from the published report. */
function searchChecks(root: string): string {
  const payload = encodeSearchChecks(publishedChecks(root))
  parseSearchChecksPayload(payload)
  return JSON.stringify(payload)
}

/** The checked versions, which the search page requests when a row opens. */
function checksVersions(root: string): string {
  const payload = encodeCheckVersions(publishedChecks(root))
  parseCheckVersions(payload)
  return JSON.stringify(payload)
}

function isDataInputPath(root: string, filePath: string): boolean {
  const rel = relative(root, filePath).replaceAll("\\", "/")
  return (
    rel === "public/catalog.json" ||
    rel === "public/checks.json" ||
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

function hashedAsset(name: string, source: string) {
  const hash = createHash("sha256").update(source).digest("hex").slice(0, 8)
  return { fileName: `assets/${name}-${hash}.json`, source }
}

/**
 * Serve the catalog for external readers and the payloads of the search page. A build names the
 * payloads after their content and writes their URLs only into the head of `index.html`, so browsers
 * cache them as immutable without invalidating the main JavaScript chunk on refresh. The payloads
 * of the first render have preload links with a low priority, behind the prerendered page's own
 * resources. The checked versions have only a meta element, since open rows alone request them.
 */
function dataAssets(): Plugin {
  let root = ""
  let urls = { catalogSearchUrl: "", checksSearchUrl: "", checksVersionsUrl: "" }
  let assets: { fileName: string; source: string }[] = []
  return {
    name: "elispore-data-assets",
    configResolved(config) {
      root = config.root
      urls = {
        catalogSearchUrl: `${config.base}catalog-search.json`,
        checksSearchUrl: `${config.base}checks-search.json`,
        checksVersionsUrl: `${config.base}checks-versions.json`,
      }
    },
    buildStart() {
      if (this.environment.config.command !== "build") return
      const { base } = this.environment.config
      const published = publishedCatalog(root)
      const catalogSearch = hashedAsset("catalog-search", searchCatalog(published))
      const checksSearch = hashedAsset("checks-search", searchChecks(root))
      const versions = hashedAsset("checks-versions", checksVersions(root))
      assets = [
        { fileName: "catalog.json", source: published },
        catalogSearch,
        checksSearch,
        versions,
      ]
      urls = {
        catalogSearchUrl: base + catalogSearch.fileName,
        checksSearchUrl: base + checksSearch.fileName,
        checksVersionsUrl: base + versions.fileName,
      }
    },
    transformIndexHtml: () => [
      {
        tag: "link",
        attrs: {
          rel: "preload",
          href: urls.catalogSearchUrl,
          as: "fetch",
          crossorigin: "anonymous",
          fetchpriority: "low",
          "data-elispore": "catalog-search",
        },
        injectTo: "head" as const,
      },
      {
        tag: "link",
        attrs: {
          rel: "preload",
          href: urls.checksSearchUrl,
          as: "fetch",
          crossorigin: "anonymous",
          fetchpriority: "low",
          "data-elispore": "checks-search",
        },
        injectTo: "head" as const,
      },
      {
        tag: "meta",
        attrs: { name: "elispore-checks-versions", content: urls.checksVersionsUrl },
        injectTo: "head" as const,
      },
    ],
    configureServer(server) {
      const cache = new Map<string, string>()
      const cached = (name: string, read: () => string) => {
        const text = cache.get(name) ?? read()
        cache.set(name, text)
        return text
      }
      const catalog = () => cached("catalog", () => publishedCatalog(root))
      const { base } = server.config
      const routes = new Map([
        [`${base}catalog.json`, catalog],
        [urls.catalogSearchUrl, () => cached("catalog-search", () => searchCatalog(catalog()))],
        [urls.checksSearchUrl, () => cached("checks-search", () => searchChecks(root))],
        [urls.checksVersionsUrl, () => cached("checks-versions", () => checksVersions(root))],
      ])
      const invalidate = (filePath: string) => {
        if (isDataInputPath(root, filePath)) cache.clear()
      }
      server.watcher.on("change", invalidate)
      server.watcher.on("add", invalidate)
      server.watcher.on("unlink", invalidate)
      server.middlewares.use((request, response, next) => {
        const read = routes.get(request.url?.split("?")[0] ?? "")
        if (!read) {
          next()
          return
        }
        try {
          const text = read()
          response.setHeader("Content-Type", "application/json")
          response.end(text)
        } catch (error) {
          next(error)
        }
      })
    },
    generateBundle() {
      for (const asset of assets) this.emitFile({ type: "asset", ...asset })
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
            .replace(/^( *Content-Security-Policy:).*$/m, `$1 ${toolsSecurityPolicy}`)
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
        if (tools) {
          writeFileSync(join(directory, "index.html"), buildAboutHtml(index, { kind: "static" }))
          return
        }
        const aboutChunk = Object.values(bundle).find(
          (file) =>
            file.type === "chunk" &&
            file.facadeModuleId?.replaceAll("\\", "/").endsWith("/src/about.tsx"),
        )
        if (!aboutChunk) throw new Error("Missing about chunk")
        writeFileSync(
          join(directory, "index.html"),
          buildAboutHtml(index, {
            kind: "app",
            checksHref: "/checks.json",
            chunkHref: `/${aboutChunk.fileName}`,
          }),
        )
      },
    },
    dataAssets(),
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
    rules: { "no-underscore-dangle": ["warn", { allow: ["__typename"] }] },
    options: { typeAware: true, typeCheck: true },
  },
  test: { include: ["src/**/*.test.{ts,tsx}"] },
  run: { tasks: { check: { command: "vp check && vp test" } } },
})
