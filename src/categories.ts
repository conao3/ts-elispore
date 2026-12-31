import { allSources, type Entry, type Source } from "./catalog-types"
import { normalizeTopic } from "./topics"

const acronyms: Record<string, string> = {
  html: "HTML",
  lsp: "LSP",
  ai: "AI",
  [normalizeTopic("css")]: "CSS",
  json: "JSON",
  yaml: "YAML",
  sql: "SQL",
  latex: "LaTeX",
}

const genericTopics = new Set(
  [
    "emacs",
    "emacs-lisp",
    "elisp",
    "emacs-package",
    "emacs-packages",
    "melpa",
    "emacs-plugin",
    "package",
    "lisp",
    "hacktoberfest",
    "emacs-configuration",
    "emacs-customizations",
    "emacs-initialization",
    "dotfiles",
    "configuration",
    "config",
    "emacs-config",
    "emacs-configs",
    "emacs-dotfiles",
    "gnu-emacs",
    "emacs-module",
    "emacs-modules",
    "github",
    "open-source",
  ].map(normalizeTopic),
)

export function countCatalogTopics(
  entries: readonly Pick<Entry, "topics">[],
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>()
  for (const entry of entries) {
    for (const topic of new Set(entry.topics.map(normalizeTopic))) {
      counts.set(topic, (counts.get(topic) ?? 0) + 1)
    }
  }
  return counts
}

const humanize = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).replaceAll("-", " ")

export function deriveCategories(
  entries: readonly Pick<Entry, "topics">[],
  selectedTopics: readonly string[] = [],
  precomputedCounts?: ReadonlyMap<string, number>,
) {
  const counts = precomputedCounts ?? countCatalogTopics(entries)
  const topics = [...counts.keys()]
    .filter((topic) => !genericTopics.has(topic))
    .toSorted((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b))
    .slice(0, 10)
  // Normalized keys drop a trailing s, so label selected topics as written.
  const selectedNames = new Map<string, string>()
  for (const selected of selectedTopics) {
    const topic = normalizeTopic(selected)
    if (!topic || topics.includes(topic)) continue
    topics.push(topic)
    selectedNames.set(topic, selected.toLowerCase().replace(/^emacs-/, ""))
  }
  return [
    { label: "All packages", topic: "", count: entries.length },
    ...topics.map((topic) => ({
      label:
        topic === "theme"
          ? "Themes"
          : topic === "major-mode"
            ? "Major modes"
            : Object.hasOwn(acronyms, topic)
              ? (acronyms[topic] ?? topic)
              : humanize(selectedNames.get(topic) ?? topic),
      topic,
      count: counts.get(topic) ?? 0,
    })),
  ]
}

export function deriveLicenseOptions(
  entries: readonly Pick<Entry, "license">[],
  limit = 5,
): string[] {
  const counts = new Map<string, number>()
  for (const { license } of entries) {
    if (!license || license === "NOASSERTION") continue
    counts.set(license, (counts.get(license) ?? 0) + 1)
  }
  return [...counts.entries()]
    .toSorted(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b, "en"))
    .slice(0, limit)
    .map(([license]) => license)
}

/** The sources that have at least one entry, in display order. */
export function deriveSourceOptions(entries: readonly Pick<Entry, "sources">[]): Source[] {
  const present = new Set(entries.flatMap((entry) => entry.sources ?? []))
  return allSources.filter((source) => present.has(source))
}
