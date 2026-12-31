import { useEffect, useMemo, useRef, useState } from "react"
import { ChevronDown, Search, SlidersHorizontal, X } from "lucide-react"
import {
  Button,
  Dialog,
  DialogTrigger,
  Disclosure,
  DisclosurePanel,
  Heading,
  Input,
  ListBox,
  ListBoxItem,
  Modal,
  ModalOverlay,
  Popover,
  SearchField,
  Select,
  SelectValue,
} from "react-aria-components"
import { About } from "./about"
import { AdSlot } from "./ad-slot"
import { catalogSchema, sourceLabels, sourceSchema, type Entry } from "./catalog"
import { countCatalogTopics, deriveCategories, deriveLicenseOptions } from "./categories"
import { checksSchema, type ChecksState } from "./checks"
import { Header } from "./components/header"
import { PackageRow } from "./components/package-row"
import { SidebarFilters } from "./components/sidebar-filters"
import { Footer } from "./footer"
import {
  checkPrefix,
  parseQuery,
  searchEntries,
  setQualifier,
  setSelectedQualifiers,
} from "./query"
import { base } from "./site"
import { isSortOrder, readSearchState, writeSearchState } from "./search-state"
import { normalizeTopic } from "./topics"

export function App() {
  const isAboutPage = window.location.pathname.replace(/\/$/, "") === `${base}about`
  const [checksState, setChecksState] = useState<ChecksState>({ status: "loading" })
  const [checksReload, setChecksReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setChecksState({ status: "loading" })
    fetch(`${base}checks.json`, {
      signal: controller.signal,
      ...(checksReload > 0 ? { cache: "reload" } : {}),
    })
      .then((response) => {
        if (!response.ok) throw new Error("Checks unavailable")
        return response.json()
      })
      .then((value: unknown) => {
        if (!controller.signal.aborted) {
          setChecksState({ status: "ready", data: checksSchema.parse(value) })
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setChecksState({ status: "error" })
        }
      })
    return () => controller.abort()
  }, [checksReload])

  const checks = checksState.status === "ready" ? checksState.data : null

  const [entries, setEntries] = useState<Entry[]>([]),
    [date, setDate] = useState(""),
    [loading, setLoading] = useState(!isAboutPage),
    [loadError, setLoadError] = useState(false),
    [reload, setReload] = useState(0)
  const [query, setQuery] = useState(() => readSearchState(new URL(location.href)).query)
  const [sort, setSort] = useState(() => readSearchState(new URL(location.href)).sort),
    [limit, setLimit] = useState(30),
    [mobileFilters, setMobileFilters] = useState(false),
    [openIds, setOpenIds] = useState(new Set<number>())
  const input = useRef<HTMLInputElement>(null)
  const mobileEditQueryButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (isAboutPage) return undefined
    const controller = new AbortController()
    setLoading(true)
    setLoadError(false)
    fetch(`${base}catalog.json`, {
      signal: controller.signal,
      ...(reload > 0 ? { cache: "reload" } : {}),
    })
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
  }, [isAboutPage, reload])

  useEffect(() => {
    if (!isAboutPage) {
      const url = writeSearchState(new URL(location.href), { query, sort })
      if (url.href !== location.href) history.replaceState(history.state, "", url)
    }
    setLimit(30)
  }, [isAboutPage, query, sort])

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

  const rawTopics = useMemo(
    () =>
      state.filters
        .filter((filter) => filter.key === "topic" && !filter.exclude)
        .map((filter) => filter.value),
    [state.filters],
  )
  const topics = useMemo(() => rawTopics.map(normalizeTopic), [rawTopics])
  const licenses = useMemo(
    () =>
      state.filters
        .filter((filter) => filter.key === "license" && !filter.exclude)
        .map((filter) => filter.value),
    [state.filters],
  )
  const pushed = useMemo(
    () =>
      state.filters
        .filter((filter) => filter.key === "pushed" && !filter.exclude)
        .map((filter) => filter.value),
    [state.filters],
  )
  const sources = useMemo(
    () =>
      state.filters
        .filter((filter) => filter.key === "source" && !filter.exclude)
        .map((filter) => filter.value),
    [state.filters],
  )

  const topicCounts = useMemo(() => countCatalogTopics(entries), [entries])
  const categories = useMemo(
    () => deriveCategories(entries, rawTopics, topicCounts),
    [entries, rawTopics, topicCounts],
  )
  const prefix = useMemo(() => checkPrefix(entries, state.filters), [entries, state.filters])
  const sourceOptions = useMemo(() => {
    const present = new Set(entries.flatMap((entry) => entry.sources ?? []))
    return sourceSchema.options.filter((source) => present.has(source))
  }, [entries])
  const licenseOptions = useMemo(() => deriveLicenseOptions(entries), [entries])

  const includeArchived = !state.filters.some(
    ({ key, value, exclude }) => key === "archived" && value === (exclude ? "true" : "false"),
  )
  const includeForks = !state.filters.some(
    ({ key, value, exclude }) => key === "fork" && value === (exclude ? "true" : "false"),
  )

  function handleQueryEditFailure() {
    if (mobileFilters && mobileEditQueryButton.current) {
      mobileEditQueryButton.current.scrollIntoView({ block: "nearest" })
      mobileEditQueryButton.current.focus()
    } else {
      input.current?.focus()
    }
  }

  function qualify(key: string, value: string, append = false, exclude = false) {
    try {
      setQuery(setQualifier(query, key, value, append, exclude))
    } catch {
      handleQueryEditFailure()
    }
  }

  function updateSelectedQualifiers(key: string, values: string[]) {
    try {
      setQuery(setSelectedQualifiers(query, key, values))
    } catch {
      handleQueryEditFailure()
    }
  }

  const filters = (
    <SidebarFilters
      categories={categories}
      topics={topics}
      sources={sources}
      sourceOptions={sourceOptions}
      licenses={licenses}
      licenseOptions={licenseOptions}
      pushed={pushed}
      includeArchived={includeArchived}
      includeForks={includeForks}
      query={query}
      onQualify={qualify}
      onSetSelectedQualifiers={updateSelectedQualifiers}
      onClearAll={() => setQuery("")}
    />
  )

  const shownCount = Math.min(limit, state.results.length)

  return (
    <>
      <Header
        packageCount={entries.length}
        refreshedDate={date}
        page={isAboutPage ? "about" : "search"}
      />
      {isAboutPage ? (
        <About
          checksState={checksState}
          onRetryChecks={() => setChecksReload((current) => current + 1)}
        />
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
              role={state.error ? "alert" : "status"}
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
                          <div className="sheet-content">
                            {state.error && (
                              <div className="sheet-error" role="alert">
                                <p>{state.error}</p>
                                <div className="sheet-error-actions">
                                  <Button
                                    ref={mobileEditQueryButton}
                                    className="clear edit-query-button"
                                    onPress={() => {
                                      close()
                                      requestAnimationFrame(() => input.current?.focus())
                                    }}
                                  >
                                    Edit search query
                                  </Button>
                                  <Button className="clear" onPress={() => setQuery("")}>
                                    Clear all filters
                                  </Button>
                                </div>
                              </div>
                            )}
                            {filters}
                          </div>
                          <div className="sheet-footer">
                            <Button
                              className="show-results"
                              onPress={() => {
                                close()
                                if (state.error) {
                                  requestAnimationFrame(() => input.current?.focus())
                                }
                              }}
                            >
                              {state.error
                                ? "Edit search query"
                                : `Show ${state.results.length.toLocaleString("en")} packages`}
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
                      Show more packages ({shownCount.toLocaleString("en")} of{" "}
                      {state.results.length.toLocaleString("en")}) ↓
                    </Button>
                  )}
                </>
              )}
            </div>
          </main>
        </div>
      )}
      <AdSlot />
      <Footer />
    </>
  )
}
