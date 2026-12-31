import { hasPackagePages, packagePages } from "virtual:package-pages"

/** "/" on elispore.conao3.com and "/tools/elispore/" on s.conao3.com. */
export const base = import.meta.env.BASE_URL

const withPage = new Set(packagePages)

/** `@` and `+` are written the way the server serves them without a redirect. */
export function packagePath(name: string): string {
  return `${base}packages/${encodeURIComponent(name)}/`
}

export function hasPackagePage(name: string): boolean {
  return withPage.has(name)
}

/** Read a search data asset URL from the preload link in `document.head`. */
export function dataAssetUrl(name: "catalog-search" | "checks-search"): string {
  return (
    document.head
      .querySelector<HTMLLinkElement>(`link[rel="preload"][data-elispore="${name}"]`)
      ?.getAttribute("href") ?? `${base}${name}.json`
  )
}

export { hasPackagePages }
