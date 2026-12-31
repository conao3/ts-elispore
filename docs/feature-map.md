# Feature map

Each row names the state that drives a feature and the test that covers it. `browser` is
`test/browser.mjs`, which runs against the built `dist/`; other names are files in `src/`.

## State

| State             | Lives in                                 | Changes when                                           |
| ----------------- | ---------------------------------------- | ------------------------------------------------------ |
| Query             | `q`, `src/search-state.ts`               | Typing, sidebar filters, owner and topic buttons, Back |
| Sort              | `sort`, `src/search-state.ts`            | Sort menu, Back                                        |
| Sidebar selection | Derived from the query                   | The query changes                                      |
| Open rows         | `open`, `src/search-state.ts`            | A row is toggled, Back                                 |
| Snippet format    | Memory                                   | leaf or use-package is chosen                          |
| Result limit      | Memory, 30 at first                      | Show more; resets when the query or sort changes       |
| Catalog           | `/catalog-search.json`, search page only | Page load, retry after an error                        |
| Checks            | `/checks.json`                           | Page load, retry after an error                        |

The URL has neither `q` nor `sort` in the initial state (`archived:false fork:false`, sorted by stars).
`?q=` with no value means that every filter is cleared.

## Transitions

| From               | Action or event         | To                                                                    |
| ------------------ | ----------------------- | --------------------------------------------------------------------- |
| Loading            | Tools site, default URL | Prerendered first 30 results, with their check scores                 |
| Loading            | Catalog arrives         | Results for the query in the URL                                      |
| Loading            | Catalog fails           | Error with a retry button                                             |
| Results            | Query cannot be parsed  | Error message for the query; a filter control returns the focus to it |
| Results            | Clear all filters       | `?q=` and every package                                               |
| Row closed         | Toggle                  | Row open in place, with the other rows unchanged                      |
| Checks loading     | Checks arrive           | Scores in the rows, without moving them                               |
| Checks loading     | Checks fail             | Rows without scores; an error with a retry button on `/about/`        |
| Mobile search page | Filters                 | Modal dialog; closing it returns to the results                       |

## Coverage

| Feature                                                         | Test                                                                           |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Clean initial URL, cleared filters, shared query and sort, Back | `browser`, `search-state.test.ts`                                              |
| Qualifiers, ranges, pasted GitHub URLs                          | `query.test.ts`; pasted URL also in `browser`                                  |
| License, source and topic filters by pointer and keyboard       | `browser`, `categories.test.ts`, `topics.test.ts`                              |
| Prefix check across the catalog                                 | `browser`, `query.test.ts`                                                     |
| Row geometry, several open rows, chevron                        | `browser`                                                                      |
| Repository name copy, owner filter, avatars                     | `browser`                                                                      |
| Installation examples, copy, disabled copy                      | `browser`, `query.test.ts`, `package-archives.test.ts`                         |
| Check scores, delayed and invalid `/checks.json`                | `browser`, `checks.test.ts`, `package-checks.test.tsx`                         |
| `/about/` without a catalog request, rule anchors               | `browser`                                                                      |
| Search payload, browser validation of the catalog and checks    | `payloads.test.ts`                                                             |
| Prerendered default results of the tools site                   | `initial-snapshot.test.ts`, `scripts/check-tools-dist.mjs`                     |
| Mobile filter dialog, 390px layout, light and dark themes       | `browser`                                                                      |
| Catalog merge and snapshot refresh                              | `catalog-import.test.ts`, `catalog-refresh.test.ts`, `github-metadata.test.ts` |
| Package pages of the tools site                                 | `package-page.test.ts`, `scripts/check-tools-dist.mjs`                         |

## Catalog analysis

| Feature                                                                       | Implementation                                                     | Tests                                                        |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------ |
| Archive requirements, dependency paths and downstream impact by Emacs version | `scripts/package-archives.ts`, `scripts/explain-installability.ts` | `package-archives.test.ts`, `explain-installability.test.ts` |
| Catalog source keys, elsmith batch checks and per-package SARIF summaries     | `checks.ts`, `scripts/scan-elsmith.ts`                             | `checks.test.ts`, `scan-elsmith.test.ts`                     |
