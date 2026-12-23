<p align="center"><img src="docs/assets/banner.png" alt="elispore: find Emacs packages hosted on GitHub" width="880"></p>
<p align="center"><strong>Find Emacs packages hosted on GitHub</strong></p>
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

The name `elispore` combines `elisp` and `explore`. [Add recipe / Why elispore](https://elispore.conao3.com/about/) explains catalog inclusion and why the site was built.

![Package list with the search box and sidebar filters](images/search.png)

_Light theme with fictional sample data._

## Search

![Search for fern in the completion category, with the name check listing three matching packages](images/query.png)

_Light theme with fictional sample data._

Search package names and repository metadata, or use qualifiers like `source:gnu-elpa`, `user:minad`, `topic:completion`, `license:gpl-3.0`, `pushed:>=2026-01-01`, `stars:>=1000`, and `language:"Emacs Lisp"`. Sidebar selections appear directly in the query. Enter one name to check exact names and hyphen-prefixed names across the whole catalog, independently of result filters. “Free in this catalog” is not a guarantee outside the indexed sources.

Use `package:annotation` to match an exact package name, including packages that live in a differently named repository. An expanded result uses the named package for its installation example. Date and star ranges such as `pushed:2026-01-01..2026-01-31` and `stars:100..500` include both endpoints; use comparison operators only with single values.

Copy the browser's URL to share the query and sort order together. Edits to the source and license checkboxes keep any exclusions you typed, such as `-source:melpa`.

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
The `Refresh metadata` workflow (`.github/workflows/refresh-metadata.yml`) updates checks for new and changed packages every Monday at 07:43 UTC and on manual dispatch with `checks: update`/`all`; the daily catalog refresh leaves them alone.

Browser validation uses `nix develop .#browser --command node test/browser.mjs` on Linux. It creates an isolated Chromium profile and checks the built `dist/` files. Screenshots go to the ignored `.claude-dev/scratch/`.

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

Search uses 100 results per page and excludes forks. IDs are deduplicated; batched GraphQL tree checks require an `.el` file at the root or directly inside `lisp/`. Exclusions remove flagged forks, `mirror`/`style-guide`/`styleguide` topics, common configuration distributions, `awesome-*` lists and repositories named `emacs` or `remacs`. This is a bounded discovery heuristic, not an installation guarantee; upstream documentation determines compatibility.

The `Refresh metadata` workflow refreshes discovery and the three official archives daily, validates
and builds the site, and commits both snapshots to `master`. When it pushes a commit, the same run
calls the `Deploy` workflow on that commit, so the refreshed data reaches `elispore.conao3.com`
without a separate step; a run that changes no data deploys nothing. Archive refresh needs no credentials:
it reads MELPA's public recipes and release JSON and GNU ELPA and NonGNU ELPA's `archive-contents`.
Only GitHub discovery uses GitHub CLI credentials.

The development server and production build combine those snapshots with supplemental GitHub-backed
MELPA metadata in `examples/melpa/`. The browser fetches the combined `/catalog.json`; the build writes
it to `dist/catalog.json` without changing the discovery snapshot. The merge needs no network or
GitHub credentials and can also be run directly:

```sh
nix develop --command node scripts/catalog-import.ts /path/to/catalog.json
```

Each GitHub repository ID appears once. GitHub discovery supplies repository metadata when a
repository is in both inputs. Identically named packages in multiple archives share one entry and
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

Use an authenticated GitHub CLI and pin MELPA to the same commit for every shard. The checked-in
MELPA entries come from the revision below; this example reconverts its first 20 recipes into a
separate directory.

```sh
git clone https://github.com/melpa/melpa.git ../melpa
git -C ../melpa checkout 8d525bf492f8ae18a3855775eb2e3c65e957ad10
nix develop --command node scripts/melpa.ts ../melpa/recipes .claude-dev/scratch/melpa-sample 0 20
nix develop --command pnpm exec vp fmt .claude-dev/scratch/melpa-sample
```

The last two arguments are zero-based start (inclusive) and end (exclusive) indexes into the
sorted recipe filenames, before filtering by fetcher. To split the 6,351 recipes at this
revision, use disjoint ranges such as `[0, 250)`, `[250, 500)`, …, `[6250, 6351)`.
Give each worker a fresh output directory or use one shared directory with disjoint ranges;
each converted recipe writes only `<recipe-name>.json`. Watch the authenticated API rate limit if
workers share a token. Unsupported sources are listed on stderr; malformed recipes or GitHub API
errors stop the run at the named recipe with a nonzero exit code.

- `github` recipes and generic `git` recipes with a GitHub remote use GitHub's repository ID,
  canonical name, URL and other catalog metadata. GitLab, Codeberg, SourceHut, Mercurial and other
  non-GitHub sources do not need this GitHub enrichment; the public MELPA snapshot includes them.
- The extra `melpa` object keeps the package name, fetcher, upstream, optional branch or commit,
  and the original `:files` list. A missing list means MELPA defaults; explicit lists are not
  expanded or evaluated, and branch/commit selections do not change GitHub repository metadata.
- These are optional enrichment entries. To update them, review the generated data and replace
  the tree in `examples/melpa/` before rebuilding. The regular catalog refresh updates archive
  membership independently of these files.

## Deployment

Cloudflare Worker `elispore`, custom domain `elispore.conao3.com`, personal account `31d70a83a3750c0fd66140fe200f2f29`. Configuration is in `wrangler.jsonc`. Static assets are built into `dist/`, and Workers' static asset serving supplies the site and HTTP security headers.

The `Deploy` workflow (`.github/workflows/deploy.yml`) runs in the GitHub environment `production`, which allows only `master`. It checks, builds, and pushes the target commit to the `deploy` branch; Cloudflare Workers Builds monitors the `deploy` branch (`pnpm run build` and `npx wrangler deploy`, preview builds disabled) without storing Cloudflare API tokens in GitHub Secrets. The `Refresh metadata` workflow calls it after each run that commits refreshed data; to deploy other changes on `master`, start it manually:

```sh
gh workflow run deploy.yml -R conao3/ts-elispore --ref master
```

### The site below s.conao3.com

`pnpm run build:tools` builds a second site for `https://s.conao3.com/tools/elispore/` into `dist-tools/`: the same search plus a static page for each package that is both widely used and documented in its source. The Worker `elispore-tools` in `wrangler.tools.jsonc` serves it. The manual `Deploy tools site` workflow checks, builds and pushes `master` to the `deploy-tools` branch, which Workers Builds must watch with the build command `pnpm run build:tools` and the deploy command `npx wrangler deploy -c wrangler.tools.jsonc`.

`pnpm run details` refreshes the package texts in `examples/package-details.jsonl.gz`. It downloads about 1,300 packages and takes about a minute.

After the new address is live, deploying `redirect/wrangler.jsonc` replaces `elispore.conao3.com` with permanent redirects that keep the path and the query. The daily refresh deploys the root `wrangler.jsonc` to the same Worker, so disconnect its Workers Builds first.

### Local deployment

For a local deployment, provide `CLOUDFLARE_API_TOKEN` (from 1Password “Cloudflare API token (Workers deploy, conao3@gmail.com)”) and run `nix develop --command pnpm exec wrangler deploy`. `wrangler deploy --dry-run` validates the deployment without publishing.

## License

Code: Apache-2.0. Repository metadata is attributed to its GitHub source. Refer to upstream repositories for package licenses.
