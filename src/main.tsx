import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"
import { App } from "./app"
import { readQueryInput } from "./query-input"
import { base } from "./site"
import "./style.css"

const root = document.getElementById("root")
if (root) {
  const isAboutPage = window.location.pathname.replace(/\/$/, "") === `${base}about`
  if (isAboutPage) {
    void import("./about").then(({ About }) => {
      createRoot(root).render(<App aboutComponent={About} />)
    })
  } else {
    // The first commit replaces the prerendered input, so nothing may happen between the two.
    const queryInput = readQueryInput()
    flushSync(() => createRoot(root).render(<App queryInput={queryInput} />))
  }
}
