<p align="center"><img src="docs/assets/banner.png" alt="elispore: search Emacs packages across MELPA, GNU ELPA, NonGNU ELPA, and GitHub" width="880"></p>
<p align="center"><strong>Search Emacs packages across MELPA, GNU ELPA, NonGNU ELPA, and GitHub</strong></p>
<p align="center"><a href="https://github.com/conao3/ts-elispore/actions/workflows/ci.yml"><img src="https://github.com/conao3/ts-elispore/actions/workflows/ci.yml/badge.svg?branch=master" alt="CI"></a> <a href="LICENSE"><img src="https://img.shields.io/github/license/conao3/ts-elispore" alt="License: Apache-2.0"></a> <a href="flake.nix"><img src="https://img.shields.io/badge/Node.js-26-blue" alt="Node.js 26"></a> <a href="https://github.com/conao3/ts-elispore/stargazers"><img src="https://img.shields.io/github/stars/conao3/ts-elispore?style=flat" alt="GitHub stars"></a></p>
<p align="center"><a href="https://s.conao3.com/tools/elispore/">Site</a> | <a href="#quick-start">Quick start</a> | <a href="#search-and-checker">Search and checker</a> | <a href="#documentation">Documentation</a> | <a href="#license">License</a></p>
<h1>elispore</h1>

Emacs Lisp shares a single global symbol namespace, so package authors otherwise check MELPA, GNU ELPA, NonGNU ELPA, and GitHub by hand for prefix collisions and packaging rule violations. `elispore` indexes all four sources into one searchable catalog at [s.conao3.com/tools/elispore/](https://s.conao3.com/tools/elispore/) and pairs it with a Rust package checker backed by a Lean 4 policy.

## Quick start

Search the live catalog online at [s.conao3.com/tools/elispore/](https://s.conao3.com/tools/elispore/), or run the standalone Rust checker (`elispore-check`) in one command:

```bash
nix run .#checker -- --source melpa --only leaf --output /tmp/checks.json
```

Run the web application locally for development:

```bash
pnpm install
pnpm run dev
```

Example search query in the catalog UI:

```text
source:melpa license:gpl-3.0 pushed:>2025-01-01 leaf
```

## Search and checker

### Unified catalog search

`elispore` merges package metadata across four registries so you can check name availability, maintainers, licenses, and recent activity in one query:

| Qualifier  | Purpose                                                                          | Example              |
| ---------- | -------------------------------------------------------------------------------- | -------------------- |
| `source:`  | Filter by package archive or host (`melpa`, `gnu-elpa`, `nongnu-elpa`, `github`) | `source:melpa`       |
| `user:`    | Filter by author or repository owner                                             | `user:conao3`        |
| `topic:`   | Match GitHub topics and package keywords                                         | `topic:org-mode`     |
| `license:` | Filter by SPDX license identifier                                                | `license:gpl-3.0`    |
| `pushed:`  | Filter by last push date                                                         | `pushed:>2025-01-01` |

### Rust checker and Lean 4 policy

The standalone checker in `checker/` (`elispore-check`) validates Emacs Lisp packages against rules drawn from:

- MELPA recipe and packaging requirements
- Emacs Lisp manual conventions (headers, prefixes, footers)
- `melpazoid` lint checks

Rule evaluation logic is grounded in the Lean 4 policy model at `checker/lean/ElisporePolicy.lean`, producing structured JSON reports (`--output /tmp/checks.json`) suitable for CI pipelines and catalog badges.

## Documentation

- [docs/catalog-and-deployment.md](docs/catalog-and-deployment.md): catalog data sources, indexing pipeline, build targets, and deployment setup.
- [checker/README.md](checker/README.md): `elispore-check` CLI usage, rule list, and Lean 4 policy details.

## License

Licensed under the [Apache License 2.0](LICENSE).
