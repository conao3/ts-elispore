import "./package-page.css"

for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-copy]")) {
  button.hidden = false
  button.addEventListener("click", async () => {
    const code = button.parentElement?.querySelector("code")
    if (!code) return
    try {
      await navigator.clipboard.writeText(code.textContent ?? "")
      button.textContent = "Copied"
    } catch {
      getSelection()?.selectAllChildren(code)
    }
  })
}
