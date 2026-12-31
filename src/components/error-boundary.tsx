import { Component, type ReactNode } from "react"

/**
 * The page after a rendering error. It uses only plain elements, so that it still renders when a
 * component library or a browser API is what failed.
 */
export function ErrorFallback({ onReload }: { onReload: () => void }) {
  return (
    <main className="app-error" role="alert">
      <h1>Elispore could not show this page</h1>
      <p>Reload the page to try again.</p>
      <button type="button" onClick={onReload}>
        Reload
      </button>
    </main>
  )
}

const reload = () => window.location.reload()

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  override render() {
    return this.state.failed ? <ErrorFallback onReload={reload} /> : this.props.children
  }
}
