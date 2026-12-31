import { memo, useMemo, useState } from "react"
import { BookOpen, ChevronDown, CircleCheck, Star } from "lucide-react"
import { Button, Disclosure, DisclosurePanel, Link } from "react-aria-components"
import { isGithubRepository, type SearchEntry } from "../catalog-types"
import { loadCheckVersions } from "../check-versions"
import { checkPackages, checkScore, entryChecks, type SearchChecks } from "../checks-data"
import { preloadable } from "../preloadable"
import { relativeTime } from "../presentation"
import type { SnippetFormat, SnippetMethod } from "../snippet"

const PackageRowDetails = preloadable(() =>
  import("./package-row-details").then((module) => module.PackageRowDetails),
)
export const preloadPackageDetails = PackageRowDetails.preload

/** Preload what an open row needs, once the user points at a row or focuses it. */
function prepareToOpen() {
  preloadPackageDetails()
  loadCheckVersions()
}

export type PackageRowProps = {
  entry: SearchEntry
  checks: SearchChecks | null
  preferredPackage: string
  opened: boolean
  onToggleOpen: (name: string, open: boolean) => void
  onOwner: (owner: string) => void
  onTopic: (topic: string) => void
}

function sameRowChecks(entry: SearchEntry, a: SearchChecks | null, b: SearchChecks | null) {
  if (a === b) return true
  return (
    a !== null &&
    b !== null &&
    a.rules === b.rules &&
    a.generatedAt === b.generatedAt &&
    checkPackages(entry).every(({ key }) => a.results[key] === b.results[key])
  )
}

/** Whether a row shows the same content, given a report that has the results of more packages. */
export function samePackageRow(a: PackageRowProps, b: PackageRowProps): boolean {
  return (
    a.entry === b.entry &&
    a.preferredPackage === b.preferredPackage &&
    a.opened === b.opened &&
    a.onToggleOpen === b.onToggleOpen &&
    a.onOwner === b.onOwner &&
    a.onTopic === b.onTopic &&
    sameRowChecks(b.entry, a.checks, b.checks)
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
}: PackageRowProps) {
  const [owner = "", name] = entry.name.split("/")
  const github = isGithubRepository(entry)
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
        onPointerEnter={prepareToOpen}
        onFocus={prepareToOpen}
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
              decoding="async"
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
}, samePackageRow)
