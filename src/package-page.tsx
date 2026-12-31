import { Fragment, type ReactNode } from "react"
import { AdSlot } from "./ad-slot"
import { sourceLabels, type Entry } from "./catalog"
import { applicableRules, checkScore, type Checks, type PackageCheck } from "./checks"
import { Header } from "./components/header"
import { Footer } from "./footer"
import { InlineCode } from "./inline-code"
import type { PackageDetails } from "./package-details"
import { relatedPosts } from "./related-posts"
import { base, hasPackagePage, packagePath } from "./site"
import { installationExample } from "./snippet"

const visibleSymbols = 12
const symbolLimit = 150
const descriptionLimit = 160

/** Packages with a page that Emacs 31 includes (`package--builtins`). */
const builtIn = new Set(
  [
    "bind-key cl-lib compat csharp-mode editorconfig eglot eldoc faceup flymake let-alist",
    "lua-mode map nadvice org peg project transient use-package which-key",
  ].flatMap((names) => names.split(" ")),
)

export type PackagePageData = { details: PackageDetails; entry: Entry; checks: Checks }

const plural = (count: number, one: string) =>
  `${count.toLocaleString("en")} ${one}${count === 1 ? "" : "s"}`

/** The archive's one-line summary, without the period that some authors add. */
export function packageSummary({ details, entry }: PackagePageData): string {
  const own = entry.archives?.find(
    (pkg) => pkg.source === details.source && pkg.name === details.name,
  )
  return (own?.summary || entry.description)
    .trim()
    .replace(/\s+/g, " ")
    .replace(/(?<!\.)\.$/, "")
}

/** A package cannot install itself with its own macro. */
const setupFormats = (name: string) =>
  (["leaf", "use-package"] as const).filter((format) => format !== name)

function clip(text: string, limit: number): string {
  if (text.length <= limit) return text
  return `${text.slice(0, limit - 1).replace(/[\s,.;:]+\S*$/, "")}…`
}

export function packageDescription(data: PackagePageData): string {
  const { name, commands, options } = data.details
  const contents = [
    commands.length && plural(commands.length, "command"),
    options.length && plural(options.length, "user option"),
  ].filter(Boolean)
  const plain = packageSummary(data).replace(quotedSymbol, (quoted) => quoted.slice(1, -1))
  const summary = !plain || /[.!?]$/.test(plain) ? plain : `${plain}.`
  const setup = `Install ${name} in Emacs with ${setupFormats(name).join(" or ")}`
  const full = [
    summary,
    contents.length ? `${setup}, and see its ${contents.join(" and ")}.` : `${setup}.`,
  ]
    .filter(Boolean)
    .join(" ")
  if (full.length <= descriptionLimit) return full
  return `${clip(summary, descriptionLimit - setup.length - 2)} ${setup}.`
}

function githubUrl(entry: Entry): string | undefined {
  return URL.parse(entry.url)?.hostname === "github.com" ? entry.url : undefined
}

/** Documentation strings quote symbols as `name' or ‘name’. */
const quotedSymbol = /([`‘][^`'‘’\s]+['’])/g

export function DocText({ text }: { text: string }) {
  return text
    .split(quotedSymbol)
    .map((part, index) =>
      index % 2 ? (
        <code key={index}>{part.slice(1, -1)}</code>
      ) : (
        <Fragment key={index}>{part}</Fragment>
      ),
    )
}

function SymbolRows({ items }: { items: [string, string][] }) {
  return (
    <table className="package-symbols">
      <tbody>
        {items.map(([name, doc]) => (
          <tr key={name}>
            <th scope="row">
              <code>{name}</code>
            </th>
            <td>
              <DocText text={doc} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Symbols({
  title,
  noun,
  items,
}: {
  title: string
  noun: string
  items: [string, string][]
}) {
  if (!items.length) return null
  const rest = items.slice(visibleSymbols, symbolLimit)
  return (
    <section>
      <h2>
        {title} ({items.length.toLocaleString("en")})
      </h2>
      <SymbolRows items={items.slice(0, visibleSymbols)} />
      {rest.length > 0 && (
        <details>
          <summary>Show {plural(rest.length, `more ${noun}`)}</summary>
          <SymbolRows items={rest} />
        </details>
      )}
      {items.length > symbolLimit && (
        <p className="note">
          This page lists the first {symbolLimit}. To find the others, load the package and run{" "}
          <kbd>M-x apropos</kbd> in Emacs.
        </p>
      )}
    </section>
  )
}

function Code({ children }: { children: string }) {
  return (
    <div className="package-code">
      <pre tabIndex={0}>
        <code>{children}</code>
      </pre>
      <button type="button" data-copy hidden>
        Copy
      </button>
    </div>
  )
}

function Install({ details, entry }: PackagePageData) {
  const { name, source } = details
  const filters = [{ raw: "", key: "package", value: name.toLowerCase(), exclude: false }]
  const example = (format: "leaf" | "use-package") =>
    installationExample(entry, format, filters, "vc").code
  const examples = setupFormats(name).flatMap((format) => {
    const code = example(format)
    return code ? [{ format, code }] : []
  })
  const archiveFormat = setupFormats(name).at(-1)
  const symbol = /^[+-]?\.?\d/.test(name) ? `\\${name}` : name
  return (
    <section>
      <h2>Install {name}</h2>
      {examples.map(({ format, code }) => (
        <Fragment key={format}>
          <h3>From Git with {format}</h3>
          <Code>{code}</Code>
        </Fragment>
      ))}
      <h3>From {sourceLabels[source]}</h3>
      <Code>{`(${archiveFormat} ${symbol}\n  :ensure t)`}</Code>
      <p className="note">
        {source === "melpa" ? (
          <>
            Add <a href="https://melpa.org/#/getting-started">MELPA</a> to{" "}
            <code>package-archives</code> first.{" "}
          </>
        ) : (
          <>Emacs enables this archive by default. </>
        )}
        {examples.length > 0 && (
          <>
            <code>:vc</code> needs Emacs 30 or later with use-package, and Emacs 29 or later with
            leaf.
          </>
        )}
      </p>
      {builtIn.has(name) && (
        <p className="note">
          Emacs 31 includes {name}, and this code keeps the built-in version. To install the{" "}
          {sourceLabels[source]} version, run <kbd>C-u M-x package-install</kbd>.
        </p>
      )}
    </section>
  )
}

function PackageNames({ names }: { names: string[] }) {
  return (
    <ul className="package-names">
      {names.map((name) => (
        <li key={name}>
          {hasPackagePage(name) ? <a href={packagePath(name)}>{name}</a> : <code>{name}</code>}
        </li>
      ))}
    </ul>
  )
}

function Checks({ details, checks }: PackagePageData) {
  const key = `${details.source}/${details.name}`
  const result = checks.results[key]
  if (!result || result.error !== undefined) return null
  const pkg: PackageCheck = { ...result, key, source: details.source, name: details.name }
  const score = checkScore([pkg], checks.rules)
  if (!score) return null
  const failing = applicableRules(pkg, checks.rules, "required").filter((rule) =>
    pkg.failed.includes(rule.id),
  )
  const advice = applicableRules(pkg, checks.rules, "advice").filter((rule) =>
    pkg.failed.includes(rule.id),
  )
  return (
    <section>
      <h2>
        Package checks: {score.passed} of {score.total} passed
      </h2>
      {failing.length > 0 && (
        <>
          <p>Failed checks:</p>
          <ul>
            {failing.map((rule) => (
              <li key={rule.id}>
                <a href={`${base}about/#rule-${rule.id}`}>
                  <InlineCode text={rule.title} />
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="note">
        Checked {sourceLabels[details.source]} version {result.version} against packaging rules from
        MELPA and the Emacs Lisp manual.
        {advice.length > 0 &&
          ` The style checks from melpazoid add ${plural(advice.length, "suggestion")}.`}{" "}
        The checks look at conventions, not at how well the package works.
      </p>
    </section>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  if (children === undefined || children === null || children === "") return null
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function Breadcrumb({ name }: { name?: string }) {
  return (
    <nav className="breadcrumb" aria-label="Breadcrumb">
      <ol>
        <li>
          <a href={base}>Elispore</a>
        </li>
        <li>{name ? <a href={`${base}packages/`}>Packages</a> : "Packages"}</li>
        {name && <li aria-current="page">{name}</li>}
      </ol>
    </nav>
  )
}

function Shell({ breadcrumb, children }: { breadcrumb: ReactNode; children: ReactNode }) {
  return (
    <>
      <Header packageCount={0} refreshedDate="" page="packages" />
      <div className="package-page">
        {breadcrumb}
        <main>{children}</main>
      </div>
      <AdSlot pushInline />
      <Footer />
    </>
  )
}

export function PackagePage(data: PackagePageData) {
  const { details, entry } = data
  const { name, source } = details
  const emacs = details.requires.find(([required]) => required === "emacs")?.[1]
  const requires = details.requires.filter(([required]) => required !== "emacs")
  const github = githubUrl(entry)
  const related = relatedPosts(name)
  const archivePage =
    source === "melpa"
      ? `https://melpa.org/#/${encodeURIComponent(name)}`
      : `https://elpa.${source === "gnu-elpa" ? "gnu.org/packages" : "nongnu.org/nongnu"}/${encodeURIComponent(name)}.html`
  return (
    <Shell breadcrumb={<Breadcrumb name={name} />}>
      <h1>{name}</h1>
      <p>
        <DocText text={packageSummary(data)} />
      </p>
      {entry.archived && <p className="note">The upstream repository is archived.</p>}
      {entry.fork && <p className="note">The upstream repository is a fork.</p>}
      <dl className="package-facts">
        <Fact label="Requires">{emacs && `Emacs ${emacs} or later`}</Fact>
        {entry.archives
          ?.filter((pkg) => pkg.name === name && pkg.version)
          .map((pkg) => (
            <Fact key={pkg.source} label={`${sourceLabels[pkg.source]} version`}>
              {pkg.version}
            </Fact>
          ))}
        <Fact label="GitHub stars">{entry.stars?.toLocaleString("en")}</Fact>
        <Fact label="MELPA downloads">{details.downloads?.toLocaleString("en")}</Fact>
        <Fact label="Last push">{entry.updated?.slice(0, 10)}</Fact>
        <Fact label="License">{entry.license === "NOASSERTION" ? undefined : entry.license}</Fact>
      </dl>
      <p className="package-links">
        <a href={entry.url}>{github ? "Source on GitHub" : "Project page"}</a>
        {github && <a href={`${github}#readme`}>README</a>}
        <a href={archivePage}>{sourceLabels[source]} page</a>
      </p>
      {details.commentary.length > 0 && (
        <section>
          <h2>About {name}</h2>
          <blockquote>
            {details.commentary.map((paragraph) => (
              <p key={paragraph}>
                <DocText text={paragraph} />
              </p>
            ))}
          </blockquote>
          <p className="note">From the commentary in the package source.</p>
        </section>
      )}
      <Install {...data} />
      <Symbols title="Commands" noun="command" items={details.commands} />
      <Symbols title="User options" noun="option" items={details.options} />
      {(details.commands.length > 0 || details.options.length > 0) && (
        <p className="note">
          Read from {sourceLabels[source]} version {details.version}.
        </p>
      )}
      {requires.length > 0 && (
        <section>
          <h2>Dependencies</h2>
          <PackageNames names={requires.map(([required]) => required)} />
        </section>
      )}
      {details.dependentCount > 0 && (
        <section>
          <h2>Packages that require {name}</h2>
          <PackageNames names={details.dependents} />
          {details.dependentCount > details.dependents.length && (
            <p className="note">
              The {details.dependents.length} most downloaded of{" "}
              {plural(details.dependentCount, "package")}.
            </p>
          )}
        </section>
      )}
      <Checks {...data} />
      <section>
        <h2>{related.covered ? `Articles about ${name}` : "Emacs articles"}</h2>
        <ul>
          {related.posts.map(({ title, url }) => (
            <li key={url}>
              <a href={url}>{title}</a>
            </li>
          ))}
        </ul>
      </section>
    </Shell>
  )
}

export function PackageIndex({ pages }: { pages: PackagePageData[] }) {
  const groups = new Map<string, PackagePageData[]>()
  for (const page of pages) {
    const initial = page.details.name.charAt(0).toUpperCase()
    const letter = /[A-Z]/.test(initial) ? initial : "0-9"
    groups.set(letter, [...(groups.get(letter) ?? []), page])
  }
  return (
    <Shell breadcrumb={<Breadcrumb />}>
      <h1>Emacs packages with commands and options</h1>
      <p>
        {pages.length.toLocaleString("en")} widely used packages from MELPA, GNU ELPA, and NonGNU
        ELPA. Each page has setup code, commands, user options, and package check results. To find
        other packages, use the <a href={base}>package search</a>.
      </p>
      {[...groups].map(([letter, group]) => (
        <section key={letter}>
          <h2>{letter}</h2>
          <ul className="package-list">
            {group.map((page) => (
              <li key={page.details.name}>
                <a href={packagePath(page.details.name)}>{page.details.name}</a>{" "}
                <span>
                  <DocText text={packageSummary(page)} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Shell>
  )
}

/** The search page before its JavaScript has loaded the catalog. */
export function SearchPlaceholder({
  pages,
  packageCount,
  refreshedDate,
}: {
  pages: PackagePageData[]
  packageCount: number
  refreshedDate: string
}) {
  const popular = pages.toSorted((a, b) => (b.entry.stars ?? 0) - (a.entry.stars ?? 0)).slice(0, 60)
  return (
    <>
      <Header packageCount={packageCount} refreshedDate={refreshedDate} page="search" />
      <div className="package-page">
        <main>
          <h1>Search Emacs packages</h1>
          <p>
            Find packages across MELPA, GNU ELPA, NonGNU ELPA, and GitHub, compare package check
            results, and copy setup code for leaf or use-package.
          </p>
          <h2>Popular packages</h2>
          <PackageNames names={popular.map(({ details }) => details.name)} />
          <p>
            <a href={`${base}packages/`}>All package pages</a>
          </p>
        </main>
      </div>
      <AdSlot />
      <Footer />
    </>
  )
}
