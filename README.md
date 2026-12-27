<p align="center"><img src="docs/assets/banner.png" alt="elispore: search Emacs packages across MELPA, GNU ELPA, NonGNU ELPA, and GitHub" width="880"></p>
<p align="center"><strong>Search Emacs packages across MELPA, GNU ELPA, NonGNU ELPA, and GitHub</strong></p>
<p align="center">
  <a href="https://github.com/conao3/ts-elispore/actions/workflows/ci.yml"><img src="https://github.com/conao3/ts-elispore/actions/workflows/ci.yml/badge.svg?branch=master" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/conao3/ts-elispore" alt="License: Apache-2.0"></a>
  <a href="flake.nix"><img src="https://img.shields.io/badge/Node.js-26-blue" alt="Node.js 26"></a>
  <a href="https://github.com/conao3/ts-elispore/stargazers"><img src="https://img.shields.io/github/stars/conao3/ts-elispore?style=flat" alt="GitHub stars"></a>
</p>
<p align="center"><a href="https://elispore.conao3.com">Site</a> | <a href="#search">Search</a> | <a href="#installation-examples">Installation examples</a> | <a href="#development">Development</a> | <a href="#catalog">Catalog</a> | <a href="#deployment">Deployment</a> | <a href="#license">License</a></p>

# elispore

Emacs Lisp shares one global symbol namespace, so authors must manually check MELPA, GNU ELPA, NonGNU ELPA, and GitHub for prefix collisions and packaging rule violations before publishing. [elispore.conao3.com](https://elispore.conao3.com) indexes all four sources and runs Lean-specified MELPA, manual, and melpazoid checks automatically.

Query a prefix in the web UI or run the standalone checker in one command:

```sh
open "https://elispore.conao3.com/?q=leaf"
nix run .#checker -- --source melpa --only leaf --output /tmp/checks.json
```

```text
Before: manual grep across 3 archives + GitHub, plus ad-hoc byte-compile / melpazoid setup
After:  Packages: 1; checked: 1; errors: 0 (19/19 required checks pass, instant :vc snippet)
```

The name `elispore` combines `elisp` and `explore`. [About Elispore](https://elispore.conao3.com/about/) explains catalog inclusion and why the site was built.

![Package list with the search box and sidebar filters](images/search.png)

_Light theme with fictional sample data._

## Search

![Search for fern in the completion category, with the name check listing three matching packages](images/query.png)

_Light theme with fictional sample data._

Search package names and repository metadata, or use qualifiers like `source:gnu-elpa`, `user:minad`, `topic:completion`, `license:gpl-3.0`, `pushed:>=2026-01-01`, `stars:>=1000`, and `language:"Emacs Lisp"`. Sidebar selections appear directly in the query. Enter one name to check exact names and hyphen-prefixed names across the whole catalog, independently of result filters. “Free in this catalog” is not a guarantee outside the indexed sources.

Use `package:annotation` to match an exact package name, including packages that live in a differently named repository. An expanded result uses the named package for its installation example. Date and star ranges such as `pushed:2026-01-01..2026-01-31` and `stars:100..500` include both endpoints; use comparison operators only with single values.

A leading hyphen excludes a qualifier, a word or a quoted phrase: `-topic:theme`, `-helm`, `-"major mode"`. A pasted GitHub repository URL such as `https://github.com/minad/vertico` works as `repo:minad/vertico`. Any other `key:value` is reported as an unsupported filter, so quote text that contains a colon.

Copy the browser's URL to share the query and sort order together. The initial search, which hides archived packages and sorts by stars, has no parameters; `?q=` shows every package. Open rows and the snippet format are not part of the URL. Edits to the source and license checkboxes keep any exclusions you typed, such as `-source:melpa`.

Click an owner to add a user filter, or a topic in an expanded row to add a topic filter. Select an `owner/repo` label to copy it without spaces. Rows expand in place and keep their geometry, and multiple rows can stay open for comparison.

Categories show the ten most frequent informative catalog topics, plus any selected topic outside that list. Topic matching ignores case, drops a leading `emacs-` and a trailing plural `s`, folds theme variants such as `dark-theme` into `theme`, and maps `mode` and `major-mode` to `major-mode`. Category counts deduplicate aliases within each repository.

## Installation examples

![Expanded package row with metadata, links and a leaf installation example](images/installation.png)

_Light theme with fictional sample data._

Installation examples default to leaf. Switch to use-package from the code block toolbar. Git recipes use `:vc` with the upstream repository regardless of host; the example preserves the matching MELPA recipe’s branch and omits the Lisp directory if it was not verified. When no Git URL is available, the block explains why and copying is disabled. For GNU ELPA and NonGNU ELPA, switch to the ELPA example to use `:ensure t` with the configured archive. Leaf requires `:vc` support and Emacs 29+, and use-package `:vc` is included in Emacs 30+.

## Development

```sh
nix develop --command pnpm install --frozen-lockfile
nix develop --command pnpm exec vp run check
nix develop --command pnpm run build
nix build
nix run
```

`nix run` serves the built site at `http://127.0.0.1:4173`.

![Package checks comparing MELPA and GNU ELPA, with failing required checks and melpazoid advice](images/checks.png)

_Light theme with fictional sample data._

`nix develop --command pnpm run checks` refreshes cached package checks at `/checks.json` (add `--force` to recompute all); `nix run .#checker -- --help` exposes the standalone Rust checker. The rules come from MELPA's [CONTRIBUTING.org](https://github.com/melpa/melpa/blob/master/CONTRIBUTING.org), the [Emacs Lisp conventions](https://www.gnu.org/software/emacs/manual/html_node/elisp/Tips.html) and [melpazoid](https://github.com/riscy/melpazoid), and each rule cites its sources with a quote: required rules make up the score, and melpazoid's other findings are shown as advice (see `checker/README.md`).
The `Refresh metadata` workflow (`.github/workflows/refresh-metadata.yml`) updates checks for new and changed packages every Monday at 07:43 UTC and on manual dispatch with `checks: update`/`all`; the daily catalog refresh leaves them alone. The same runs check every quote against its pinned source with `make verify-sources`.

`docs/feature-map.md` lists the features with their state and the tests that cover them. Browser validation uses `nix develop .#browser --command node test/browser.mjs` on Linux. It creates an isolated Chromium profile and checks the built `dist/` files. Screenshots go to the ignored `.claude-dev/scratch/`.

### UI

Interactive UI uses Adobe's `react-aria-components`: SearchField, CheckboxGroup, Checkbox, Select/ListBox/Popover, Disclosure, ToggleButtonGroup, TooltipTrigger/Tooltip, Button, Link and DialogTrigger/Modal/Dialog. Components own keyboard navigation, ARIA state and focus handling. Tailwind CSS v4 is integrated through `@tailwindcss/vite`; custom CSS defines the warm palette with a coral accent and system light/dark themes. References: [React Aria](https://react-aria.adobe.com/), [Disclosure](https://react-aria.adobe.com/Disclosure), [Select](https://react-aria.adobe.com/Select).

The layout keeps search and results first:

- Search comes first.
- A sticky header shows catalog size, refresh date and the source link.
- Left filters sit beside one grouped result card with row dividers.
- Expanded rows add metadata, topic buttons and syntax-colored installation code without repeating the row title or description.
- Requirements appear on request.
- On mobile, Filters opens a modal sheet with a close control and a Show packages button.

Keep copy sparse; avoid promotional heroes, eyebrow labels and routine active-state badges.

## Catalog

`nix develop --command pnpm run catalog` uses authenticated GitHub CLI requests to refresh `public/catalog.json`. Discovery combines:

- up to 400 Emacs Lisp repositories with at least 20 stars, sorted by stars
- up to 200 repositories tagged `emacs-package`
- up to 200 Emacs Lisp repositories pushed within the past year (floored to the first day of that UTC month), sorted by update
- up to 100 repositories each tagged `emacs-packages`, `emacs-theme`, `emacs-mode`, `org-mode` or `melpa`
- every conao3 repository tagged `emacs-package`, regardless of stars

Search uses 100 results per page and excludes forks. IDs are deduplicated; batched GraphQL tree checks require an `.el` file at the root or directly inside `lisp/`. Exclusions remove flagged forks, `mirror`/`style-guide`/`styleguide` topics, common configuration distributions, `awesome-*` lists and repositories named `emacs` or `remacs`. When a repository holds a single library besides generated and test files, the catalog keeps its name as `packageName`, and installation examples use it instead of the repository name if no archive publishes the package. This is a bounded discovery heuristic, not an installation guarantee; upstream documentation determines compatibility.

The `Refresh metadata` workflow refreshes discovery and the three official archives daily, validates
and builds both sites, and commits the snapshots to `master`. When it pushes a commit, the same run
calls the `Deploy tools site` workflow on that commit, so the refreshed data reaches
`https://s.conao3.com/tools/elispore/` without a separate step; a run that changes no data deploys
nothing. Archive refresh needs no credentials:
it reads MELPA's public recipes and release JSON and GNU ELPA and NonGNU ELPA's `archive-contents`.
Only GitHub discovery and repository metadata use GitHub CLI credentials.

`examples/github-metadata.jsonl.gz` holds the stars, activity, topics, license and language of the
GitHub repositories that the archives name. The same command refreshes it with batched GraphQL
requests of 50 repositories. The workflow does so every Monday and on manual dispatch with
`checks: update`/`all`; its daily runs set `ELISPORE_GITHUB_METADATA=skip` to keep commits small.

The development server and production build combine those snapshots with the verified Lisp
directories of the recipes in `examples/melpa/`. The browser fetches the combined `/catalog.json`; the build writes
it to `dist/catalog.json` without changing the discovery snapshot. The merge needs no network or
GitHub credentials and can also be run directly:

```sh
nix develop --command node scripts/catalog-import.ts /path/to/catalog.json
```

Each GitHub repository ID appears once. GitHub discovery supplies repository metadata when a
repository is in both snapshots. Identically named packages in multiple archives share one entry and
retain their source memberships and versions. The combined entry preserves associated MELPA
recipes, and uses verified Lisp directories from `examples/melpa-lisp-dirs.json` when the recipe
still matches the staged version.

To refresh just the public archive snapshot (`examples/package-archives.jsonl.gz`, generated
from public metadata and readable with `gzip -dc`):

```sh
nix develop --command node scripts/package-archives.ts
```

When replacing the staged recipes, regenerate the Lisp directory snapshot with authenticated
GitHub CLI access, then commit it with the recipes:

```sh
nix develop --command node scripts/melpa-lisp-dirs.ts
```

The updater checks for each recipe's main Lisp file on its branch (or the default branch),
at the root, under `lisp/`, and in literal directories named by top-level source patterns.
An explicitly matched root file wins; otherwise recipe directories take priority over the
root and `lisp/` fallbacks.
The installation example omits the directory for root files or when it cannot identify a directory.

### Converting MELPA recipes

`examples/melpa/` holds the recipes whose Lisp directories were verified. The catalog uses a
directory only while the current recipe has the same repository, branch, commit and `:files`.
Conversion reads a MELPA checkout and needs no network. This example converts the first 20 recipes
of the checked-in revision into a separate directory:

```sh
git clone https://github.com/melpa/melpa.git ../melpa
git -C ../melpa checkout 8d525bf492f8ae18a3855775eb2e3c65e957ad10
nix develop --command node scripts/melpa.ts ../melpa/recipes .claude-dev/scratch/melpa-sample 0 20
nix develop --command pnpm exec vp fmt .claude-dev/scratch/melpa-sample
```

The last two arguments are zero-based start (inclusive) and end (exclusive) indexes into the
sorted recipe filenames, before filtering by fetcher; this revision has 6,351 recipes. Each
converted recipe writes only `<recipe-name>.json`: the package name, fetcher, upstream, optional
branch or commit, and the original `:files` list. A missing list means MELPA defaults; explicit
lists are not expanded or evaluated.

`github` recipes and `git` recipes with a GitHub remote are converted. Other sources are listed on
stderr, and a malformed recipe stops the run with a nonzero exit code. To update the recipes,
review the generated data, replace the tree in `examples/melpa/` and regenerate the Lisp directory
snapshot. The regular catalog refresh updates archive membership independently of these files.

### Explain installability

Run from the repository root with the checked-in archive snapshot.

```sh
pnpm run explain-installability magit
pnpm run explain-installability compat --emacs 28.2 --emacs 30.1 --bump 30.1
```

The JSON report defaults to Emacs 27.2, 28.2, 29.4 and 30.1. It checks transitive
`Package-Requires` against the highest numeric release of each name in the snapshot.
Ties use the first archive record. A cycle is satisfied when all its requirements
are met. Each blocked target includes one dependency path and the failing constraint.
Missing releases and unknown requirements block the check. Run
`node scripts/package-archives.ts` to refresh the snapshot from the archives.

Use `--builtins FILE` for libraries supplied by the target Emacs, for example
`{"28.2":{"json":"1.5","seq":"2.23"}}`. A sufficient bundled version satisfies
that dependency directly. By default only Emacs itself is supplied.
`--bump VERSION` adds an Emacs minimum to the named archive release. Compare
`installable` with `bump.installable` and inspect `bump.impacted` for downstream
packages that lose installability and the paths through which they depend on it.

### Scan local catalog sources

Install [elsmith](https://github.com/conao3/rust-elsmith) on PATH and unpack
package sources beneath a local directory using the catalog checker keys.
Examples include `sources/melpa/magit/`, `sources/gnu-elpa/compat/`,
`sources/nongnu-elpa/adoc-mode/` and `sources/github/OWNER/REPO/`.

```sh
pnpm run scan-elsmith sources quality.sarif
```

The scanner reads the merged catalog and runs `elsmith --output json check check-file`
on each local `.el` file with its package directory as the workspace root.
Each successful package produces one SARIF 2.1.0 run. Its properties contain the
package key, file count, warning and error counts and totals by rule. Locations
are relative to the source root. Top-level properties list missing directories and
package failures separately. Missing directories allow partial scans. A failed
package or zero successful scans sets exit status 1. Findings alone exit 0.

## Deployment

The tools site at `https://s.conao3.com/tools/elispore/` is served by Cloudflare Worker `elispore-tools` in `wrangler.tools.jsonc`. `pnpm run build:tools` builds it into `dist-tools/`: the same search plus a static page for each package that is both widely used and documented in its source.

The `Deploy tools site` workflow (`.github/workflows/deploy-tools.yml`) runs in the GitHub environment `production`, which allows only `master`. It checks, builds and pushes the target commit to the `deploy-tools` branch; Cloudflare Workers Builds watches it with root directory `/`, build command `pnpm run build:tools` and deploy command `npx wrangler deploy -c wrangler.tools.jsonc` without storing Cloudflare API tokens in GitHub Secrets. The `Refresh metadata` workflow calls it after each run that commits refreshed data; to deploy other changes on `master`, start it manually:

```sh
gh workflow run deploy-tools.yml -R conao3/ts-elispore --ref master
```

`pnpm run details` refreshes the package texts in `examples/package-details.jsonl.gz`. It downloads about 1,300 packages and takes about a minute.

Cloudflare Worker `elispore` serves `elispore.conao3.com` from `redirect/wrangler.jsonc`. `redirect/public/_redirects` returns permanent 301 redirects to `https://s.conao3.com/tools/elispore/` while preserving the path and query string. Workers Builds watches the `deploy` branch with root directory `/redirect`, empty build command and deploy command `npx wrangler deploy`; the `Deploy` workflow (`.github/workflows/deploy.yml`) pushes the target commit to that branch.

```sh
gh workflow run deploy.yml -R conao3/ts-elispore --ref master
```

### Local deployment

For a local deployment, set `CLOUDFLARE_API_TOKEN` to a token that can deploy Workers and run `nix develop --command pnpm run build:tools`, then `nix develop --command pnpm exec wrangler deploy -c wrangler.tools.jsonc`. Always pass `-c`: without it, Wrangler reads the root `wrangler.jsonc` and replaces the redirects on `elispore.conao3.com`. Add `--dry-run` to validate the deployment without publishing.

## License

Code: Apache-2.0. Repository metadata is attributed to its GitHub source. Refer to upstream repositories for package licenses.
