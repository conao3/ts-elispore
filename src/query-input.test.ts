import { afterEach, expect, it, vi } from "vite-plus/test"
import { readQueryInput, restoreQuerySelection } from "./query-input"

const prerendered = {
  value: "archived:false fork:false",
  defaultValue: "archived:false fork:false",
  selectionStart: 25,
  selectionEnd: 25,
  selectionDirection: "none",
}
function stubInput(input: object | null, focused: boolean) {
  vi.stubGlobal("document", {
    querySelector: (selector: string) => (selector === "input#query" ? input : null),
    activeElement: focused ? input : {},
  })
}
afterEach(() => {
  vi.unstubAllGlobals()
})

it("reads typed text and the selection of the focused input", () => {
  const typed = {
    ...prerendered,
    value: "magit",
    selectionStart: 1,
    selectionEnd: 4,
    selectionDirection: "backward",
  }
  stubInput(typed, true)
  expect(readQueryInput()).toEqual({
    text: "magit",
    selection: { start: 1, end: 4, direction: "backward" },
  })
  stubInput(typed, false)
  expect(readQueryInput()).toEqual({ text: "magit", selection: null })
  stubInput({ ...prerendered, value: "" }, false)
  expect(readQueryInput()).toEqual({ text: "", selection: null })
})

it("leaves the query to the URL when the prerendered text is unchanged or absent", () => {
  stubInput(prerendered, true)
  expect(readQueryInput()).toEqual({
    text: null,
    selection: { start: 25, end: 25, direction: "none" },
  })
  stubInput(null, false)
  expect(readQueryInput()).toBeNull()
})

it("restores the focus before the selection, and only when the input had it", () => {
  const calls: unknown[][] = []
  const input = {
    focus: (...args: unknown[]) => void calls.push(["focus", ...args]),
    setSelectionRange: (...args: unknown[]) => void calls.push(["select", ...args]),
  }
  restoreQuerySelection(input, { text: "magit", selection: null })
  expect(calls).toEqual([])
  restoreQuerySelection(input, {
    text: "magit",
    selection: { start: 1, end: 4, direction: "backward" },
  })
  expect(calls).toEqual([
    ["focus", { preventScroll: true }],
    ["select", 1, 4, "backward"],
  ])
})
