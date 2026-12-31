import { Link } from "react-aria-components"
import { Github } from "../footer"
import { base, hasPackagePages } from "../site"

/** Let keyboard users pass the header and the filters. The search page keeps its URL. */
function SkipLink({ page }: { page: "search" | "about" | "packages" }) {
  if (page !== "search")
    return (
      <Link className="skip-link" href="#main">
        Skip to content
      </Link>
    )
  return (
    <Link
      className="skip-link"
      href="#query"
      // `onClick` of a React Aria link cannot prevent the navigation that the Enter key starts.
      onClickCapture={(event) => {
        event.preventDefault()
        document.getElementById("query")?.focus()
      }}
    >
      Skip to search
    </Link>
  )
}

export function Header({
  packageCount,
  refreshedDate,
  page,
}: {
  packageCount: number
  refreshedDate: string
  page: "search" | "about" | "packages"
}) {
  return (
    <header>
      <SkipLink page={page} />
      <div className="header-inner">
        <div className="brand-group">
          <Link className="brand" href={base} aria-label="Elispore home">
            <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M12 1v22M1 12h22M4 4l16 16M4 20L20 4"
                stroke="currentColor"
                strokeWidth="2"
              />
            </svg>
            elispore
          </Link>
          <Link
            className="brand-author"
            href="https://s.conao3.com/en/portfolio/"
            target="_blank"
            rel="noopener"
          >
            by conao3
          </Link>
        </div>
        <div className="catalog-meta">
          {page === "search" && (
            <>
              <span>{packageCount.toLocaleString("en")} packages</span>
              <span>
                {refreshedDate
                  ? `Refreshed ${new Date(refreshedDate).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" })}`
                  : "Loading catalog…"}
              </span>
            </>
          )}
        </div>
        {hasPackagePages && (
          <Link
            className="header-link"
            href={`${base}packages/`}
            aria-current={page === "packages" ? "page" : undefined}
          >
            Packages
          </Link>
        )}
        <Link
          className="about-link"
          href={`${base}about/`}
          aria-current={page === "about" ? "page" : undefined}
        >
          About<span className="about-link-extra"> &amp; rules</span>
        </Link>
        <Link
          className="source-link"
          href="https://github.com/conao3/ts-elispore"
          target="_blank"
          rel="noopener"
          aria-label="Source on GitHub"
        >
          <Github size={19} aria-hidden="true" />
        </Link>
      </div>
    </header>
  )
}
