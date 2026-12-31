# elispore Catalog and Deployment

Catalog schema, build pipeline, and deployment instructions. See [README.md](../README.md) for quick start.

## Catalog

`nix develop --command pnpm run catalog` uses authenticated GitHub CLI requests to refresh `public/catalog.json`. Discovery combines:

- up to 400 Emacs Lisp repositories with at least 20 stars, sorted by stars
- up to 200 repositories tagged `emacs-package`
- up to 200 Emacs Lisp repositories pushed within the past year (floored to the first day of that UTC month), sorted by update
- up to 100 repositories each tagged `emacs-packages`, `emacs-theme`, `emacs-mode`, `org-mode` or `melpa`
- every conao3 repository tagged `emacs-package`, regardless of stars

Search uses 100 results per page and excludes forks. IDs are deduplicated; batched GraphQL tree checks require a library at the root or directly inside `lisp/`: an `.el` file whose name does not start with a dot (`.dir-locals.el`) or end in `-pkg.el`, `-autoloads.el`, `-test.el` or `-tests.el`, and is not `test.el` or `tests.el`. Exclusions remove flagged forks, `mirror`/`style-guide`/`styleguide` topics, common configuration distributions, `awesome-*` lists and repositories named `emacs` or `remacs`. When a repository holds a single library, the catalog keeps its name as `packageName`, and installation examples use it instead of the repository name if no archive publishes the package. This is a bounded discovery heuristic, not an installation guarantee; upstream documentation determines compatibility.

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
The same Monday and manual runs refresh the package checks and the texts of the package pages.

The development server and production build combine those snapshots with the verified Lisp
directories of the recipes in `examples/melpa/`. The build writes the combined
catalog to `dist/catalog.json` for external readers, without changing the discovery snapshot. The
search page reads `dist/assets/catalog-search-<hash>.json` and `dist/assets/checks-search-<hash>.json`,
compact forms of the catalog and of `public/checks.json`, and requests the checked versions in
`dist/assets/checks-versions-<hash>.json` when a row is about to open. The files are named after the
first eight hex digits of their SHA-256 and cached as immutable. Their formats are internal to the
site and can change with any build. Entry names are unique in the catalog, and the build stops at a
duplicate. The merge needs no network or GitHub credentials and can also be run directly:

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

The tools site at `https://s.conao3.com/tools/elispore/` is served by Cloudflare Worker `elispore-tools` in `wrangler.tools.jsonc`. `pnpm run build:tools` builds it into `dist-tools/`: the same search plus a static page for each package that is both widely used and documented in its source. Its `_headers` file sends `Content-Security-Policy: base-uri 'self'; object-src 'none'; frame-ancestors 'none'`, which leaves the sources of scripts and frames open for AdSense and Cloudflare Insights. The sitemaps list addresses without `lastmod`.

The `Deploy tools site` workflow (`.github/workflows/deploy-tools.yml`) runs in the GitHub environment `production`, which allows only `master`. It checks, builds and pushes the target commit to the `deploy-tools` branch; Cloudflare Workers Builds watches it with root directory `/`, build command `pnpm run build:tools` and deploy command `npx wrangler deploy -c wrangler.tools.jsonc` without storing Cloudflare API tokens in GitHub Secrets. The `Refresh metadata` workflow calls it after each run that commits refreshed data; to deploy other changes on `master`, start it manually:

```sh
gh workflow run deploy-tools.yml -R conao3/ts-elispore --ref master
```

`nix develop --command pnpm run details` refreshes the package texts in `examples/package-details.jsonl.gz`. It downloads about 1,300 packages without credentials, reads them with the Rust checker of the Nix shell and takes about a minute. The `Refresh metadata` workflow runs it every Monday and on manual dispatch with `checks: update`/`all`, and commits the file with the other snapshots. A package whose source a run cannot read keeps its committed text.

Cloudflare Worker `elispore` serves `elispore.conao3.com` from `redirect/wrangler.jsonc`. `redirect/public/_redirects` returns permanent 301 redirects to `https://s.conao3.com/tools/elispore/` while preserving the path and query string. Workers Builds watches the `deploy` branch with root directory `/redirect`, empty build command and deploy command `npx wrangler deploy`; the `Deploy` workflow (`.github/workflows/deploy.yml`), started manually in the GitHub environment `production`, checks that `redirect/wrangler.jsonc` and `redirect/public/_redirects` exist and pushes the commit to that branch. It installs and builds nothing.

```sh
gh workflow run deploy.yml -R conao3/ts-elispore --ref master
```

### Local deployment

For a local deployment, set `CLOUDFLARE_API_TOKEN` to a token that can deploy Workers and run `nix develop --command pnpm run build:tools`, then `nix develop --command pnpm exec wrangler deploy -c wrangler.tools.jsonc`. Always pass `-c`, since the repository root has no Wrangler configuration; `redirect/wrangler.jsonc` configures the redirects. Add `--dry-run` to validate the deployment without publishing.

### Browser tests

`test/browser.mjs` serves `dist-tools/` at `/tools/elispore/` with the redirects, 404 page and `_headers` of the Worker, and runs Chromium against it:

```sh
nix develop --command pnpm run build:tools
nix develop .#browser --command node test/browser.mjs
```

It writes screenshots to `.claude-dev/scratch/`. An origin as the argument, such as `https://s.conao3.com`, runs the tests that need no control over the server against that host.
