declare module "virtual:package-pages" {
  /** Names of the packages that have a page of their own in this build. */
  export const packagePages: readonly string[]
  /** Whether this build includes the static package pages of the tools site. */
  export const hasPackagePages: boolean
}
declare module "*.css"
