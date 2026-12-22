import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vite-plus/test"
import { About } from "./about"
import type { Source } from "./catalog"
import { checksSchema, type PackageCheck } from "./checks"
import { PackageChecks } from "./package-checks"

function makePackageCheck(
  source: Source,
  name: string,
  version: string,
  failed: string[] = [],
): PackageCheck {
  return { key: `${source}/${name}`, source, name, version, failed }
}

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
      makePackageCheck("melpa", "annotation", "20261201.1", ["footer"]),
      makePackageCheck("melpa", "eri", "20261201.1"),
      makePackageCheck("melpa", "agda2-mode", "20261201.1"),
    ]
    const failingHtml = renderToStaticMarkup(
      <PackageChecks packages={failingPackages} report={report} />,
    )
    expect(failingHtml).toContain("MELPA (annotation)")
    expect(failingHtml).toContain("MELPA (eri)")
    expect(failingHtml).toContain("MELPA (agda2-mode)")

    const passingPackages = failingPackages.map((pkg) => ({ ...pkg, failed: [] }))
    const passingHtml = renderToStaticMarkup(
      <PackageChecks packages={passingPackages} report={report} />,
    )
    expect(passingHtml).toContain("Checked in MELPA / no melpazoid advice")
    expect(passingHtml).not.toContain("MELPA and MELPA")
  })

  it("formats three-archive all-pass summary with English list conjunction", () => {
    const packages: PackageCheck[] = [
      makePackageCheck("melpa", "vertico", "1.9"),
      makePackageCheck("gnu-elpa", "vertico", "1.9"),
      makePackageCheck("nongnu-elpa", "vertico", "1.9", ["mz-sample-advice"]),
    ]
    const html = renderToStaticMarkup(<PackageChecks packages={packages} report={report} />)
    expect(html).toContain("Checked in MELPA, GNU ELPA, and NonGNU ELPA / 1 melpazoid advice")
    expect(html).not.toContain("MELPA (vertico)")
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
