# Feature map

Each row names the state that drives a feature and the test that covers it. `browser` is
`test/browser.mjs`, which runs against the built `dist-tools/` at `/tools/elispore/`; other names
are files in `src/`.

## State

| State             | Lives in                                                                                                                                      | Changes when                                                       |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Query             | `q`, `src/search-state.ts`                                                                                                                    | Typing, sidebar filters, owner and topic buttons, Back             |
| Sort              | `sort`, `src/search-state.ts`                                                                                                                 | Sort menu, Back                                                    |
| Sidebar selection | Derived from the query                                                                                                                        | The query changes                                                  |
| Open rows         | Repeated `open=`, `src/search-state.ts`                                                                                                       | A row is toggled, Back                                             |
| Snippet format    | Memory                                                                                                                                        | leaf or use-package is chosen                                      |
| Result limit      | Memory, 30 at first; open rows after the limit also stay visible, `visibleResults` in `src/search-state.ts`                                   | Show more; resets when the query or sort changes                   |
| Catalog           | `data-elispore="catalog-search"` preload URL, search page only                                                                                | Page load, retry after an error                                    |
| Checks            | `data-elispore="checks-search"` preload URL on the search page; built into the `/about/` of the tools site, `/checks.json` on the default one | Page load, retry after an error                                    |
| Checked versions  | `elispore-checks-versions` meta URL, `src/check-versions.ts`                                                                                  | Pointing at a row, focusing it or opening it; again after an error |

The URL has neither `q` nor `sort` in the initial state (`archived:false fork:false`, sorted by stars).
`?q=` with no value means that every filter is cleared.

## Transitions

| From                | Action or event                                | To                                                                                     |
| ------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------- |
| Loading             | Tools site, default URL                        | Prerendered first 30 results, with their check scores                                  |
| Prerendered input   | Typing or focus before the page is interactive | The same text, focus and selection in the search field                                 |
| Loading             | Catalog arrives                                | Results for the query in the URL                                                       |
| Loading             | Catalog fails                                  | Error with a retry button                                                              |
| Results             | Query cannot be parsed                         | Error message for the query; a filter control returns the focus to it                  |
| Results             | Show more                                      | 30 more results, with each open row in its place once                                  |
| Package page        | Copy                                           | `Copied` and a status for screen readers for two seconds                               |
| Results             | Clear all filters                              | `?q=` and every package                                                                |
| Row closed          | Toggle                                         | Row open in place, with the other rows unchanged; its details are in a preloaded chunk |
| Checks loading      | Checks arrive                                  | Scores in the rows, without moving them                                                |
| Checks loading      | Checks fail                                    | Rows without scores; an error with a retry button on `/about/` of the default build    |
| Prerendered results | Catalog and checks arrive                      | The same rows, without rendering them again                                            |
| Open row            | Checked versions load or fail                  | Results with a note in place of the version                                            |
| Any                 | The browser refuses a history update           | The page keeps working; the next change writes the whole state to the URL              |
| Any                 | A component fails to render                    | Error page with a reload button                                                        |
| Mobile search page  | Filters                                        | Modal dialog; closing it returns to the results                                        |

## Coverage

| Feature                                                                   | Test                                                                                         |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Clean initial URL, cleared filters, shared query and sort, Back           | `browser`, `search-state.test.ts`                                                            |
| Qualifiers, ranges, pasted GitHub URLs, other URLs as text                | `query.test.ts`; pasted URLs also in `browser`                                               |
| License, source and topic filters by pointer and keyboard                 | `browser`, `categories.test.ts`, `topics.test.ts`                                            |
| Prefix check across the catalog                                           | `browser`, `query.test.ts`                                                                   |
| Row geometry, several open rows, chevron                                  | `browser`                                                                                    |
| Open rows after the result limit, Show more                               | `browser`, `search-state.test.ts`                                                            |
| Skip link as the first Tab stop of every page                             | `browser`, `scripts/check-tools-dist.mjs`                                                    |
| Repository name copy, owner filter, avatars                               | `browser`                                                                                    |
| Installation examples, copy, disabled copy                                | `browser`, `query.test.ts`, `package-archives.test.ts`                                       |
| Check scores, delayed and invalid checks                                  | `browser`, `checks.test.ts`, `package-checks.test.tsx`                                       |
| `/about/` with every rule and no JavaScript or JSON request, rule anchors | `browser`, `scripts/check-tools-dist.mjs`                                                    |
| `/about/` of the default build while the checks load or fail              | `package-checks.test.tsx`                                                                    |
| Search payloads, browser validation of the catalog and checks             | `payloads.test.ts`                                                                           |
| Immutable caching of the hashed payloads, low preload priority            | `browser`, `scripts/check-tools-dist.mjs`                                                    |
| Checked versions on demand, while loading and after a failure             | `browser`, `check-versions.test.ts`, `package-checks.test.tsx`                               |
| Rows that do not render again when the full data arrives                  | `browser`, `reuse.test.ts`                                                                   |
| Refused history updates, error page                                       | `browser`, `error-boundary.test.tsx`                                                         |
| Text contrast of both themes (WCAG AA)                                    | `contrast.test.ts`                                                                           |
| Text, focus and selection of the prerendered search input                 | `browser`, `query-input.test.ts`                                                             |
| Static `/about/` of the tools site                                        | `catalog.test.ts`, `scripts/check-tools-dist.mjs`                                            |
| Prerendered default results of the tools site                             | `browser`, `initial-snapshot.test.ts`, `scripts/check-tools-dist.mjs`                        |
| Copy buttons of the package pages, with a status and reset                | `browser`                                                                                    |
| Letter links of `/packages/`                                              | `browser`, `package-page.test.ts`, `scripts/check-tools-dist.mjs`                            |
| Sitemaps without modification dates                                       | `package-page.test.ts`, `scripts/check-tools-dist.mjs`                                       |
| Content-Security-Policy of the tools site                                 | `browser`, `scripts/check-tools-dist.mjs`                                                    |
| Number of packages on the button of the mobile filters                    | `browser`, `presentation.test.ts`                                                            |
| Mobile filter dialog, 390px layout, light and dark themes                 | `browser`                                                                                    |
| Header on one row at 375px, 360px and 320px on every kind of page         | `browser`                                                                                    |
| Catalog merge and snapshot refresh                                        | `catalog-import.test.ts`, `catalog-refresh.test.ts`, `github-metadata.test.ts`               |
| Package pages of the tools site                                           | `browser`, `package-page.test.ts`, `package-details.test.ts`, `scripts/check-tools-dist.mjs` |

## Catalog analysis

| Feature                                                                       | Implementation                                                     | Tests                                                        |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------ |
| Archive requirements, dependency paths and downstream impact by Emacs version | `scripts/package-archives.ts`, `scripts/explain-installability.ts` | `package-archives.test.ts`, `explain-installability.test.ts` |
| Catalog source keys, elsmith batch checks and per-package SARIF summaries     | `checks.ts`, `scripts/scan-elsmith.ts`                             | `checks.test.ts`, `scan-elsmith.test.ts`                     |
| Source files in UTF-8, ISO-2022, EUC, Shift_JIS and Latin encodings           | `checker/src/encoding.rs`                                          | unit tests there, `checker/tests/checker.rs`                 |
