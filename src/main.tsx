import { useEffect, useMemo, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import {
  Search,
  BookOpen,
  ExternalLink,
  Star,
  ChevronDown,
  Copy,
  Check,
  X,
  SlidersHorizontal,
  CircleCheck,
} from "lucide-react"
import {
  Button,
  Checkbox,
  CheckboxGroup,
  Disclosure,
  DisclosurePanel,
  DialogTrigger,
  Dialog,
  Heading,
  Modal,
  ModalOverlay,
  Input,
  Label,
  Link,
  ListBox,
  ListBoxItem,
  Popover,
  SearchField,
  Select,
  SelectValue,
  ToggleButton,
  ToggleButtonGroup,
} from "react-aria-components"
import { catalogSchema, sourceLabels, sourceSchema } from "./catalog"
import type { Entry } from "./catalog"
import { deriveCategories } from "./categories"
import { normalizeTopic } from "./topics"
import {
  checkPrefix,
  parseQuery,
  searchEntries,
  setQualifier,
  setSelectedQualifiers,
} from "./query"
import type { Filter } from "./query"
import { installationExample } from "./snippet"
import type { SnippetFormat, SnippetMethod } from "./snippet"
import { oneYearAgoDate, relativeTime, tokenizeSnippet } from "./presentation"
import "./style.css"
import { About } from "./about"
import { checksSchema, checkScore, entryChecks } from "./checks"
import type { Checks } from "./checks"
import { PackageChecks } from "./package-checks"
import { Footer, Github } from "./footer"
import { isSortOrder, readSearchState, writeSearchState } from "./search-state"

function PackageRow({
  entry,
  checks,
  filters,
  opened,
  onOpen,
  onOwner,
  onTopic,
}: {
  entry: Entry
  checks: Checks | null
  filters: Filter[]
  opened: boolean
  onOpen: (open: boolean) => void
  onOwner: (owner: string) => void
  onTopic: (topic: string) => void
}) {
  const [owner, name] = entry.name.split("/")
  const github = new URL(entry.url).hostname === "github.com" && Boolean(name)
  const stars = entry.stars?.toLocaleString("en")
  const packages = entryChecks(entry, checks)
  const score = checkScore(packages, checks?.rules ?? [])
  const [format, setFormat] = useState<SnippetFormat>("leaf")
  const [method, setMethod] = useState<SnippetMethod>("vc")
  const { code, note, hasArchive } = installationExample(entry, format, filters, method)
  const copyVersion = useRef(0)
  function selectFormat(next: SnippetFormat) {
    copyVersion.current++
    setCopiedCode(null)
    setFormat(next)
  }
  const pre = useRef<HTMLPreElement>(null)
  const [copiedCode, setCopiedCode] = useState<string | null>(null)
  const copied = code !== null && copiedCode === code
  async function copy() {
    if (code === null) return
    const version = ++copyVersion.current
    try {
      await navigator.clipboard.writeText(code)
      if (copyVersion.current === version) setCopiedCode(code)
    } catch {
      const range = document.createRange()
      if (pre.current) {
        range.selectNodeContents(pre.current)
        const selection = getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
      }
    }
  }
  return (
    <Disclosure
      className="package"
      data-name={entry.name}
      isExpanded={opened}
      onExpandedChange={onOpen}
    >
      <div
        className="package-row"
        onClick={(event) => {
          if (!(event.target as Element).closest("a,button") && !getSelection()?.toString())
            onOpen(!opened)
        }}
      >
        {github ? (
          <Link
            className="tile avatar-link"
            href={`https://github.com/${owner}`}
            target="_blank"
            rel="noopener"
            aria-label={`${owner} on GitHub`}
            onClick={(event) => event.stopPropagation()}
          >
            <img
              src={`https://github.com/${owner}.png?size=80`}
              alt=""
              width={36}
              height={36}
              loading="lazy"
              referrerPolicy="no-referrer"
            />
          </Link>
        ) : (
          <span className="tile" aria-hidden="true">
            <BookOpen size={18} />
          </span>
        )}
        <span className="identity">
          <strong className="repo-name">
            {github && (
              <>
                <Button
                  type="button"
                  className="repo-owner"
                  data-owner={owner}
                  aria-label={`Add user:${owner} to the search query`}
                  onPress={() => {
                    if (!getSelection()?.toString()) onOwner(owner)
                  }}
                >
                  {owner}
                </Button>
                <span className="repo-slash">/</span>
              </>
            )}
            <Button slot="trigger" className="repo-trigger" aria-label={`${entry.name} details`}>
              {github ? name : entry.name}
            </Button>
          </strong>
          {entry.description && (
            <span className="description" title={entry.description}>
              {entry.description}
            </span>
          )}
        </span>
        <span className="stars">
          <span className="star-count">
            <Star size={14} aria-hidden="true" />
            {stars ?? "-"}
          </span>
          {score && (
            <span
              className={
                score.passed === score.total ? "check-score check-score-perfect" : "check-score"
              }
              role="img"
              aria-label={
                score.passed === score.total
                  ? `All ${score.total} required package checks pass`
                  : `${score.passed} of ${score.total} required package checks pass`
              }
            >
              {score.passed === score.total && <CircleCheck size={11} aria-hidden="true" />}
              {score.passed}/{score.total}
            </span>
          )}
        </span>
        <time dateTime={entry.updated} title={entry.updated}>
          {entry.updated ? relativeTime(entry.updated) : "-"}
        </time>
        <ChevronDown className="chevron" size={16} aria-hidden="true" />
      </div>
      <DisclosurePanel className="expanded" aria-label={`${entry.name} details`}>
        <div className="explanation">
          <dl className="metadata">
            <dt>Language</dt>
            <dd>{entry.language ?? "Not specified"}</dd>
            <dt>License</dt>
            <dd>
              {entry.license && entry.license !== "NOASSERTION" ? entry.license : "See repository"}
            </dd>
            <dt>Stars</dt>
            <dd>{stars ?? "Not available"}</dd>
            <dt>Last push</dt>
            <dd>
              {entry.updated
                ? new Date(entry.updated).toLocaleDateString("en", {
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                    timeZone: "UTC",
                  })
                : "Not available"}
            </dd>
            {entry.sources?.length ? (
              <>
                <dt>Sources</dt>
                <dd>{entry.sources.map((source) => sourceLabels[source]).join(", ")}</dd>
              </>
            ) : null}
            {entry.topics.length > 0 && (
              <>
                <dt>Topics</dt>
                <dd className="topics">
                  {entry.topics.map((topic) => (
                    <Button
                      key={topic}
                      className="topic"
                      data-topic={topic}
                      aria-label={`Add topic:${topic} to the search query`}
                      onPress={() => onTopic(topic)}
                    >
                      {topic}
                    </Button>
                  ))}
                </dd>
              </>
            )}
            {entry.archived && (
              <>
                <dt>Status</dt>
                <dd className="archived">Archived</dd>
              </>
            )}
          </dl>
          <div className="links">
            <Link href={entry.url} target="_blank" rel="noopener">
              {github ? (
                <Github size={14} aria-hidden="true" />
              ) : (
                <BookOpen size={14} aria-hidden="true" />
              )}
              {github ? "GitHub" : "Upstream"}
              <ExternalLink size={11} aria-hidden="true" />
            </Link>
            {github && (
              <Link href={`${entry.url}#readme`} target="_blank" rel="noopener">
                <BookOpen size={14} aria-hidden="true" />
                README
                <ExternalLink size={11} aria-hidden="true" />
              </Link>
            )}
          </div>
        </div>
        <div className="installation">
          {hasArchive && (
            <ToggleButtonGroup
              className="method-switch"
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={[method]}
              onSelectionChange={(keys) => {
                const selected = [...keys][0]
                if (selected === "archive" || selected === "vc") {
                  copyVersion.current++
                  setCopiedCode(null)
                  setMethod(selected)
                }
              }}
              aria-label="Installation method"
            >
              <ToggleButton id="vc">Git (:vc)</ToggleButton>
              <ToggleButton id="archive">ELPA (:ensure)</ToggleButton>
            </ToggleButtonGroup>
          )}
          <div className="code-block">
            <div className="code-toolbar">
              <ToggleButtonGroup
                className="snippet-switch"
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={[format]}
                onSelectionChange={(keys) => {
                  const next = [...keys][0]
                  if (next === "leaf" || next === "use-package") selectFormat(next)
                }}
                aria-label="Installation format"
              >
                {(["leaf", "use-package"] as const).map((option) => (
                  <ToggleButton key={option} id={option}>
                    {option}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
              <Button
                className="copy"
                type="button"
                isDisabled={code === null}
                onPress={() => void copy()}
              >
                {copied ? (
                  <Check size={13} aria-hidden="true" />
                ) : (
                  <Copy size={13} aria-hidden="true" />
                )}
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <pre
              ref={pre}
              tabIndex={code === null ? undefined : 0}
              role="group"
              aria-label="Installation code"
              aria-disabled={code === null || undefined}
            >
              <code>
                {code === null
                  ? note
                  : tokenizeSnippet(code).map((token, i) => (
                      <span key={i} className={`syntax-${token.kind}`}>
                        {token.text}
                      </span>
                    ))}
              </code>
            </pre>
          </div>
          <Disclosure className="requirements">
            <Button slot="trigger">
              <ChevronDown size={12} aria-hidden="true" />
              Requirements
            </Button>
            <DisclosurePanel>
              <p className="code-note">
                {method === "archive" && hasArchive
                  ? "Enable the corresponding ELPA archive in Emacs before installing."
                  : format === "leaf"
                    ? "Requires leaf with :vc support and Emacs 29+."
                    : "Requires use-package with :vc support (included in Emacs 30+)."}{" "}
                See the upstream README for configuration.
              </p>
            </DisclosurePanel>
          </Disclosure>
        </div>
        {checks && <PackageChecks packages={packages} report={checks} />}
      </DisclosurePanel>
    </Disclosure>
  )
}
function App() {
  const [checks, setChecks] = useState<Checks | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    fetch("/checks.json", { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("Checks unavailable")
        return response.json()
      })
      .then((value: unknown) => {
        if (!controller.signal.aborted) setChecks(checksSchema.parse(value))
      })
      .catch(() => {
        /* Optional cached results must not interrupt search. */
      })
    return () => controller.abort()
  }, [])
  const [entries, setEntries] = useState<Entry[]>([]),
    [date, setDate] = useState(""),
    [loading, setLoading] = useState(true),
    [loadError, setLoadError] = useState(false),
    [reload, setReload] = useState(0)
  const [query, setQuery] = useState(() => readSearchState(new URL(location.href)).query)
  const [sort, setSort] = useState(() => readSearchState(new URL(location.href)).sort),
    [limit, setLimit] = useState(30),
    [mobileFilters, setMobileFilters] = useState(false),
    [openIds, setOpenIds] = useState(new Set<number>())
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadError(false)
    fetch("/catalog.json", { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("Could not load the package catalog.")
        return response.json()
      })
      .then((value: unknown) => {
        if (controller.signal.aborted) return
        const catalog = catalogSchema.parse(value)
        setEntries(catalog.entries)
        setDate(catalog.generatedAt)
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadError(true)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [reload])
  useEffect(() => {
    if (location.pathname.replace(/\/$/, "") !== "/about") {
      const url = writeSearchState(new URL(location.href), { query, sort })
      if (url.href !== location.href) history.replaceState(history.state, "", url)
    }
    setLimit(30)
  }, [query, sort])
  useEffect(() => {
    const pop = () => {
      const state = readSearchState(new URL(location.href))
      setQuery(state.query)
      setSort(state.sort)
    }
    addEventListener("popstate", pop)
    return () => removeEventListener("popstate", pop)
  }, [])
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        !mobileFilters &&
        !event.defaultPrevented &&
        !event.isComposing &&
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "k" &&
        input.current
      ) {
        event.preventDefault()
        input.current.focus()
        input.current.select()
      }
    }
    addEventListener("keydown", key)
    return () => removeEventListener("keydown", key)
  }, [mobileFilters])
  const state = useMemo(() => {
    try {
      const filters = parseQuery(query)
      return { filters, results: searchEntries(entries, filters, sort), error: "" }
    } catch (error) {
      return {
        filters: [],
        results: [],
        error: error instanceof Error ? error.message : "Invalid query",
      }
    }
  }, [entries, query, sort])
  const values = (key: string) =>
    state.filters
      .filter((filter) => filter.key === key && !filter.exclude)
      .map((filter) => filter.value)
  const topics = values("topic").map(normalizeTopic),
    licenses = values("license"),
    pushed = values("pushed")
  const categories = deriveCategories(entries, values("topic"))
  const prefix = useMemo(() => checkPrefix(entries, state.filters), [entries, state.filters])
  const sources = values("source")
  const sourceOptions = useMemo(() => {
    const present = new Set(entries.flatMap((entry) => entry.sources ?? []))
    return sourceSchema.options.filter((source) => present.has(source))
  }, [entries])
  function qualify(key: string, value: string, append = false, exclude = false) {
    try {
      setQuery(setQualifier(query, key, value, append, exclude))
    } catch {
      input.current?.focus()
    }
  }
  const licenseOptions = useMemo(
    () =>
      [
        ...new Set(
          entries
            .map((entry) => entry.license)
            .filter((value): value is string => Boolean(value) && value !== "NOASSERTION"),
        ),
      ]
        .sort(
          (a, b) =>
            entries.filter((e) => e.license === b).length -
            entries.filter((e) => e.license === a).length,
        )
        .slice(0, 5),
    [entries],
  )
  const filters = (
    <div className="sidebar-content">
      <fieldset className="group">
        <legend>Category</legend>
        {categories.map((category) => (
          <ToggleButton
            key={category.label}
            className="category"
            data-category={category.label}
            isSelected={category.topic ? topics.includes(category.topic) : !topics.length}
            onPress={() => qualify("topic", category.topic)}
          >
            {category.label}
            <span>{category.count}</span>
          </ToggleButton>
        ))}
      </fieldset>
      <CheckboxGroup
        className="group"
        name="source"
        value={sources}
        onChange={(values) => {
          try {
            setQuery(setSelectedQualifiers(query, "source", values))
          } catch {
            input.current?.focus()
          }
        }}
      >
        <Label>Source</Label>
        {sourceOptions.map((source) => (
          <Checkbox key={source} className="check" value={source}>
            <span className="checkbox-mark" />
            {sourceLabels[source]}
          </Checkbox>
        ))}
      </CheckboxGroup>
      <CheckboxGroup
        className="group license-group"
        name="license"
        value={licenses}
        onChange={(values) => {
          try {
            setQuery(setSelectedQualifiers(query, "license", values))
          } catch {
            input.current?.focus()
          }
        }}
      >
        <Label>License</Label>
        {[...new Set([...licenseOptions.map((license) => license.toLowerCase()), ...licenses])].map(
          (license) => (
            <Checkbox key={license} className="check" value={license}>
              <span className="checkbox-mark" />
              {licenseOptions.find((option) => option.toLowerCase() === license) ?? license}
            </Checkbox>
          ),
        )}
      </CheckboxGroup>
      <fieldset className="group">
        <legend>Activity</legend>
        {(() => {
          const yearAgo = oneYearAgoDate()
          return (
            <Checkbox
              className="check"
              name="pushed"
              isSelected={pushed.includes(`>=${yearAgo}`)}
              isIndeterminate={pushed.length > 0 && !pushed.includes(`>=${yearAgo}`)}
              onChange={(checked) => qualify("pushed", checked ? `>=${oneYearAgoDate()}` : "")}
            >
              <span className="checkbox-mark" />
              Updated in the last year
            </Checkbox>
          )
        })()}
        <Checkbox
          className="check"
          name="archived"
          isSelected={
            !state.filters.some(
              ({ key, value, exclude }) =>
                key === "archived" && value === (exclude ? "true" : "false"),
            )
          }
          onChange={(checked) => qualify("archived", checked ? "" : "true", false, !checked)}
        >
          <span className="checkbox-mark" />
          Include archived
        </Checkbox>
      </fieldset>
      <Button className="clear" onPress={() => setQuery("")}>
        Clear all filters
      </Button>
    </div>
  )
  return (
    <>
      <header>
        <div className="header-inner">
          <div className="brand-group">
            <Link className="brand" href="/" aria-label="Elispore home">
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
            <span>{entries.length.toLocaleString("en")} packages</span>
            <span>
              {date
                ? `Refreshed ${new Date(date).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" })}`
                : "Loading catalog…"}
            </span>
          </div>
          <Link
            className="add-recipe"
            href="/about/"
            aria-current={window.location.pathname === "/about/" ? "page" : undefined}
          >
            Add recipe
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
      {window.location.pathname.replace(/\/$/, "") === "/about" ? (
        <About checks={checks} />
      ) : (
        <div className="layout">
          <aside aria-label="Package filters">{filters}</aside>
          <main>
            <h1 className="sr-only">Emacs packages</h1>
            <SearchField
              className="searchbox"
              aria-label="Search packages"
              value={query}
              onChange={setQuery}
              isInvalid={Boolean(state.error)}
            >
              <Search size={18} />
              <Input
                ref={input}
                id="query"
                type="search"
                aria-invalid={Boolean(state.error)}
                aria-describedby="query-status"
                placeholder="Search packages or user:minad topic:completion"
              />
              <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K"}</kbd>
            </SearchField>
            <p
              id="query-status"
              className={`query-status${state.error ? " query-error" : ""}`}
              role="status"
            >
              {state.error}
            </p>
            {!loading && !loadError && prefix && (
              <div className="prefix-status">
                <p role="status">
                  {prefix.packages.length
                    ? `“${prefix.prefix}” is in use.`
                    : `“${prefix.prefix}” is free in this catalog.`}
                </p>
                {prefix.packages.length > 0 && (
                  <Disclosure className="requirements">
                    <Button slot="trigger">
                      <ChevronDown size={12} aria-hidden="true" />
                      {prefix.packages.length === 1
                        ? "1 matching package"
                        : `${prefix.packages.length} matching packages`}
                    </Button>
                    <DisclosurePanel>
                      <ul>
                        {prefix.packages.map(({ name, sources }) => (
                          <li key={name}>
                            <strong>{name}</strong>:{" "}
                            {sources.map((source) => sourceLabels[source]).join(", ")}
                          </li>
                        ))}
                      </ul>
                    </DisclosurePanel>
                  </Disclosure>
                )}
              </div>
            )}
            <div className="toolbar">
              <h2>
                <span id="count" aria-live="polite">
                  {loading
                    ? "Loading…"
                    : `${state.results.length.toLocaleString("en")} ${state.results.length === 1 ? "package" : "packages"}`}
                </span>
              </h2>
              <DialogTrigger isOpen={mobileFilters} onOpenChange={setMobileFilters}>
                <Button className="mobile-filter" id="mobile-filter" aria-expanded={mobileFilters}>
                  <SlidersHorizontal size={14} aria-hidden="true" />
                  Filters
                </Button>
                <ModalOverlay className="filter-overlay" isDismissable>
                  <Modal className="filter-modal">
                    <Dialog className="filter-dialog" aria-label="Package filters">
                      {({ close }) => (
                        <>
                          <div className="sheet-heading">
                            <Heading slot="title">Filters</Heading>
                            <Button
                              className="icon-button"
                              aria-label="Close filters"
                              onPress={close}
                            >
                              <X size={20} aria-hidden="true" />
                            </Button>
                          </div>
                          <div className="sheet-content">{filters}</div>
                          <div className="sheet-footer">
                            <Button className="show-results" onPress={close}>
                              Show {state.results.length.toLocaleString("en")} packages
                            </Button>
                          </div>
                        </>
                      )}
                    </Dialog>
                  </Modal>
                </ModalOverlay>
              </DialogTrigger>
              <Select
                aria-label="Sort packages"
                name="sort"
                value={sort}
                onChange={(value) => {
                  if (isSortOrder(value)) setSort(value)
                }}
              >
                <Button id="sort" className="sort-trigger">
                  <SelectValue />
                  <ChevronDown size={14} aria-hidden="true" />
                </Button>
                <Popover className="sort-popover">
                  <ListBox className="sort-options">
                    <ListBoxItem id="stars">Most starred</ListBoxItem>
                    <ListBoxItem id="updated">Recently updated</ListBoxItem>
                    <ListBoxItem id="name">Name A–Z</ListBoxItem>
                  </ListBox>
                </Popover>
              </Select>
            </div>
            <div className="columns" aria-hidden="true">
              <span className="colname">Package</span>
              <span>Stars</span>
              <span className="date-head">Updated</span>
              <span />
            </div>
            <div className="results-card">
              {loading ? (
                <div className="loader" role="status">
                  <span className="sr-only">Loading the package catalog…</span>
                  {Array.from({ length: 6 }, (_, i) => (
                    <div className="skeleton-row" key={i} aria-hidden="true">
                      <span />
                      <div>
                        <i />
                        <i />
                      </div>
                    </div>
                  ))}
                </div>
              ) : loadError ? (
                <div className="result-error" role="alert">
                  <p>Could not load the package catalog.</p>
                  <Button className="clear" onPress={() => setReload(reload + 1)}>
                    Try again
                  </Button>
                </div>
              ) : (
                <>
                  <div id="results">
                    {state.results.slice(0, limit).map((entry) => (
                      <PackageRow
                        key={entry.id}
                        entry={entry}
                        checks={checks}
                        filters={state.filters}
                        opened={openIds.has(entry.id)}
                        onOpen={(open) =>
                          setOpenIds((current) => {
                            if (current.has(entry.id) === open) return current
                            const next = new Set(current)
                            if (open) next.add(entry.id)
                            else next.delete(entry.id)
                            return next
                          })
                        }
                        onOwner={(owner) => qualify("user", owner, true)}
                        onTopic={(topic) => qualify("topic", topic, true)}
                      />
                    ))}
                  </div>
                  {!state.results.length && !state.error && (
                    <div className="empty">
                      No packages match these filters.
                      <br />
                      <Button
                        className="clear"
                        style={{ marginTop: 14 }}
                        onPress={() => setQuery("")}
                      >
                        Clear filters
                      </Button>
                    </div>
                  )}
                  {state.results.length > limit && (
                    <Button className="more" onPress={() => setLimit(limit + 30)}>
                      Show more packages ↓
                    </Button>
                  )}
                </>
              )}
            </div>
          </main>
        </div>
      )}
      <Footer />
    </>
  )
}
const root = document.getElementById("root")
if (root) createRoot(root).render(<App />)
