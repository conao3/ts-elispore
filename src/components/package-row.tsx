import { memo, useMemo, useRef, useState } from "react"
import {
  BookOpen,
  Check,
  ChevronDown,
  CircleCheck,
  Copy,
  ExternalLink,
  FileText,
  Star,
} from "lucide-react"
import {
  Button,
  Disclosure,
  DisclosurePanel,
  Focusable,
  Link,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  TooltipTrigger,
} from "react-aria-components"
import { sourceLabels, type Entry } from "../catalog-types"
import { checkScore, entryChecks, type Checks, type PackageCheck } from "../checks-data"
import { Github } from "../footer"
import { PackageChecks } from "../package-checks"
import { relativeTime, tokenizeSnippet } from "../presentation"
import { packageNames } from "../query"
import { hasPackagePage, packagePath } from "../site"
import { installationExample, type SnippetFormat, type SnippetMethod } from "../snippet"

export function packagePageNames(
  entry: Entry,
  preferredPackage: string,
  hasPage: (name: string) => boolean = hasPackagePage,
): string[] {
  const seen = new Set<string>()
  const names: string[] = []
  for (const name of [preferredPackage, ...packageNames(entry)]) {
    const key = name.toLowerCase()
    if (!name || seen.has(key) || !hasPage(name)) continue
    seen.add(key)
    names.push(name)
  }
  return names
}

function PackageRowDetails({
  entry,
  github,
  stars,
  packages,
  checks,
  preferredPackage,
  format,
  method,
  onSelectFormat,
  onSelectMethod,
  onTopic,
}: {
  entry: Entry
  github: boolean
  stars: string | undefined
  packages: PackageCheck[]
  checks: Checks | null
  preferredPackage: string
  format: SnippetFormat
  method: SnippetMethod
  onSelectFormat: (next: SnippetFormat) => void
  onSelectMethod: (next: SnippetMethod) => void
  onTopic: (topic: string) => void
}) {
  const linkedPackages = useMemo(
    () => packagePageNames(entry, preferredPackage),
    [entry, preferredPackage],
  )
  const { code, note, hasArchive } = useMemo(
    () => installationExample(entry, format, preferredPackage, method),
    [entry, format, preferredPackage, method],
  )
  const tokens = useMemo(() => (code === null ? null : tokenizeSnippet(code)), [code])
  const copyVersion = useRef(0)
  const pre = useRef<HTMLPreElement>(null)
  const [copiedCode, setCopiedCode] = useState<string | null>(null)
  const copied = code !== null && copiedCode === code
  function selectFormat(next: SnippetFormat) {
    copyVersion.current++
    setCopiedCode(null)
    onSelectFormat(next)
  }
  function selectMethod(next: SnippetMethod) {
    copyVersion.current++
    setCopiedCode(null)
    onSelectMethod(next)
  }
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
    <>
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
          {(entry.archived || entry.fork) && (
            <>
              <dt>Status</dt>
              <dd className={entry.archived ? "archived" : undefined}>
                {[entry.archived && "Archived", entry.fork && "Fork"].filter(Boolean).join(", ")}
              </dd>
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
          {linkedPackages.map((pkgName) => (
            <Link
              key={pkgName}
              className="package-page-link"
              href={packagePath(pkgName)}
              aria-label={`${pkgName} package page`}
            >
              <FileText size={14} aria-hidden="true" />
              {linkedPackages.length === 1 ? "Package page" : `${pkgName} page`}
            </Link>
          ))}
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
              if (selected === "archive" || selected === "vc") selectMethod(selected)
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
            {code === null ? (
              <TooltipTrigger delay={0}>
                <Focusable>
                  <span className="disabled-trigger" tabIndex={0}>
                    <Button className="copy" type="button" isDisabled>
                      <Copy size={13} aria-hidden="true" />
                      Copy
                    </Button>
                  </span>
                </Focusable>
                <Tooltip className="tooltip" offset={6}>
                  {note ?? "No installation code is available to copy."}
                </Tooltip>
              </TooltipTrigger>
            ) : (
              <Button className="copy" type="button" onPress={() => void copy()}>
                {copied ? (
                  <Check size={13} aria-hidden="true" />
                ) : (
                  <Copy size={13} aria-hidden="true" />
                )}
                {copied ? "Copied" : "Copy"}
              </Button>
            )}
          </div>
          <pre
            ref={pre}
            tabIndex={code === null ? undefined : 0}
            role="group"
            aria-label="Installation code"
            aria-disabled={code === null || undefined}
          >
            <code>
              {tokens === null
                ? note
                : tokens.map((token, i) => (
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
    </>
  )
}

export const PackageRow = memo(function PackageRow({
  entry,
  checks,
  preferredPackage,
  opened,
  onToggleOpen,
  onOwner,
  onTopic,
}: {
  entry: Entry
  checks: Checks | null
  preferredPackage: string
  opened: boolean
  onToggleOpen: (name: string, open: boolean) => void
  onOwner: (owner: string) => void
  onTopic: (topic: string) => void
}) {
  const [owner = "", name] = entry.name.split("/")
  const github = Boolean(name) && URL.parse(entry.url)?.hostname === "github.com"
  const stars = entry.stars?.toLocaleString("en")
  const packages = useMemo(() => entryChecks(entry, checks), [entry, checks])
  const score = useMemo(
    () => checkScore(packages, checks?.rules ?? [], preferredPackage),
    [packages, checks, preferredPackage],
  )
  const [format, setFormat] = useState<SnippetFormat>("leaf")
  const [method, setMethod] = useState<SnippetMethod>("vc")
  return (
    <Disclosure
      className="package"
      data-name={entry.name}
      isExpanded={opened}
      onExpandedChange={(open) => onToggleOpen(entry.name, open)}
    >
      <div
        className="package-row"
        onClick={(event) => {
          if (
            !(event.target instanceof Element && event.target.closest("a,button")) &&
            !getSelection()?.toString()
          )
            onToggleOpen(entry.name, !opened)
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
        {opened && (
          <PackageRowDetails
            entry={entry}
            github={github}
            stars={stars}
            packages={packages}
            checks={checks}
            preferredPackage={preferredPackage}
            format={format}
            method={method}
            onSelectFormat={setFormat}
            onSelectMethod={setMethod}
            onTopic={onTopic}
          />
        )}
      </DisclosurePanel>
    </Disclosure>
  )
})
