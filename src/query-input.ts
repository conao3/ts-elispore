/** What the user did in the prerendered search input before the page became interactive. */
export type QueryInputState = {
  /** The text, or null when it is still the prerendered one. */
  text: string | null
  /** The selection of the input when it has the focus. */
  selection: { start: number; end: number; direction: "forward" | "backward" | "none" } | null
}

export function readQueryInput(): QueryInputState | null {
  const input = document.querySelector<HTMLInputElement>("input#query")
  if (!input) return null
  const { value, defaultValue, selectionStart, selectionEnd, selectionDirection } = input
  return {
    text: value === defaultValue ? null : value,
    selection:
      document.activeElement === input
        ? {
            start: selectionStart ?? value.length,
            end: selectionEnd ?? value.length,
            direction: selectionDirection ?? "none",
          }
        : null,
  }
}

export function restoreQuerySelection(
  input: Pick<HTMLInputElement, "focus" | "setSelectionRange">,
  { selection }: QueryInputState,
): void {
  if (!selection) return
  input.focus({ preventScroll: true })
  input.setSelectionRange(selection.start, selection.end, selection.direction)
}
