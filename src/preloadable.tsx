import { useEffect, useState, type ComponentType } from "react"

/**
 * A component in a chunk of its own. It renders in the same commit as its parent once the chunk is
 * there, so call `preload` before the user can need it.
 */
export function preloadable<Props extends object>(load: () => Promise<ComponentType<Props>>) {
  let loaded: ComponentType<Props> | null = null
  let pending: Promise<ComponentType<Props>> | null = null

  function request(): Promise<ComponentType<Props>> {
    pending ??= load().then(
      (component) => (loaded = component),
      (error: unknown) => {
        pending = null
        throw error
      },
    )
    return pending
  }

  function Preloadable(props: Props) {
    const [Component, setComponent] = useState(() => loaded)
    const [failed, setFailed] = useState(false)
    useEffect(() => {
      if (Component) return undefined
      let active = true
      request().then(
        (component) => {
          if (active) setComponent(() => component)
        },
        () => {
          if (active) setFailed(true)
        },
      )
      return () => {
        active = false
      }
    }, [Component])
    if (Component) return <Component {...props} />
    return failed ? <p role="alert">Could not load this part. Reload the page.</p> : null
  }

  return Object.assign(Preloadable, {
    /** Start the download. A failure is left to the component, which requests the chunk again. */
    preload: () => {
      request().catch(() => {})
    },
  })
}

/** Run `task` when the browser is idle. The result cancels it. */
export function whenIdle(task: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(task, { timeout: 1000 })
    return () => cancelIdleCallback(handle)
  }
  const handle = setTimeout(task, 200)
  return () => clearTimeout(handle)
}
