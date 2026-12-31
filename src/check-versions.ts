import { useEffect, useSyncExternalStore } from "react"
import { parseCheckVersions, type ChecksState, type CheckVersions } from "./checks-data"
import { dataAssetUrl } from "./site"

export type CheckVersionsState = ChecksState<CheckVersions>

/**
 * The checked versions, which only the details of open rows show. They live outside the check
 * report, so their arrival renders the open details and none of the rows.
 */
export function createCheckVersionsStore(url: () => string) {
  let state: CheckVersionsState = { status: "loading" }
  let requested = false
  const listeners = new Set<() => void>()

  function update(next: CheckVersionsState) {
    state = next
    for (const listener of listeners) listener()
  }

  return {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /** Request the versions once. A call after a failure requests them again. */
    load: async (): Promise<void> => {
      if (requested) return
      requested = true
      if (state.status === "error") update({ status: "loading" })
      try {
        const response = await fetch(url())
        if (!response.ok) throw new Error("Checked versions unavailable")
        update({ status: "ready", data: parseCheckVersions(await response.json()) })
      } catch {
        requested = false
        update({ status: "error" })
      }
    },
  }
}

const store = createCheckVersionsStore(() => dataAssetUrl("checks-versions"))

export function loadCheckVersions(): void {
  void store.load()
}

export function useCheckVersions(): CheckVersionsState {
  useEffect(loadCheckVersions, [])
  return useSyncExternalStore(store.subscribe, store.getState, store.getState)
}
