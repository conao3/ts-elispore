import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vite-plus/test"
import { ErrorBoundary, ErrorFallback } from "./error-boundary"

it("shows the page, and the error page with a reload button after an error", () => {
  expect(renderToStaticMarkup(<ErrorBoundary>Page</ErrorBoundary>)).toBe("Page")
  expect(ErrorBoundary.getDerivedStateFromError()).toEqual({ failed: true })
  const html = renderToStaticMarkup(<ErrorFallback onReload={() => {}} />)
  expect(html).toContain('role="alert"')
  expect(html).toContain('<button type="button">Reload</button>')
})
