import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from "react"
import { ChevronDown, Search, SlidersHorizontal } from "lucide-react"
import {
  Button,
  DialogTrigger,
  Disclosure,
  DisclosurePanel,
  Input,
  ListBox,
  ListBoxItem,
  Popover,
  SearchField,
  Select,
  SelectValue,
} from "react-aria-components"
import { AdSlot } from "./ad-slot"
import { parseSearchCatalogPayload, sourceLabels, type SearchEntry } from "./catalog-types"
import {
  countCatalogTopics,
  deriveCategories,
  deriveLicenseOptions,
  deriveSourceOptions,
} from "./categories"
import {
  parseChecksPayload,
  parseSearchChecksPayload,
  type ChecksState,
  type SearchChecks,
} from "./checks-data"
import { Header } from "./components/header"
import { PackageRow, preloadPackageDetails } from "./components/package-row"
import { SidebarFilters } from "./components/sidebar-filters"
import { Footer } from "./footer"
import { initialPageLimit, readInitialSnapshot } from "./initial-snapshot"
import { preloadable, whenIdle } from "./preloadable"
import {
  checkPrefix,
  highlightQuery,
  matchingPackage,
  parseQuery,
  searchEntries,
  setQualifier,
  setSelectedQualifiers,
} from "./query"
import { restoreQuerySelection, type QueryInputState } from "./query-input"
import { reuseChecks, reuseEntries } from "./reuse"
import { base, dataAssetUrl } from "./site"
import { defaultQuery, isSortOrder, readSearchState, writeSearchState } from "./search-state"
import { normalizeTopic } from "./topics"

const MobileFilterSheet = preloadable(() =>
  import("./components/mobile-filter-sheet").then((module) => module.MobileFilterSheet),
)
/** The width below which `style.css` shows the button of the mobile filters. */
const mobileLayout = "(max-width: 860px)"

type AboutProps = {
  checksState: ChecksState
  onRetryChecks?: () => void
}

const LazyAbout = lazy(() => import("./about").then((module) => ({ default: module.About })))

export function App({
  aboutComponent,
  queryInput = null,
}: {
  aboutComponent?: ComponentType<AboutProps>
  /** The prerendered search input that the first render replaces. */
  queryInput?: QueryInputState | null
} = {}) {
  const isAboutPage = window.location.pathname.replace(/\/$/, "") === `${base}about`
  return isAboutPage ? (
    <AboutPage aboutComponent={aboutComponent ?? LazyAbout} />
  ) : (
    <SearchPage queryInput={queryInput} />
  )
}

function useChecks<T extends SearchChecks>(url: string, parse: (value: unknown) => T) {
  const [state, setState] = useState<ChecksState<T>>({ status: "loading" })
  const [reload, setReload] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setState({ status: "loading" })
    fetch(url, {
      signal: controller.signal,
      ...(reload > 0 ? { cache: "reload" } : {}),
    })
      .then((response) => {
        if (!response.ok) throw new Error("Checks unavailable")
        return response.json()
      })
      .then((value: unknown) => {
        if (!controller.signal.aborted) setState({ status: "ready", data: parse(value) })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "error" })
      })
    return () => controller.abort()
  }, [url, parse, reload])
  const retry = useCallback(() => setReload((current) => current + 1), [])
  return [state, retry] as const
}

function AboutPage({ aboutComponent: About }: { aboutComponent: ComponentType<AboutProps> }) {
  const [checksState, retryChecks] = useChecks(`${base}checks.json`, parseChecksPayload)
  return (
    <>
      <Header packageCount={0} refreshedDate="" page="about" />
      <Suspense fallback={<main className="about-page" />}>
        <About checksState={checksState} onRetryChecks={retryChecks} />
      </Suspense>
      <AdSlot />
      <Footer />
    </>
  )
}

function SearchPage({ queryInput }: { queryInput: QueryInputState | null }) {
  const [catalogSearchUrl] = useState(() => dataAssetUrl("catalog-search"))
  const [checksSearchUrl] = useState(() => dataAssetUrl("checks-search"))
  const [initialSnapshot] = useState(readInitialSnapshot)
  const parseSearchChecks = useCallback(
    (value: unknown) => reuseChecks(initialSnapshot?.checks, parseSearchChecksPayload(value)),
    [initialSnapshot],
  )
  const [checksState] = useChecks(checksSearchUrl, parseSearchChecks)
  const [entries, setEntries] = useState<SearchEntry[]>([]),
    [date, setDate] = useState(""),
    [loading, setLoading] = useState(true),
    [loadError, setLoadError] = useState(false),
    [reload, setReload] = useState(0)
  const [query, setQuery] = useState(
    () => queryInput?.text ?? readSearchState(new URL(location.href)).query,
  )
  const [sort, setSort] = useState(() => readSearchState(new URL(location.href)).sort),
    [openNames, setOpenNames] = useState(() => readSearchState(new URL(location.href)).open),
    [limit, setLimit] = useState(initialPageLimit),
    [mobileFilters, setMobileFilters] = useState(false),
    [mobileSheetLoaded, setMobileSheetLoaded] = useState(false)
  const usingInitialCatalog =
    loading &&
    !loadError &&
    initialSnapshot !== null &&
    query === defaultQuery &&
    sort === "stars" &&
    limit <= initialSnapshot.entries.length &&
    openNames.every((name) =>
      initialSnapshot.entries.some((entry) => entry.name.toLowerCase() === name.toLowerCase()),
    )
  const effectiveChecks =
    checksState.status === "ready"
      ? checksState.data
      : checksState.status === "loading" && initialSnapshot !== null
        ? initialSnapshot.checks
        : null
  const input = useRef<HTMLInputElement>(null)
  const highlight = useRef<HTMLDivElement>(null)
  const mobileEditQueryButton = useRef<HTMLButtonElement>(null)
  const pendingScrollOpen = useRef(openNames.length > 0)

  function syncQueryScroll() {
    if (input.current && highlight.current) {
      highlight.current.scrollLeft = input.current.scrollLeft
    }
  }

  useLayoutEffect(() => {
    if (queryInput && input.current) restoreQuerySelection(input.current, queryInput)
    syncQueryScroll()
  }, [queryInput])

  useEffect(() => {
    syncQueryScroll()
  }, [query])

  useEffect(() => whenIdle(preloadPackageDetails), [])

  useEffect(() => {
    const narrow = matchMedia(mobileLayout)
    let cancel = () => {}
    const preload = () => {
      cancel()
      if (narrow.matches) cancel = whenIdle(MobileFilterSheet.preload)
    }
    preload()
    narrow.addEventListener("change", preload)
    return () => {
      cancel()
      narrow.removeEventListener("change", preload)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadError(false)
    fetch(catalogSearchUrl, {
      signal: controller.signal,
      ...(reload > 0 ? { cache: "reload" } : {}),
    })
      .then((response) => {
        if (!response.ok) throw new Error("Could not load the package catalog.")
        return response.json()
      })
      .then((value: unknown) => {
        if (controller.signal.aborted) return
        const catalog = parseSearchCatalogPayload(value)
        setEntries(reuseEntries(initialSnapshot?.entries ?? [], catalog.entries))
        setDate(catalog.generatedAt)
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadError(true)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [catalogSearchUrl, initialSnapshot, reload])

  useEffect(() => {
    setLimit(initialPageLimit)
  }, [query, sort])

  useEffect(() => {
    const url = writeSearchState(new URL(location.href), { query, sort, open: openNames })
    const target = url.pathname + url.search + url.hash
    if (target === location.pathname + location.search + location.hash) return
    try {
      history.replaceState(history.state, "", target)
    } catch {
      // Browsers limit the rate of history updates. The next change writes the whole state again.
    }
  }, [query, sort, openNames])

  useEffect(() => {
    const pop = () => {
      const state = readSearchState(new URL(location.href))
      setQuery(state.query)
      setSort(state.sort)
      setOpenNames(state.open)
      pendingScrollOpen.current = state.open.length > 0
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

  const parsed = useMemo(() => {
    try {
      return { filters: parseQuery(query), error: "" }
    } catch (error) {
      return {
        filters: [],
        error: error instanceof Error ? error.message : "Invalid query",
      }
    }
  }, [query])

  const deferredQuery = useDeferredValue(query)
  const deferredSort = useDeferredValue(sort)

  const state = useMemo(() => {
    try {
      const filters = parseQuery(deferredQuery)
      return { filters, results: searchEntries(entries, filters, deferredSort), error: "" }
    } catch (error) {
      return {
        filters: [],
        results: [],
        error: error instanceof Error ? error.message : "Invalid query",
      }
    }
  }, [entries, deferredQuery, deferredSort])

  const rawTopicsKey = parsed.filters
    .filter((filter) => filter.key === "topic")
    .map((filter) => filter.value)
    .join("\0")
  const rawTopics = useMemo(() => (rawTopicsKey ? rawTopicsKey.split("\0") : []), [rawTopicsKey])
  const topics = useMemo(() => rawTopics.map(normalizeTopic), [rawTopics])
  const licensesKey = parsed.filters
    .filter((filter) => filter.key === "license")
    .map((filter) => filter.value)
    .join("\0")
  const licenses = useMemo(() => (licensesKey ? licensesKey.split("\0") : []), [licensesKey])
  const pushedKey = parsed.filters
    .filter((filter) => filter.key === "pushed")
    .map((filter) => filter.value)
    .join("\0")
  const pushed = useMemo(() => (pushedKey ? pushedKey.split("\0") : []), [pushedKey])
  const sourcesKey = parsed.filters
    .filter((filter) => filter.key === "source")
    .map((filter) => filter.value)
    .join("\0")
  const sources = useMemo(() => (sourcesKey ? sourcesKey.split("\0") : []), [sourcesKey])
  const querySegments = useMemo(() => highlightQuery(query), [query])

  const topicCounts = useMemo(() => countCatalogTopics(entries), [entries])
  const categories = useMemo(
    () => deriveCategories(entries, rawTopics, topicCounts),
    [entries, rawTopics, topicCounts],
  )
  const prefix = useMemo(() => checkPrefix(entries, state.filters), [entries, state.filters])
  const sourceOptions = useMemo(() => deriveSourceOptions(entries), [entries])
  const licenseOptions = useMemo(() => deriveLicenseOptions(entries), [entries])

  const includeArchived = !parsed.filters.some(
    ({ key, value }) => key === "archived" && value === "false",
  )
  const includeForks = !parsed.filters.some(({ key, value }) => key === "fork" && value === "false")

  const mobileFiltersRef = useRef(mobileFilters)
  mobileFiltersRef.current = mobileFilters

  const handleQueryEditFailure = useCallback(() => {
    if (mobileFiltersRef.current && mobileEditQueryButton.current) {
      mobileEditQueryButton.current.scrollIntoView({ block: "nearest" })
      mobileEditQueryButton.current.focus()
    } else {
      input.current?.focus()
    }
  }, [])

  const qualify = useCallback(
    (key: string, value: string, append = false) => {
      setQuery((current) => {
        try {
          return setQualifier(current, key, value, append)
        } catch {
          handleQueryEditFailure()
          return current
        }
      })
    },
    [handleQueryEditFailure],
  )

  const updateSelectedQualifiers = useCallback(
    (key: string, values: string[]) => {
      setQuery((current) => {
        try {
          return setSelectedQualifiers(current, key, values)
        } catch {
          handleQueryEditFailure()
          return current
        }
      })
    },
    [handleQueryEditFailure],
  )

  const clearQuery = useCallback(() => setQuery(""), [])
  const focusQuery = useCallback(() => {
    requestAnimationFrame(() => input.current?.focus())
  }, [])
  const handleOwner = useCallback((owner: string) => qualify("user", owner, true), [qualify])
  const handleTopic = useCallback((topic: string) => qualify("topic", topic, true), [qualify])
  const toggleOpen = useCallback((name: string, open: boolean) => {
    setOpenNames((current) => {
      const target = name.toLowerCase()
      const exists = current.some((existing) => existing.toLowerCase() === target)
      if (exists === open) return current
      return open
        ? [...current, name]
        : current.filter((existing) => existing.toLowerCase() !== target)
    })
  }, [])

  const pendingSnapshot = entries.length === 0 ? initialSnapshot : null
  const filters = (
    <SidebarFilters
      categories={pendingSnapshot?.categories ?? categories}
      topics={topics}
      sources={sources}
      sourceOptions={pendingSnapshot?.sourceOptions ?? sourceOptions}
      licenses={licenses}
      licenseOptions={pendingSnapshot?.licenseOptions ?? licenseOptions}
      pushed={pushed}
      includeArchived={includeArchived}
      includeForks={includeForks}
      hasQuery={query !== ""}
      onQualify={qualify}
      onSetSelectedQualifiers={updateSelectedQualifiers}
      onClearAll={clearQuery}
    />
  )

  const openSet = useMemo(() => new Set(openNames.map((name) => name.toLowerCase())), [openNames])

  const displayedLimit = useMemo(() => {
    if (openSet.size === 0) return limit
    let required = limit
    for (let i = limit; i < state.results.length; i++) {
      if (openSet.has(state.results[i]!.name.toLowerCase())) required = i + 1
    }
    return required
  }, [limit, openSet, state.results])

  useEffect(() => {
    if (loading || !pendingScrollOpen.current) return
    pendingScrollOpen.current = false
    const first = openNames[0]?.toLowerCase()
    if (!first) return
    for (const row of document.querySelectorAll<HTMLElement>(".package")) {
      if (row.dataset.name?.toLowerCase() === first) {
        row.scrollIntoView({ block: "nearest" })
        break
      }
    }
  }, [loading, openNames, state.results])

  const displayedEntries = usingInitialCatalog
    ? initialSnapshot.entries
    : state.results.slice(0, displayedLimit)
  const totalResultCount = usingInitialCatalog
    ? initialSnapshot.defaultResultCount
    : state.results.length

  return (
    <>
      <Header
        packageCount={pendingSnapshot?.totalEntries ?? entries.length}
        refreshedDate={pendingSnapshot?.generatedAt ?? date}
        page="search"
      />
      <div className="layout">
        <aside aria-label="Package filters">{filters}</aside>
        <main>
          <h1 className="sr-only">Emacs packages</h1>
          <SearchField
            className="searchbox"
            aria-label="Search packages"
            value={query}
            onChange={setQuery}
            isInvalid={Boolean(parsed.error)}
          >
            <Search size={18} />
            <div className="query-field">
              <div ref={highlight} className="query-highlight" aria-hidden="true">
                {querySegments.map((segment, index) =>
                  segment.kind === "value" ? (
                    <span key={index} className="query-token-value">
                      {segment.text}
                    </span>
                  ) : (
                    <span key={index}>{segment.text}</span>
                  ),
                )}
                {"\u200b"}
              </div>
              <Input
                ref={input}
                id="query"
                type="search"
                aria-invalid={Boolean(parsed.error)}
                aria-describedby="query-status"
                placeholder="Search packages or user:minad topic:completion"
                onScroll={syncQueryScroll}
                onInput={syncQueryScroll}
                onSelect={syncQueryScroll}
                onKeyUp={syncQueryScroll}
              />
            </div>
            <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K"}</kbd>
          </SearchField>
          <p
            id="query-status"
            className={`query-status${parsed.error ? " query-error" : ""}`}
            role={parsed.error ? "alert" : "status"}
          >
            {parsed.error}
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
                      {prefix.packages.map(({ name, sources: pkgSources }) => (
                        <li key={name}>
                          <strong>{name}</strong>:{" "}
                          {pkgSources.map((source) => sourceLabels[source]).join(", ")}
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
                {loading && !usingInitialCatalog
                  ? "Loading…"
                  : `${totalResultCount.toLocaleString("en")} ${totalResultCount === 1 ? "package" : "packages"}`}
              </span>
            </h2>
            <DialogTrigger
              isOpen={mobileFilters}
              onOpenChange={(open) => {
                setMobileFilters(open)
                if (open) setMobileSheetLoaded(true)
              }}
            >
              <Button
                className="mobile-filter"
                id="mobile-filter"
                aria-expanded={mobileFilters}
                onPointerEnter={MobileFilterSheet.preload}
                onTouchStart={MobileFilterSheet.preload}
                onFocus={MobileFilterSheet.preload}
              >
                <SlidersHorizontal size={14} aria-hidden="true" />
                Filters
              </Button>
              {(mobileFilters || mobileSheetLoaded) && (
                <MobileFilterSheet
                  error={parsed.error}
                  resultCount={totalResultCount}
                  editQueryRef={mobileEditQueryButton}
                  onEditQuery={focusQuery}
                  onClearAll={clearQuery}
                >
                  {filters}
                </MobileFilterSheet>
              )}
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
            {loading && !usingInitialCatalog ? (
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
                  {displayedEntries.map((entry) => (
                    <PackageRow
                      key={entry.name}
                      entry={entry}
                      checks={effectiveChecks}
                      preferredPackage={matchingPackage(entry, state.filters)}
                      opened={openSet.has(entry.name.toLowerCase())}
                      onToggleOpen={toggleOpen}
                      onOwner={handleOwner}
                      onTopic={handleTopic}
                    />
                  ))}
                </div>
                {!totalResultCount && !state.error && (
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
                {totalResultCount > displayedEntries.length && (
                  <Button className="more" onPress={() => setLimit(displayedLimit + 30)}>
                    Show more packages ({displayedEntries.length.toLocaleString("en")} of{" "}
                    {totalResultCount.toLocaleString("en")}) ↓
                  </Button>
                )}
              </>
            )}
          </div>
        </main>
      </div>
      <AdSlot />
      <Footer />
    </>
  )
}
