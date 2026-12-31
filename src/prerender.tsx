import { ChevronDown, Search, SlidersHorizontal } from "lucide-react"
import type { ReactNode } from "react"
import { Input, SearchField } from "react-aria-components"
import { renderToStaticMarkup } from "react-dom/server"
import { About } from "./about"
import { AdSlot } from "./ad-slot"
import { adsenseHead } from "./adsense"
import type { Catalog } from "./catalog-types"
import type { Checks } from "./checks-data"
import { Header } from "./components/header"
import { PackageRow } from "./components/package-row"
import { SidebarFilters } from "./components/sidebar-filters"
import { Footer } from "./footer"
import {
  buildInitialSnapshot,
  initialSnapshotId,
  serializeInitialSnapshot,
  type InitialSnapshot,
} from "./initial-snapshot"
import { catalogPackages, versionDate, type PackageDetails } from "./package-details"
import {
  packageDescription,
  PackageIndex,
  PackagePage,
  type PackagePageData,
  packageSummary,
} from "./package-page"
import { highlightQuery, parseQuery } from "./query"
import { defaultQuery } from "./search-state"
import { base, packagePath } from "./site"
import { matchingPackage } from "./snippet"

export type SiteInput = {
  origin: string
  /** The built search page. */
  index: string
  /** The built about page. */
  about: string
  scripts: string[]
  /** The stylesheets of the package pages. The built pages already link their own. */
  styles: string[]
  catalog: Catalog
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
    ${adsenseHead}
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

function sitemap(urls: { url: string; date?: string }[]): string {
  const items = urls.map(
    ({ url, date }) =>
      `  <url>\n    <loc>${url}</loc>\n${date ? `    <lastmod>${date}</lastmod>\n` : ""}  </url>`,
  )
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items.join("\n")}\n</urlset>\n`
}

const noop = () => {}

/** The default search page as `App` renders it, for the time before its JavaScript runs. */
function SearchPage({ snapshot }: { snapshot: InitialSnapshot }) {
  const filters = parseQuery(defaultQuery)
  const shown = snapshot.entries.length
  const total = snapshot.defaultResultCount
  return (
    <>
      <Header
        packageCount={snapshot.totalEntries}
        refreshedDate={snapshot.generatedAt}
        page="search"
      />
      <div className="layout">
        <aside aria-label="Package filters">
          <SidebarFilters
            categories={snapshot.categories}
            topics={[]}
            sources={[]}
            sourceOptions={snapshot.sourceOptions}
            licenses={[]}
            licenseOptions={snapshot.licenseOptions}
            pushed={[]}
            includeArchived={false}
            includeForks={false}
            hasQuery
            onQualify={noop}
            onSetSelectedQualifiers={noop}
            onClearAll={noop}
          />
        </aside>
        <main>
          <h1 className="sr-only">Emacs packages</h1>
          <SearchField
            className="searchbox"
            aria-label="Search packages"
            defaultValue={defaultQuery}
          >
            <Search size={18} />
            <div className="query-field">
              <div className="query-highlight" aria-hidden="true">
                {highlightQuery(defaultQuery).map((segment, index) => (
                  <span
                    key={index}
                    className={segment.kind === "value" ? "query-token-value" : undefined}
                  >
                    {segment.text}
                  </span>
                ))}
                {"\u200b"}
              </div>
              <Input
                id="query"
                type="search"
                aria-describedby="query-status"
                placeholder="Search packages or user:minad topic:completion"
              />
            </div>
            <kbd>Ctrl K</kbd>
          </SearchField>
          <p id="query-status" className="query-status" role="status" />
          <div className="toolbar">
            <h2>
              <span id="count" aria-live="polite">
                {total.toLocaleString("en")} packages
              </span>
            </h2>
            <button type="button" className="mobile-filter" id="mobile-filter">
              <SlidersHorizontal size={14} aria-hidden="true" />
              Filters
            </button>
            <div>
              <button type="button" id="sort" className="sort-trigger">
                <span>Most starred</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="columns" aria-hidden="true">
            <span className="colname">Package</span>
            <span>Stars</span>
            <span className="date-head">Updated</span>
            <span />
          </div>
          <div className="results-card">
            <div id="results">
              {snapshot.entries.map((entry) => (
                <PackageRow
                  key={entry.id}
                  entry={entry}
                  checks={snapshot.checks}
                  preferredPackage={matchingPackage(entry, filters)}
                  opened={false}
                  onToggleOpen={noop}
                  onOwner={noop}
                  onTopic={noop}
                />
              ))}
            </div>
            {total > shown && (
              <button type="button" className="more">
                Show more packages ({shown.toLocaleString("en")} of {total.toLocaleString("en")}) ↓
              </button>
            )}
          </div>
        </main>
      </div>
      <AdSlot />
      <Footer />
    </>
  )
}

/** All generated files of the site under s.conao3.com, by path below its root. */
export function renderSite(input: SiteInput): Map<string, string> {
  const files = new Map<string, string>()
  const home = input.origin + base
  const pages: PackagePageData[] = catalogPackages(input.details, input.catalog.entries).map(
    ({ details, entry }) => ({ details, entry, checks: input.checks }),
  )

  for (const page of pages) {
    const { details, entry } = page
    const url = input.origin + packagePath(details.name)
    files.set(
      `packages/${details.name}/index.html`,
      replaceSymbols(
        document(input, {
          path: packagePath(details.name),
          title: `${details.name}: Emacs package details and setup | Elispore`,
          description: packageDescription(page),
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
        title: "Emacs packages: commands, options, and setup | Elispore",
        description: `Setup code, commands, user options, and package checks for ${pages.length.toLocaleString("en")} widely used Emacs packages from MELPA, GNU ELPA, and NonGNU ELPA.`,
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

  const fill = (html: string, body: ReactNode, after = "") =>
    html.replace(
      '<div id="root"></div>',
      () => `<div id="root">${replaceSymbols(renderToStaticMarkup(body))}</div>${after}`,
    )
  const snapshot = buildInitialSnapshot(input.catalog, input.checks)
  files.set(
    "index.html",
    fill(
      input.index,
      <SearchPage snapshot={snapshot} />,
      `\n    <script id="${initialSnapshotId}" type="application/json">${serializeInitialSnapshot(snapshot)}</script>`,
    ),
  )
  files.set(
    "about/index.html",
    fill(
      input.about,
      <>
        <Header packageCount={0} refreshedDate="" page="about" />
        <About checksState={{ status: "ready", data: input.checks }} />
        <AdSlot />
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
