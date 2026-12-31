import type { ReactNode } from "react"
import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"
import { App } from "./app"
import { ErrorBoundary } from "./components/error-boundary"
import { readQueryInput } from "./query-input"
import { base } from "./site"
import "./style.css"

const root = document.getElementById("root")
if (root) {
  const isAboutPage = window.location.pathname.replace(/\/$/, "") === `${base}about`
  if (isAboutPage) {
    // Without the preloaded component, `App` requests it again or shows the error page.
    const render = (page: ReactNode) =>
      createRoot(root).render(<ErrorBoundary>{page}</ErrorBoundary>)
    void import("./about").then(
      ({ About }) => render(<App aboutComponent={About} />),
      () => render(<App />),
    )
  } else {
    // The first commit replaces the prerendered input, so nothing may happen between the two.
    const queryInput = readQueryInput()
    flushSync(() =>
      createRoot(root).render(
        <ErrorBoundary>
          <App queryInput={queryInput} />
        </ErrorBoundary>,
      ),
    )
  }
}
