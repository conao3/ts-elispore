import { packagePages } from "virtual:package-pages"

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

export const hasPackagePages = withPage.size > 0
