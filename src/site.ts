import { hasPackagePages, packagePages } from "virtual:package-pages"

/** "/" in the default build and "/tools/elispore/" in the build for s.conao3.com. */
export const base = import.meta.env.BASE_URL

const withPage = new Set(packagePages)

/** `@` and `+` are written the way the server serves them without a redirect. */
export function packagePath(name: string): string {
  return `${base}packages/${encodeURIComponent(name)}/`
}

export function hasPackagePage(name: string): boolean {
  return withPage.has(name)
}

/**
 * Read the URL of a search data asset from `document.head`. A preload link has the URL of the
 * payloads that the first render needs, and a meta element has the one that open rows request.
 */
export function dataAssetUrl(name: "catalog-search" | "checks-search" | "checks-versions"): string {
  const { head } = document
  return (
    head.querySelector(`link[rel="preload"][data-elispore="${name}"]`)?.getAttribute("href") ??
    head.querySelector(`meta[name="elispore-${name}"]`)?.getAttribute("content") ??
    `${base}${name}.json`
  )
}

export { hasPackagePages }
