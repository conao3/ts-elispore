import { createRoot } from "react-dom/client"
import { App } from "./app"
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
    createRoot(root).render(<App />)
  }
}
