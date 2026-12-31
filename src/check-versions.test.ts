import { afterEach, expect, it, vi } from "vite-plus/test"
import { createCheckVersionsStore } from "./check-versions"

afterEach(() => {
  vi.unstubAllGlobals()
})

it("requests the versions once, and again only after a failure", async () => {
  const responses = [
    new Response("", { status: 503 }),
    Response.json({ "melpa/a": 1 }),
    Response.json({ "melpa/a": "1" }),
  ]
  const request = vi.fn(async (_url: string) => responses.shift())
  vi.stubGlobal("fetch", request)
  const store = createCheckVersionsStore(() => "/checks-versions.json")
  const states: string[] = []
  const unsubscribe = store.subscribe(() => states.push(store.getState().status))
  expect(store.getState()).toEqual({ status: "loading" })
  expect(request).not.toHaveBeenCalled()

  await Promise.all([store.load(), store.load()])
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith("/checks-versions.json")
  await store.load()
  expect(states).toEqual(["error", "loading", "error"])
  await store.load()
  expect(store.getState()).toEqual({ status: "ready", data: { "melpa/a": "1" } })
  unsubscribe()
  await store.load()
  expect(request).toHaveBeenCalledTimes(3)
  expect(states).toEqual(["error", "loading", "error", "loading", "ready"])
})
