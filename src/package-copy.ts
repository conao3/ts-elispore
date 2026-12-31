import "./package-page.css"

const copiedDuration = 2000
const status = document.querySelector("[data-copy-status]")
/** Restore the button that shows the last copy. */
let restore = () => {}

function showCopied(button: HTMLButtonElement) {
  restore()
  button.textContent = "Copied"
  if (status) status.textContent = "Copied to clipboard"
  const timer = setTimeout(() => restore(), copiedDuration)
  restore = () => {
    clearTimeout(timer)
    button.textContent = "Copy"
    if (status) status.textContent = ""
    restore = () => {}
  }
}

for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-copy]")) {
  button.hidden = false
  button.addEventListener("click", async () => {
    const code = button.parentElement?.querySelector("code")
    if (!code) return
    // An empty status between two copies lets screen readers announce the second one.
    restore()
    try {
      await navigator.clipboard.writeText(code.textContent ?? "")
      showCopied(button)
    } catch {
      getSelection()?.selectAllChildren(code)
    }
  })
}
