import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vite-plus/test"
import { About } from "./about"
import type { Source } from "./catalog"
import type { CheckVersionsState } from "./check-versions"
import { checksSchema, type PackageCheck } from "./checks"
import { PackageChecks } from "./package-checks"

function makePackageCheck(source: Source, name: string, failed: string[] = []): PackageCheck {
  return { key: `${source}/${name}`, source, name, failed }
}
const ready: CheckVersionsState = { status: "ready", data: {} }

const report = checksSchema.parse({
  version: 7,
  generatedAt: "2026-12-22T00:00:00Z",
  rules: [
    {
      id: "main-file",
      title: "Main file",
      description: "A file named `<package>.el` exists.",
      level: "required",
      sources: [{ label: "Manual", url: "https://example.org/main", quote: "Main quote." }],
    },
    {
      id: "footer",
      title: "Footer",
      description: "Every file has an ends here line.",
      level: "required",
      sources: [{ label: "melpazoid.py", url: "https://example.org/footer", quote: "_fail(...)" }],
    },
    {
      id: "mz-sample-advice",
      title: "Prefer `#'` for function references",
      description: "",
      level: "advice",
      sources: [
        {
          label: "melpazoid.el",
          url: "https://example.org/melpazoid.el#L42",
          quote: "(melpazoid-check ...)",
        },
      ],
    },
  ],
  results: {},
})

describe("PackageChecks rendering", () => {
  it("disambiguates column headers and deduplicates sources when one repository has multiple MELPA packages", () => {
    const failingPackages: PackageCheck[] = [
      makePackageCheck("melpa", "annotation", ["footer"]),
      makePackageCheck("melpa", "eri"),
      makePackageCheck("melpa", "agda2-mode"),
    ]
    const failingHtml = renderToStaticMarkup(
      <PackageChecks packages={failingPackages} report={report} versions={ready} />,
    )
    expect(failingHtml).toContain("MELPA (annotation)")
    expect(failingHtml).toContain("MELPA (eri)")
    expect(failingHtml).toContain("MELPA (agda2-mode)")

    const passingPackages = failingPackages.map((pkg) => ({ ...pkg, failed: [] }))
    const passingHtml = renderToStaticMarkup(
      <PackageChecks packages={passingPackages} report={report} versions={ready} />,
    )
    expect(passingHtml).toContain("Checked in MELPA / no melpazoid advice")
    expect(passingHtml).not.toContain("MELPA and MELPA")
  })

  it("formats three-archive all-pass summary with English list conjunction", () => {
    const packages: PackageCheck[] = [
      makePackageCheck("melpa", "vertico"),
      makePackageCheck("gnu-elpa", "vertico"),
      makePackageCheck("nongnu-elpa", "vertico", ["mz-sample-advice"]),
    ]
    const html = renderToStaticMarkup(
      <PackageChecks packages={packages} report={report} versions={ready} />,
    )
    expect(html).toContain("Checked in MELPA, GNU ELPA, and NonGNU ELPA / 1 melpazoid advice")
    expect(html).not.toContain("MELPA (vertico)")
  })

  it("shows the results without the checked versions while these load or when they fail", () => {
    const packages = [makePackageCheck("melpa", "vertico", ["footer"])]
    const html = (versions: CheckVersionsState) =>
      renderToStaticMarkup(
        <PackageChecks packages={packages} report={report} versions={versions} />,
      )
    for (const [versions, text] of [
      [{ status: "loading" }, "Loading version…"],
      [{ status: "error" }, "Version not loaded"],
      [ready, "Version unavailable"],
      [{ status: "ready", data: { "melpa/vertico": "" } }, "Version unavailable"],
      [{ status: "ready", data: { "melpa/vertico": "20261201.1" } }, "20261201.1"],
    ] as const) {
      expect(html(versions)).toContain(`<span class="checked-version">${text}</span>`)
      expect(html(versions)).toContain("1 of 2 required checks pass")
    }
  })
})

describe("About rendering", () => {
  it("renders loading, error with retry button, and ready rule states", () => {
    const loadingHtml = renderToStaticMarkup(<About checksState={{ status: "loading" }} />)
    expect(loadingHtml).toContain('role="status"')
    expect(loadingHtml).toContain("Loading package check rules")

    const errorHtml = renderToStaticMarkup(
      <About checksState={{ status: "error" }} onRetryChecks={() => {}} />,
    )
    expect(errorHtml).toContain('role="alert"')
    expect(errorHtml).toContain("Could not load the package check rules.")
    expect(errorHtml).toContain("Try again")

    const readyHtml = renderToStaticMarkup(
      <About checksState={{ status: "ready", data: report }} />,
    )
    expect(readyHtml).toContain('id="rule-main-file"')
    expect(readyHtml).toContain('id="rule-mz-sample-advice"')
    expect(readyHtml).toContain("L42")
  })
})
