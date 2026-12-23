import type { ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type * as z from "zod"
import { About } from "./about"
import type { catalogSchema, Entry } from "./catalog"
import type { Checks } from "./checks"
import { Header } from "./components/header"
import { Footer } from "./footer"
import { versionDate, type PackageDetails } from "./package-details"
import {
  packageDescription,
  PackageIndex,
  PackagePage,
  type PackagePageData,
  packageSummary,
  SearchPlaceholder,
} from "./package-page"
import { base, packagePath } from "./site"

export type SiteInput = {
  origin: string
  /** The built search page. */
  index: string
  /** The built about page. */
  about: string
  scripts: string[]
  styles: string[]
  catalog: z.infer<typeof catalogSchema>
  checks: Checks
  details: PackageDetails[]
}

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")

/** Package texts come from upstream; the site itself does not use these symbols. */
export function replaceSymbols(text: string): string {
  return text.replace(/\s*\u2014\s*/g, " - ").replace(/[\u00b7\u30fb]/g, "-")
}

const icons = `<link rel="icon" href="${base}favicon.svg" type="image/svg+xml" />
    <link rel="icon" href="${base}favicon.ico" sizes="32x32" />
    <link rel="apple-touch-icon" href="${base}apple-touch-icon.png" />`

function document(
  input: SiteInput,
  page: { path: string; title: string; description: string; graph: unknown[]; body: ReactNode },
): string {
  const url = input.origin + page.path
  const image = `${input.origin}${base}og/packages.png`
  const og = {
    title: page.title,
    type: "website",
    url,
    image,
    "image:width": "1200",
    "image:height": "630",
    "image:alt": "Emacs package details on Elispore",
    site_name: "Elispore",
    locale: "en_US",
    description: page.description,
  }
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="theme-color" content="#fbfaf7" media="(prefers-color-scheme: light)" />
    <meta name="theme-color" content="#161514" media="(prefers-color-scheme: dark)" />
    <title>${escapeHtml(page.title)}</title>
    <meta name="description" content="${escapeHtml(page.description)}" />
    <meta name="author" content="conao3" />
    <link rel="canonical" href="${url}" />
    ${icons}
    ${Object.entries(og)
      .map(([key, value]) => `<meta property="og:${key}" content="${escapeHtml(value)}" />`)
      .join("\n    ")}
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:site" content="@conao_3" />
    <meta name="twitter:creator" content="@conao_3" />
    <script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": page.graph }).replaceAll("<", "\\u003c")}</script>
    ${input.styles.map((href) => `<link rel="stylesheet" href="${href}" />`).join("\n    ")}
    ${input.scripts.map((src) => `<script type="module" src="${src}"></script>`).join("\n    ")}
  </head>
  <body>
    <div id="root">${renderToStaticMarkup(page.body)}</div>
  </body>
</html>
`
}

function breadcrumb(items: [string, string][]) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map(([name, item], index) => ({
      "@type": "ListItem",
      position: index + 1,
      name,
      item,
    })),
  }
}

function clip(text: string, limit: number): string {
  if (text.length <= limit) return text
  return `${text.slice(0, limit - 1).replace(/[\s,.;:]+\S*$/, "")}…`
}

function sitemap(urls: { url: string; date?: string }[]): string {
  const items = urls.map(
    ({ url, date }) =>
      `  <url>\n    <loc>${url}</loc>\n${date ? `    <lastmod>${date}</lastmod>\n` : ""}  </url>`,
  )
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items.join("\n")}\n</urlset>\n`
}

/** All generated files of the site under s.conao3.com, by path below its root. */
export function renderSite(input: SiteInput): Map<string, string> {
  const files = new Map<string, string>()
  const home = input.origin + base
  const byPackage = new Map<string, Entry>()
  for (const entry of input.catalog.entries)
    for (const pkg of entry.archives ?? []) byPackage.set(`${pkg.source}/${pkg.name}`, entry)
  const pages: PackagePageData[] = input.details.flatMap((details) => {
    const entry = byPackage.get(`${details.source}/${details.name}`)
    return entry ? [{ details, entry, checks: input.checks }] : []
  })

  for (const page of pages) {
    const { details, entry } = page
    const url = input.origin + packagePath(details.name)
    files.set(
      `packages/${details.name}/index.html`,
      replaceSymbols(
        document(input, {
          path: packagePath(details.name),
          title: `${details.name}: Emacs package details and setup | Elispore`,
          description: clip(replaceSymbols(packageDescription(page)), 160),
          graph: [
            {
              "@type": "SoftwareSourceCode",
              name: details.name,
              description: packageSummary(page) || undefined,
              url,
              codeRepository: entry.url,
              programmingLanguage: "Emacs Lisp",
              runtimePlatform: "GNU Emacs",
              version: details.version,
              license:
                entry.license && entry.license !== "NOASSERTION"
                  ? `https://spdx.org/licenses/${entry.license}.html`
                  : undefined,
              keywords: details.keywords.length ? details.keywords.join(", ") : undefined,
            },
            breadcrumb([
              ["Elispore", home],
              ["Packages", `${home}packages/`],
              [details.name, url],
            ]),
          ],
          body: <PackagePage {...page} />,
        }),
      ),
    )
  }
  files.set(
    "packages/index.html",
    replaceSymbols(
      document(input, {
        path: `${base}packages/`,
        title: "Emacs packages: commands, options and setup | Elispore",
        description: `Setup code, commands, user options and package checks for ${pages.length.toLocaleString("en")} widely used Emacs packages from MELPA, GNU ELPA and NonGNU ELPA.`,
        graph: [
          { "@type": "CollectionPage", name: "Emacs packages", url: `${home}packages/` },
          breadcrumb([
            ["Elispore", home],
            ["Packages", `${home}packages/`],
          ]),
        ],
        body: <PackageIndex pages={pages} />,
      }),
    ),
  )

  const fill = (html: string, body: ReactNode) =>
    html.replace(
      '<div id="root"></div>',
      () => `<div id="root">${replaceSymbols(renderToStaticMarkup(body))}</div>`,
    )
  const styles = input.styles.map((href) => `<link rel="stylesheet" href="${href}" />`)
  files.set(
    "index.html",
    fill(
      input.index.replace("</head>", () => `${styles.join("")}</head>`),
      <SearchPlaceholder
        pages={pages}
        packageCount={input.catalog.entries.length}
        refreshedDate={input.catalog.generatedAt}
      />,
    ),
  )
  files.set(
    "about/index.html",
    fill(
      input.about,
      <>
        <Header packageCount={0} refreshedDate="" page="about" />
        <About checksState={{ status: "ready", data: input.checks }} />
        <Footer />
      </>,
    ),
  )

  files.set(
    "sitemap.xml",
    `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[
      "sitemap-core.xml",
      "sitemap-packages-1.xml",
    ]
      .map((name) => `  <sitemap>\n    <loc>${home}${name}</loc>\n  </sitemap>`)
      .join("\n")}\n</sitemapindex>\n`,
  )
  files.set(
    "sitemap-core.xml",
    sitemap([home, `${home}about/`, `${home}packages/`].map((url) => ({ url }))),
  )
  files.set(
    "sitemap-packages-1.xml",
    sitemap(
      pages.map(({ details }) => ({
        url: input.origin + packagePath(details.name),
        date: versionDate(details.version),
      })),
    ),
  )
  return files
}
