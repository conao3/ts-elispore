import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createServer } from "node:http"
import { readFile, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises"
import { once } from "node:events"
import path from "node:path"
const scratch = path.resolve(".claude-dev/scratch")
const applies = (result, rule) => !(result.skipped ?? []).includes(rule.id)
await mkdir(scratch, { recursive: true })
// The site as `wrangler.tools.jsonc` publishes it: `dist-tools/` below `base_path`.
const dist = path.resolve("dist-tools")
const base = "/tools/elispore/"
function parseHeadersRules(source) {
  const rules = []
  let current = null
  for (const rawLine of source.split(/\r?\n/)) {
    if (!rawLine.trim() || rawLine.trimStart().startsWith("#")) continue
    if (/^\s/.test(rawLine)) {
      if (!current) continue
      const colon = rawLine.indexOf(":")
      if (colon === -1) continue
      current.headers.push([rawLine.slice(0, colon).trim(), rawLine.slice(colon + 1).trim()])
    } else {
      current = { pattern: rawLine.trim(), headers: [] }
      rules.push(current)
    }
  }
  return rules
}
/** Match a `_headers` pattern as Cloudflare does: `*` stands for any text, also an empty one. */
function matchesHeaderPattern(pattern, pathname) {
  const source = pattern
    .split("*")
    .map((part) => part.replace(/[\\^$.+?()[\]{}|]/g, "\\$&"))
    .join(".*")
  return new RegExp(`^${source}$`).test(pathname)
}
function contentTypeFor(file) {
  if (file.endsWith(".html")) return "text/html; charset=utf-8"
  if (file.endsWith(".js")) return "text/javascript; charset=utf-8"
  if (file.endsWith(".css")) return "text/css; charset=utf-8"
  if (file.endsWith(".json")) return "application/json; charset=utf-8"
  if (file.endsWith(".svg")) return "image/svg+xml"
  if (file.endsWith(".png")) return "image/png"
  if (file.endsWith(".ico")) return "image/x-icon"
  if (file.endsWith(".txt")) return "text/plain; charset=utf-8"
  if (file.endsWith(".xml")) return "application/xml; charset=utf-8"
  return "application/octet-stream"
}
const headerRules = parseHeadersRules(await readFile(path.join(dist, "_headers"), "utf8"))
/** Set custom headers over the defaults, and join the values of a header that several rules set. */
function setCustomHeaders(res, pathname) {
  const custom = {}
  for (const { pattern, headers } of headerRules) {
    if (!matchesHeaderPattern(pattern, pathname)) continue
    for (const [name, value] of headers) {
      const key = name.toLowerCase()
      custom[key] = [...(custom[key] ?? []), value]
    }
  }
  for (const [name, value] of Object.entries(custom)) res.setHeader(name, value.join(", "))
}
const isFile = async (file) => (await stat(file).catch(() => null))?.isFile() ?? false
/** Respond with the file of the path, a redirect to its canonical path, or the 404 page. */
async function serveAsset(res, pathname) {
  const send = async (status, file) => {
    const body = await readFile(file)
    res.statusCode = status
    res.setHeader("Content-Type", contentTypeFor(file))
    setCustomHeaders(res, pathname)
    res.end(body)
  }
  const redirect = (location) => {
    res.statusCode = 307
    res.setHeader("Location", location)
    setCustomHeaders(res, pathname)
    res.end()
  }
  if (pathname === base.slice(0, -1)) return redirect(base)
  const relative = pathname.slice(base.length)
  const file = path.resolve(dist, relative)
  const inside = pathname.startsWith(base) && (file + path.sep).startsWith(dist + path.sep)
  if (inside && relative !== "_headers") {
    if (relative.endsWith("index.html") && (await isFile(file)))
      return redirect(pathname.slice(0, -"index.html".length))
    if (relative === "" || relative.endsWith("/")) {
      if (await isFile(path.join(file, "index.html")))
        return send(200, path.join(file, "index.html"))
    } else {
      if (await isFile(file)) return send(200, file)
      if (await isFile(path.join(file, "index.html"))) return redirect(`${pathname}/`)
    }
  }
  return send(404, path.join(dist, "404.html"))
}
/** The assets that a test holds back or replaces, by their names without the hash. */
const held = new Map()
const replaced = new Map()
let requests = []
function hold(...names) {
  for (const name of names) {
    const { promise, resolve } = Promise.withResolvers()
    held.set(name, { promise, resolve })
  }
}
function release(name) {
  held.get(name).resolve()
  held.delete(name)
}
const server = createServer(async (req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname)
  requests.push(pathname)
  const asset = pathname.replace(/^.*\/assets\/([a-z-]+)-[^/]+(\.[a-z]+)$/, "$1$2")
  await held.get(asset)?.promise
  if (replaced.has(asset)) {
    res.setHeader("Content-Type", "application/json; charset=utf-8")
    res.end(replaced.get(asset))
    return
  }
  try {
    await serveAsset(res, pathname)
  } catch (error) {
    res.statusCode = 500
    res.end(String(error))
  }
}).listen(0, "127.0.0.1")
await once(server, "listening")
const origin = process.argv[2] ?? `http://127.0.0.1:${server.address().port}`
const site = origin + base
const profile = await mkdtemp(path.join(scratch, "browser-"))
const browser = spawn(
  "chromium",
  [
    "--headless",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-background-networking",
    ...(process.argv[2] ? [] : ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]),
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ],
  { stdio: "ignore" },
)
const exited = once(browser, "exit")
let socket
try {
  let tab
  for (let i = 0; i < 100; i++) {
    try {
      const port = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]
      tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(
        (t) => t.type === "page",
      )
      if (tab) break
    } catch {}
    await new Promise((r) => setTimeout(r, 100))
  }
  assert.ok(tab)
  socket = new WebSocket(tab.webSocketDebuggerUrl)
  await once(socket, "open")
  let id = 0
  const pending = new Map(),
    errors = []
  /** Fail with the console errors and exceptions since the last call. */
  const assertNoErrors = (section) => assert.deepEqual(errors.splice(0), [], section)
  socket.addEventListener("message", (e) => {
    const m = JSON.parse(e.data)
    if (m.id) {
      pending.get(m.id)?.(m)
      pending.delete(m.id)
    }
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails)
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
      errors.push({ type: "console.error", args: m.params.args })
    }
    // Violations of the Content-Security-Policy have the source "security".
    const entry = m.method === "Log.entryAdded" ? m.params.entry : null
    if (entry && (entry.level === "error" || entry.source === "security")) {
      errors.push({ type: "log.error", entry })
    }
  })
  async function send(method, params = {}) {
    const n = ++id
    const r = await new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error(`No answer to ${method} ${JSON.stringify(params).slice(0, 200)}`)),
        15_000,
      )
      pending.set(n, (message) => {
        clearTimeout(timeout)
        resolve(message)
      })
      socket.send(JSON.stringify({ id: n, method, params }))
    })
    assert.equal(r.error, undefined, JSON.stringify(r.error))
    return r.result
  }
  async function evaluate(expression) {
    const r = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })
    assert.equal(r.exceptionDetails, undefined, JSON.stringify(r.exceptionDetails))
    return r.result.value
  }
  /** Wait for two frames, and then for the results that React renders at a lower priority. */
  async function settle() {
    try {
      await evaluate(
        "new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestIdleCallback(r,{timeout:2000}))))",
      )
    } catch (error) {
      if (!(
        error instanceof Error &&
        /Inspected target navigated or closed|Execution context was destroyed/.test(error.message)
      )) {
        throw error
      }
    }
  }
  async function key(keyName, code, windowsVirtualKeyCode) {
    await send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: keyName,
      code,
      windowsVirtualKeyCode,
    })
    await send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: keyName,
      code,
      windowsVirtualKeyCode,
    })
    await settle()
  }
  async function click(selector) {
    const point = await evaluate(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
    )
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point })
    await send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      ...point,
      button: "left",
      clickCount: 1,
    })
    await send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      ...point,
      button: "left",
      clickCount: 1,
    })
    await settle()
  }
  async function waitFor(expression) {
    for (let i = 0; i < 400; i++) {
      try {
        if (await evaluate(expression)) return
      } catch (error) {
        if (!(
          error instanceof Error &&
          /Inspected target navigated or closed|Execution context was destroyed/.test(error.message)
        )) {
          throw error
        }
      }
      await new Promise((r) => setTimeout(r, 25))
    }
    const location = await evaluate("location.href")
    const diagnostic = await evaluate(
      "document.querySelector('.result-error')?.textContent ?? document.title",
    )
    throw Error("Timed out: " + expression + " (" + location + ": " + diagnostic + ")")
  }
  const mounted =
    "Object.keys(document.querySelector('#root') ?? {}).some((name) => name.startsWith('__reactContainer'))"
  /** Load another document. The previous one is marked, so that no wait can match it. */
  async function load(action, ready = "true") {
    await evaluate("window.previousDocument = true")
    await action()
    await waitFor(`!window.previousDocument && document.readyState !== 'loading' && (${ready})`)
  }
  const open = (url, ready) => load(() => send("Page.navigate", { url }), ready)
  /** Open the search page and wait until React has replaced the prerendered one. */
  const openSearch = (search = "") => open(site + search, mounted)
  const reload = () => load(() => send("Page.reload"), mounted)
  /** Run a script before those of every document, until the result is called. */
  async function inject(source) {
    const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source })
    return () => send("Page.removeScriptToEvaluateOnNewDocument", { identifier })
  }
  const setViewport = (width, height, mobile = false) =>
    send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile })
  async function edit(value) {
    await evaluate(
      `(()=>{const q=document.querySelector('#query');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(q,${JSON.stringify(value)});q.dispatchEvent(new Event('input',{bubbles:true}))})()`,
    )
    await settle()
  }
  // Provide deterministic avatars and an empty ad script without visiting other hosts.
  const avatar =
    '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#76504b"/></svg>'
  socket.addEventListener("message", async (event) => {
    const message = JSON.parse(event.data)
    if (message.method === "Fetch.requestPaused") {
      const { requestId, request } = message.params
      const [type, body] = request.url.startsWith("https://github.com/")
        ? ["image/svg+xml", avatar]
        : ["text/javascript", ""]
      await send("Fetch.fulfillRequest", {
        requestId,
        responseCode: 200,
        responseHeaders: [
          { name: "Content-Type", value: type },
          { name: "Access-Control-Allow-Origin", value: "*" },
        ],
        body: Buffer.from(body).toString("base64"),
      }).catch((error) => {
        // A navigation cancels the requests of the previous page, which then need no response.
        if (!/Invalid InterceptionId/.test(error.message)) throw error
      })
    }
  })
  await send("Fetch.enable", {
    patterns: [
      { urlPattern: "https://github.com/*.png?size=80" },
      { urlPattern: "https://pagead2.googlesyndication.com/*" },
    ],
  })
  await send("Runtime.enable")
  await send("Log.enable")
  await send("Page.enable")
  // Assets are immutable, so a cached copy would hide the requests that the tests hold or count.
  await send("Network.enable")
  await send("Network.setCacheDisabled", { cacheDisabled: true })
  await send("Emulation.setFocusEmulationEnabled", { enabled: true })
  await setViewport(1440, 1100)
  await openSearch()
  await waitFor(`Boolean(document.querySelector('.package'))`)
  assert.equal(
    await evaluate("document.querySelector('#query').value"),
    "archived:false fork:false",
  )
  assert.deepEqual(
    await evaluate(
      `[...document.querySelectorAll('.query-highlight .query-token-value')].map((el) => el.textContent)`,
    ),
    ["false", "false"],
  )
  assert.equal(await evaluate("location.search"), "")
  await edit("https://github.com/minad/vertico")
  await waitFor(`document.querySelector('#count').textContent==='1 package'`)
  assert.equal(await evaluate("document.querySelector('.package').dataset.name"), "minad/vertico")
  await edit("https://codeberg.org/minad/vertico")
  assert.equal(await evaluate("document.querySelector('#query-status').textContent"), "")
  await edit("archived:false fork:false")
  await waitFor(`location.search===''`)
  await openSearch("?q=license:mit")
  const licenseSelector = ".license-group input[type=checkbox]"
  const mitLicense = '.license-group input[value="mit"]'
  await waitFor(`document.querySelectorAll('${licenseSelector}').length > 1`)
  assert.equal(await evaluate(`document.querySelector('${mitLicense}').checked`), true)
  const otherLicense = await evaluate(
    `Array.from(document.querySelectorAll(${JSON.stringify(licenseSelector)})).find(e=>e.value!=='mit').value`,
  )
  await click(`.license-group label:has(input[value="${otherLicense}"])`)
  assert.deepEqual(
    await evaluate(
      `Array.from(document.querySelectorAll(${JSON.stringify(licenseSelector)})).filter(e=>e.checked).map(e=>e.value).sort()`,
    ),
    ["mit", otherLicense].toSorted((a, b) => a.localeCompare(b)),
  )
  const combinedQuery = await evaluate("new URL(location.href).searchParams.get('q')")
  assert.ok(
    combinedQuery.includes("license:mit") && combinedQuery.includes(`license:${otherLicense}`),
  )
  const catalog = JSON.parse(await readFile(path.join(dist, "catalog.json"), "utf8"))
  const expected = catalog.entries.filter((e) =>
    ["mit", otherLicense].some((value) =>
      [value, `${value}-only`, `${value}-or-later`].includes(e.license?.toLowerCase()),
    ),
  ).length
  await waitFor(
    `document.querySelector('#count').textContent==='${expected.toLocaleString("en")} packages'`,
  )
  const licenseScreenshot = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  })
  await writeFile(
    path.join(scratch, "license-multiselect.png"),
    Buffer.from(licenseScreenshot.data, "base64"),
  )
  await reload()
  await waitFor(`document.querySelectorAll('${licenseSelector}:checked').length===2`)
  await evaluate(`document.querySelector('${mitLicense}').focus()`)
  await settle()
  assert.equal(await evaluate(`document.activeElement.matches('${mitLicense}')`), true)
  await key(" ", "Space", 32)
  assert.equal(await evaluate(`document.querySelector('${mitLicense}').checked`), false)
  await click(`.license-group label:has(input[value="${otherLicense}"])`)
  assert.equal(await evaluate("new URL(location.href).searchParams.get('q')"), "")
  await waitFor(
    `document.querySelector('#count').textContent==='${catalog.entries.length.toLocaleString("en")} packages'`,
  )
  await reload()
  await waitFor(`Boolean(document.querySelector('.package'))`)
  assert.equal(await evaluate("document.querySelector('#query').value"), "")
  assert.equal(await evaluate("new URL(location.href).searchParams.get('q')"), "")
  assert.equal(await evaluate(`document.querySelector('input[name="archived"]').checked`), true)
  assert.equal(await evaluate(`document.querySelector('input[name="fork"]').checked`), true)
  assert.match(await evaluate("document.querySelector('.more').textContent"), /\(30 of [\d,]+\)/)
  await evaluate(
    `(()=>{const el=document.querySelector('aside .disabled-trigger');el.scrollIntoView({block:'center'});document.querySelector('aside input[name="fork"]').focus()})()`,
  )
  await settle()
  await key("Tab", "Tab", 9)
  assert.equal(await evaluate("document.activeElement.matches('aside .disabled-trigger')"), true)
  await waitFor("Boolean(document.querySelector('[role=tooltip]'))")
  assert.match(
    await evaluate("document.querySelector('[role=tooltip]').textContent"),
    /No active filters to clear/,
  )
  await evaluate("document.querySelector('aside .disabled-trigger').blur()")
  await settle()
  const topArchived = catalog.entries
    .filter((e) => e.archived)
    .toSorted((a, b) => b.stars - a.stars)[0]
  assert.ok(topArchived)
  assert.ok(
    await evaluate(
      `Boolean(document.querySelector('.package[data-name=${JSON.stringify(topArchived.name)}]'))`,
    ),
  )
  console.log(
    "License checks passed: legacy URL, pointer and keyboard multiselect, OR results, URL reload, and clearing all licenses.",
  )
  await openSearch("?q=archived:false&sort=name&ref=sample")
  await waitFor(
    `document.querySelector('#sort')?.textContent==='Name A–Z' && Boolean(document.querySelector('.package'))`,
  )
  await click(`.license-group label:has(input[value="${otherLicense}"])`)
  assert.equal(
    await evaluate("new URL(location.href).searchParams.get('q')"),
    `archived:false license:${otherLicense}`,
  )
  await click("#sort")
  await key("Home", "Home", 36)
  await key("ArrowDown", "ArrowDown", 40)
  await key("Enter", "Enter", 13)
  await waitFor(`document.querySelector('#sort')?.textContent==='Recently updated'`)
  assert.equal(await evaluate("new URL(location.href).searchParams.get('sort')"), "updated")
  assert.equal(await evaluate("new URL(location.href).searchParams.get('ref')"), "sample")
  await evaluate(
    "history.pushState({sample:true}, '', '?q=other&sort=name'); dispatchEvent(new PopStateEvent('popstate'))",
  )
  await waitFor(
    `document.querySelector('#query')?.value==='other' && document.querySelector('#sort')?.textContent==='Name A–Z'`,
  )
  await evaluate("history.back()")
  await waitFor(
    `document.querySelector('#query')?.value.startsWith('archived:false') && document.querySelector('#sort')?.textContent==='Recently updated'`,
  )
  await openSearch("?open=minad%2Fvertico")
  await waitFor(
    `Boolean(document.querySelector('.package[data-name="minad/vertico"][data-expanded]'))`,
  )
  assert.equal(await evaluate("location.search"), "?open=minad%2Fvertico")
  await click('.package[data-name="minad/vertico"] .repo-trigger')
  await waitFor(`!document.querySelector('.package[data-name="minad/vertico"][data-expanded]')`)
  assert.equal(await evaluate("location.search"), "")
  await evaluate(
    "history.pushState({sample:true}, '', '?q=user:minad&open=minad%2Fvertico'); dispatchEvent(new PopStateEvent('popstate'))",
  )
  await waitFor(
    `Boolean(document.querySelector('.package[data-name="minad/vertico"][data-expanded]'))`,
  )

  console.log(
    "Shareable search checks passed: URL sort, open rows, keyboard selection, Back, and preserved query filters.",
  )
  await openSearch("?q=package:annotation")
  await waitFor(
    `document.querySelector('.package[data-name="agda/agda"]') && document.querySelector('#count').textContent==='1 package'`,
  )
  await click('.package[data-name="agda/agda"] .repo-trigger')
  const melpaOptions = ':vc (:url "https://github.com/agda/agda" :lisp-dir "src/data/emacs-mode")'
  assert.equal(
    await evaluate("document.querySelector('pre code').textContent"),
    `(leaf annotation\n  ${melpaOptions})`,
  )
  const melpa = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  })
  await writeFile(
    path.join(scratch, "melpa-catalog-preview.png"),
    Buffer.from(melpa.data, "base64"),
  )
  await evaluate(
    `Object.defineProperty(navigator, 'clipboard', {configurable:true,value:{writeText:async text=>{window.copiedSnippet=text}}})`,
  )
  for (const format of ["leaf", "use-package"]) {
    await click(`.snippet-switch button:${format === "leaf" ? "first" : "last"}-child`)
    await click(".copy")
    assert.deepEqual(
      await evaluate("[document.querySelector('pre code').textContent, window.copiedSnippet]"),
      [`(${format} annotation\n  ${melpaOptions})`, `(${format} annotation\n  ${melpaOptions})`],
    )
  }
  await edit("repo:agda/agda eri")
  assert.equal(
    await evaluate("document.querySelector('pre code').textContent"),
    `(use-package eri\n  ${melpaOptions})`,
  )
  assert.equal(await evaluate("document.querySelector('.copy').textContent"), "Copy")
  console.log(
    "Browser displayed and copied both MELPA snippet formats and switched from annotation to eri.",
  )
  await openSearch("?q=2048-game")
  await waitFor(`document.querySelector('.prefix-status')?.textContent.includes('is in use')`)
  await click(".prefix-status button")
  assert.match(
    await evaluate("document.querySelector('.prefix-status li').textContent"),
    /2048-game.*MELPA/,
  )
  await key(" ", "Space", 32)
  const prefixExpanded =
    "document.querySelector('.prefix-status button').getAttribute('aria-expanded')"
  assert.equal(await evaluate(prefixExpanded), "false")
  await key(" ", "Space", 32)
  assert.equal(await evaluate(prefixExpanded), "true")
  assert.match(
    await evaluate("document.querySelector('.prefix-status li').textContent"),
    /2048-game.*MELPA/,
  )
  await click('.package[data-name="2048-game"] .repo-trigger')
  const disabled = '.package[data-name="2048-game"] .code-block'
  assert.equal(
    await evaluate(`document.querySelector('${disabled} pre').getAttribute('aria-disabled')`),
    "true",
  )
  assert.equal(
    await evaluate(`document.querySelector('${disabled} pre').getAttribute('aria-label')`),
    "Installation code",
  )
  assert.match(
    await evaluate(`document.querySelector('${disabled} code').textContent`),
    /hg.*requires Git/,
  )
  await evaluate(
    `Object.defineProperty(navigator, 'clipboard', {configurable:true,value:{writeText:async text=>{window.copiedSnippet=text}}})`,
  )
  await click(`${disabled} .copy`)
  assert.equal(await evaluate("window.copiedSnippet ?? null"), null)
  await evaluate(
    `(()=>{const el=document.querySelector('${disabled} .disabled-trigger');el.scrollIntoView({block:'center'});document.querySelector('${disabled} .snippet-switch button:last-child').focus()})()`,
  )
  await settle()
  await key("Tab", "Tab", 9)
  assert.equal(
    await evaluate(`document.activeElement.matches('${disabled} .copy, ${disabled} pre')`),
    false,
  )
  assert.equal(
    await evaluate(`document.activeElement.matches('${disabled} .disabled-trigger')`),
    true,
  )
  await waitFor("Boolean(document.querySelector('[role=tooltip]'))")
  assert.match(
    await evaluate("document.querySelector('[role=tooltip]').textContent"),
    /hg.*requires Git/,
  )
  await evaluate(`document.querySelector('${disabled} .disabled-trigger').blur()`)
  await settle()
  const archivesScreenshot = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  })
  await writeFile(
    path.join(scratch, "elispore-archive-prefix.png"),
    Buffer.from(archivesScreenshot.data, "base64"),
  )
  await click('label:has(input[value="gnu-elpa"])')
  assert.match(await evaluate("new URL(location.href).searchParams.get('q')"), /source:gnu-elpa/)
  assert.match(await evaluate("document.querySelector('.prefix-status').textContent"), /is in use/)
  await edit("elispore-unassigned-prefix-browser-test")
  assert.match(
    await evaluate("document.querySelector('.prefix-status').textContent"),
    /is free in this catalog/,
  )
  await edit("ada-mode archived:false")
  await waitFor(`Boolean(document.querySelector('.package[data-name="ada-mode"]'))`)
  await click('.package[data-name="ada-mode"] .repo-trigger')
  assert.deepEqual(
    await evaluate(
      `Array.from(document.querySelector('.package[data-name="ada-mode"] .metadata').querySelectorAll('dd')).slice(2,4).map(e=>e.textContent)`,
    ),
    ["Not available", "Not available"],
  )
  await click(".method-switch button:last-child")
  assert.equal(
    await evaluate("document.querySelector('.code-block code').textContent"),
    "(leaf ada-mode\n  :ensure t)",
  )
  console.log(
    "Archive checks passed: global prefix status, source filter, disabled copy by pointer and keyboard, and ELPA :ensure.",
  )
  await openSearch("?q=repo:minad/vertico")
  await waitFor(
    `document.querySelector('.package') && document.querySelector('#count').textContent==='1 package'`,
  )
  await settle()
  assert.equal(
    await evaluate(
      `document.body.textContent.includes('PROTOTYPE')||document.body.textContent.includes('Round 02')||document.body.textContent.includes('Compare designs')`,
    ),
    false,
  )
  assert.equal(
    await evaluate(
      `(()=>{const r=document.createRange();r.selectNodeContents(document.querySelector('.repo-name'));const s=getSelection();s.removeAllRanges();s.addRange(r);const text=s.toString();s.removeAllRanges();return text})()`,
    ),
    "minad/vertico",
  )
  assert.equal(
    await evaluate(`document.querySelector('.avatar-link img').getAttribute('src')`),
    "https://github.com/minad.png?size=80",
  )
  await evaluate(`document.querySelector('[data-owner=minad]').click()`)
  await settle()
  assert.ok(await evaluate(`document.querySelector('#query').value.includes('user:minad')`))
  assert.equal(
    await evaluate(`document.querySelector('.package').hasAttribute('data-expanded')`),
    false,
  )
  await edit("user:minad")
  await waitFor(`document.querySelectorAll('.package').length>1`)
  const measure = () =>
    evaluate(
      `(()=>{const s=document.querySelector('.package > .package-row'),r=s.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})()`,
    )
  const firstName = await evaluate(`document.querySelector('.package').dataset.name`)
  const secondName = await evaluate(`document.querySelectorAll('.package')[1].dataset.name`)
  const before = await measure()
  for (const isExpanded of [true, false, true]) {
    await evaluate(`document.querySelector('.package > .package-row').click()`)
    await settle()
    assert.equal(
      await evaluate(`document.querySelector('.package').hasAttribute('data-expanded')`),
      isExpanded,
    )
    assert.deepEqual(
      await evaluate(`new URL(location.href).searchParams.getAll('open')`),
      isExpanded ? [firstName] : [],
    )
    if (isExpanded) {
      const rotation = await evaluate(
        `(()=>{const m=new DOMMatrix(getComputedStyle(document.querySelector('.chevron')).transform);return [m.a,m.b,m.c,m.d]})()`,
      )
      assert.ok(rotation.every((value, i) => Math.abs(value - [-1, 0, 0, -1][i]) < 0.001))
    }
    const after = await measure()
    for (const metric of Object.keys(before))
      assert.ok(Math.abs(before[metric] - after[metric]) < 0.01, `${metric} changed on toggle`)
  }
  await evaluate(`document.querySelectorAll('.package > .package-row')[1].click()`)
  await settle()
  assert.equal(await evaluate(`document.querySelectorAll('.package[data-expanded]').length`), 2)
  assert.deepEqual(await evaluate(`new URL(location.href).searchParams.getAll('open')`), [
    firstName,
    secondName,
  ])
  await edit("repo:minad/consult")
  await evaluate(`document.querySelector('.package > .package-row').click()`)
  await settle()
  const topic = await evaluate(`document.querySelector('.package .topic').dataset.topic`)
  await click(".package .topic")
  assert.ok(
    await evaluate(
      `document.querySelector('#query').value.includes(${JSON.stringify("topic:")} + ${JSON.stringify(topic)})`,
    ),
  )
  assert.equal(await evaluate(`document.querySelectorAll('.package[data-expanded]').length`), 1)
  assert.equal(
    await evaluate(
      `[...document.querySelectorAll('.category')].find(b=>b.textContent.startsWith(${JSON.stringify(topic.charAt(0).toUpperCase() + topic.slice(1).replaceAll("-", " "))})).getAttribute('aria-pressed')`,
    ),
    "true",
  )
  await edit("repo:minad/consult")
  await evaluate(`document.querySelector('.package .topic').focus()`)
  await key("Enter", "Enter", 13)
  assert.ok(
    await evaluate(
      `document.querySelector('#query').value.includes(${JSON.stringify("topic:" + topic)})`,
    ),
  )
  assert.equal(await evaluate(`document.querySelectorAll('.package[data-expanded]').length`), 1)
  const topicsImage = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  })
  await writeFile(path.join(scratch, "topics-desktop.png"), Buffer.from(topicsImage.data, "base64"))
  await edit("user:minad")
  await click('[data-category="Org mode"]')
  await settle()
  assert.ok(await evaluate(`document.querySelector('#query').value.includes('topic:org-mode')`))
  await edit("user:minad stars:>=1500")
  assert.equal(
    await evaluate(
      `document.querySelector('[data-category="All packages"]').getAttribute('aria-pressed')`,
    ),
    "true",
  )
  await edit("nonsense:unknown")
  assert.equal(
    await evaluate(`document.querySelector('#query').getAttribute('aria-invalid')`),
    "true",
  )
  assert.equal(
    await evaluate(`document.querySelector('#query-status').getAttribute('role')`),
    "alert",
  )
  await edit("repo:minad/vertico")
  await evaluate(`document.querySelector('.package > .package-row').click()`)
  await settle()
  if (!(await evaluate("document.querySelector('.package').hasAttribute('data-expanded')")))
    await evaluate("document.querySelector('.package > .package-row').click()")
  await settle()
  await waitFor("document.querySelector('.avatar-link img').naturalWidth > 0")
  await evaluate(`document.querySelector('.requirements > button').click()`)
  await settle()
  assert.equal(
    await evaluate(`document.querySelector('.requirements').hasAttribute('data-expanded')`),
    true,
  )
  assert.equal(
    await evaluate(`document.querySelector('.package').hasAttribute('data-expanded')`),
    true,
  )
  await evaluate(`document.querySelector('.requirements > button').click()`)
  await settle()
  assert.equal(
    await evaluate("document.querySelector('pre code').textContent"),
    '(leaf vertico\n  :vc (:url "https://github.com/minad/vertico"))',
  )
  assert.equal(
    await evaluate(
      `String(document.querySelector('.snippet-switch button').hasAttribute('data-selected'))`,
    ),
    "true",
  )
  const snippetRow = await measure()
  await evaluate(`document.querySelector('.snippet-switch button').focus()`)
  await key("ArrowRight", "ArrowRight", 39)
  await key(" ", "Space", 32)
  await settle()
  const selectedCode = '(use-package vertico\n  :vc (:url "https://github.com/minad/vertico"))'
  assert.equal(await evaluate("document.querySelector('pre code').textContent"), selectedCode)
  assert.equal(
    await evaluate(
      `String(document.querySelectorAll('.snippet-switch button')[1].hasAttribute('data-selected'))`,
    ),
    "true",
  )
  assert.equal(
    await evaluate(`document.querySelector('.package').hasAttribute('data-expanded')`),
    true,
  )
  assert.deepEqual(await measure(), snippetRow)
  await evaluate(
    `Object.defineProperty(navigator, 'clipboard', {configurable:true,value:{writeText:async text=>{window.copiedSnippet=text}}}); document.querySelector('.copy').click()`,
  )
  await settle()
  assert.equal(await evaluate("window.copiedSnippet"), selectedCode)
  assert.equal(await evaluate(`document.querySelector('.copy').textContent`), "Copied")
  await evaluate(`document.querySelector('.snippet-switch button').click()`)
  await settle()
  assert.ok(await evaluate(`document.querySelector('pre code').textContent.startsWith('(leaf ')`))
  assert.equal(await evaluate(`document.querySelector('.copy').textContent`), "Copy")
  await click("#sort")
  await waitFor(`Boolean(document.querySelector('[role=listbox]'))`)
  await key("End", "End", 35)
  await key("Enter", "Enter", 13)
  assert.ok(await evaluate(`document.querySelector('#sort').textContent.includes('Name A–Z')`))
  assert.equal(await evaluate(`document.activeElement.id`), "sort")
  await click("#sort")
  await key("Escape", "Escape", 27)
  assert.equal(await evaluate(`document.querySelector('[role=listbox]')`), null)
  await click("fieldset .check .checkbox-mark")
  assert.ok(await evaluate(`document.querySelector('#query').value.includes('pushed:')`))
  await edit("repo:minad/vertico")
  await evaluate(`document.querySelector('.repo-trigger').focus()`)
  await key("Enter", "Enter", 13)
  assert.equal(
    await evaluate(`document.querySelector('.package').hasAttribute('data-expanded')`),
    false,
  )
  await key("Enter", "Enter", 13)
  assert.equal(
    await evaluate(`document.querySelector('.package').hasAttribute('data-expanded')`),
    true,
  )
  await waitFor(`Boolean(document.querySelector('.check-score'))`)
  assert.deepEqual(
    await evaluate(
      `[...document.querySelectorAll('input,select,textarea')].filter((e) => !e.id && !e.name).map((e) => e.outerHTML)`,
    ),
    [],
  )
  const checksReport = JSON.parse(await readFile(path.join(dist, "checks.json"), "utf8"))
  const vertico = checksReport.results["melpa/vertico"]
  const requiredRules = checksReport.rules.filter(
    (rule) => rule.level === "required" && !(vertico.skipped ?? []).includes(rule.id),
  )
  const requiredPassed = requiredRules.filter((rule) => !vertico.failed.includes(rule.id)).length
  assert.equal(
    await evaluate(`document.querySelector('.check-score').getAttribute('aria-label')`),
    `${requiredPassed} of ${requiredRules.length} required package checks pass`,
  )
  assert.equal(
    await evaluate(`document.querySelector('.package-checks h3').textContent`),
    "Package checks",
  )
  const verticoPackages = ["melpa/vertico", "gnu-elpa/vertico", "nongnu-elpa/vertico"]
    .map((pkgKey) => checksReport.results[pkgKey])
    .filter((result) => result && result.error === undefined)
  const shownRequired = checksReport.rules.filter(
    (rule) => rule.level === "required" && verticoPackages.some((result) => applies(result, rule)),
  )
  const failingRequired = shownRequired.filter((rule) =>
    verticoPackages.some((result) => applies(result, rule) && result.failed.includes(rule.id)),
  )
  assert.match(
    await evaluate(`document.querySelector('.checked-package').textContent`),
    /^MELPA \/ vertico.+required checks pass$/,
  )
  assert.ok(
    await evaluate(
      `[...document.querySelectorAll('.checked-package')].some((e) => e.textContent.endsWith('${requiredPassed} of ${requiredRules.length} required checks pass'))`,
    ),
  )
  assert.deepEqual(
    await evaluate(
      `[...document.querySelectorAll('.package-checks table[aria-label="Failing required checks"] tbody th a')].map((a) => a.textContent)`,
    ),
    failingRequired.map((rule) => rule.title),
  )
  assert.equal(
    await evaluate(
      `document.querySelector('.package-checks table[aria-label="Failing required checks"] tbody th a')?.getAttribute('href') ?? null`,
    ),
    failingRequired.length ? `${base}about/#rule-${failingRequired[0].id}` : null,
  )
  const passingButton = ".package-checks .check-group:not(.check-advice) > button"
  assert.equal(
    await evaluate(`document.querySelector('${passingButton}').textContent`),
    `${shownRequired.length - failingRequired.length} passing checks`,
  )
  await click(passingButton)
  await waitFor(
    `document.querySelector('.package-checks .check-group:not(.check-advice)').hasAttribute('data-expanded')`,
  )
  assert.equal(
    await evaluate(
      `document.querySelectorAll('.package-checks table[aria-label="Passing required checks"] tbody tr').length`,
    ),
    shownRequired.length - failingRequired.length,
  )
  const verticoAdvice = checksReport.rules.filter(
    (rule) =>
      rule.level === "advice" && verticoPackages.some((result) => result.failed.includes(rule.id)),
  )
  if (verticoAdvice.length) {
    const adviceButton = ".package-checks .check-advice > button"
    assert.equal(
      await evaluate(`document.querySelector('${adviceButton}').textContent`),
      `melpazoid advice (${verticoAdvice.length})`,
    )
    await click(adviceButton)
    await waitFor(
      `document.querySelector('.package-checks .check-advice').hasAttribute('data-expanded')`,
    )
    assert.equal(
      await evaluate(
        `document.querySelectorAll('.package-checks table[aria-label="melpazoid advice"] tbody tr').length`,
      ),
      verticoAdvice.length,
    )
    assert.equal(
      await evaluate(
        `document.querySelectorAll('.package-checks .check-advice .check-fail').length`,
      ),
      0,
    )
    await evaluate(`document.querySelector('${adviceButton}').focus()`)
    await key("Enter", "Enter", 13)
    await waitFor(
      `!document.querySelector('.package-checks .check-advice').hasAttribute('data-expanded')`,
    )
  } else {
    assert.ok(
      await evaluate(`Boolean(document.querySelector('.package-checks .check-advice-none'))`),
    )
  }
  await waitFor(
    `document.querySelector('.checked-version').textContent===${JSON.stringify(vertico.version)}`,
  )
  const screens = path.join(scratch, "screens")
  await mkdir(screens, { recursive: true })
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "light" }],
  })
  await evaluate(`window.scrollTo(0,0)`)
  await settle()
  const checksDesktop = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  })
  await writeFile(
    path.join(screens, "elispore-checks-light.png"),
    Buffer.from(checksDesktop.data, "base64"),
  )
  const image = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  })
  await writeFile(path.join(scratch, "production-desktop.png"), Buffer.from(image.data, "base64"))
  await setViewport(390, 844, true)
  await settle()
  assert.ok(await evaluate(`document.documentElement.scrollWidth<=390`))
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('aside')).display`), "none")
  assert.ok(
    await evaluate(
      `Boolean(document.querySelector('.check-score')) && Boolean(document.querySelector('.package-checks'))`,
    ),
  )
  await evaluate(
    `window.scrollTo(0, document.querySelector('.package-row').getBoundingClientRect().top + window.scrollY - 70)`,
  )
  await settle()
  const checksMobile = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  })
  await writeFile(
    path.join(screens, "elispore-checks-mobile.png"),
    Buffer.from(checksMobile.data, "base64"),
  )
  await click("#mobile-filter")
  await settle()
  assert.equal(
    await evaluate(`document.querySelector('#mobile-filter').getAttribute('aria-expanded')`),
    "true",
  )
  assert.ok(
    await evaluate(
      `Boolean(document.querySelector('[role=dialog][aria-label="Package filters"]'))`,
    ),
  )
  const mobileSheet = await evaluate(`(() => {
    const overlay = document.querySelector('.filter-overlay')
    const dialog = document.querySelector('.filter-dialog')
    const content = document.querySelector('.sheet-content')
    content.scrollTop = content.scrollHeight
    const forkInput = content.querySelector('input[name="fork"]')
    const forkLabel = forkInput.closest('label')
    const clearButton = content.querySelector('.clear')
    const contentRect = content.getBoundingClientRect()
    const inputRect = forkInput.getBoundingClientRect()
    const labelRect = forkLabel.getBoundingClientRect()
    const clearRect = clearButton.getBoundingClientRect()
    return {
      overlayOverflow: overlay.scrollHeight - overlay.clientHeight,
      dialogBottom: dialog.getBoundingClientRect().bottom,
      innerHeight: window.innerHeight,
      scrollTop: content.scrollTop,
      inputInsideLabel: inputRect.top >= labelRect.top - 2 && inputRect.bottom <= labelRect.bottom + 2,
      clearVisible: clearRect.top >= contentRect.top && clearRect.bottom <= contentRect.bottom + 1,
    }
  })()`)
  assert.equal(mobileSheet.overlayOverflow, 0)
  assert.ok(mobileSheet.dialogBottom <= mobileSheet.innerHeight + 1)
  assert.ok(mobileSheet.scrollTop > 0)
  assert.equal(mobileSheet.inputInsideLabel, true)
  assert.equal(mobileSheet.clearVisible, true)
  await click('[role=dialog] label:has(input[name="fork"])')
  assert.equal(
    await evaluate(`document.querySelector('#query').value.includes('fork:false')`),
    true,
  )
  assert.ok(
    await evaluate(
      `Math.abs(document.querySelector('.sheet-content').scrollTop - ${mobileSheet.scrollTop}) <= 2`,
    ),
  )
  await click('[role=dialog] label:has(input[name="fork"])')
  await evaluate(`document.querySelector('.sheet-content').scrollTop = 0`)
  await settle()
  await click('[role=dialog] [data-category="Themes"]')
  assert.ok(await evaluate(`document.querySelector('#query').value.includes('topic:theme')`))
  await waitFor(
    `/^Show (?!1 )[\\d,]+ packages$/.test(document.querySelector('.show-results').textContent)`,
  )
  await key("Escape", "Escape", 27)
  assert.equal(await evaluate(`document.querySelector('[role=dialog]')`), null)
  assert.equal(await evaluate(`document.activeElement.id`), "mobile-filter")
  await edit('language:"Emacs')
  await click("#mobile-filter")
  await waitFor(`Boolean(document.querySelector('[role=dialog] .sheet-error[role=alert]'))`)
  await click("[role=dialog] .edit-query-button")
  await waitFor(
    `document.querySelector('[role=dialog]') === null && document.activeElement?.id === 'query'`,
  )
  await edit("repo:minad/vertico")
  await click("#mobile-filter")
  await waitFor(`document.querySelector('.show-results')?.textContent==='Show 1 package'`)
  await click(".show-results")
  await settle()
  await evaluate(
    `document.querySelectorAll('.snippet-switch button')[1].click(); document.querySelector('.code-block').scrollIntoView({block:'center'})`,
  )
  await settle()
  assert.equal(await evaluate("document.querySelector('pre code').textContent"), selectedCode)
  assert.ok(await evaluate(`document.documentElement.scrollWidth<=390`))
  const mobile = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  })
  await writeFile(path.join(scratch, "production-mobile.png"), Buffer.from(mobile.data, "base64"))
  const shots = path.join(scratch, "shots")
  await mkdir(shots, { recursive: true })
  async function screenshot(name) {
    const result = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    })
    await writeFile(path.join(shots, name + ".png"), Buffer.from(result.data, "base64"))
  }
  await evaluate("window.scrollTo(0,0)")
  await settle()
  await screenshot("elispore-header-mobile")
  await click(".about-link")
  await waitFor(`document.querySelector('#why-elispore') && location.pathname==='${base}about/'`)
  await waitFor(
    `document.querySelectorAll('.about-rule').length===${checksReport.rules.filter((rule) => rule.level === "required").length}`,
  )
  assert.equal(
    await evaluate(`document.querySelectorAll('.rule-sources li').length`),
    checksReport.rules
      .filter((rule) => rule.level === "required")
      .reduce((count, rule) => count + rule.sources.length, 0),
  )
  assert.equal(
    await evaluate(`document.querySelectorAll('.advice-table tbody tr').length`),
    checksReport.rules.filter((rule) => rule.level === "advice").length,
  )
  assert.equal(await evaluate("document.querySelector('h1').textContent"), "About Elispore")
  assert.ok(await evaluate("document.documentElement.scrollWidth<=390"))
  assert.ok(
    await evaluate(`document.querySelector('.about-page').textContent.includes('up to 200')`),
  )
  await screenshot("elispore-about-mobile")
  const anchoredRule = checksReport.rules.filter((rule) => rule.level === "required").at(-1)
  await send("Page.navigate", { url: `${site}about/#rule-${anchoredRule.id}` })
  await waitFor(`Boolean(document.getElementById('rule-${anchoredRule.id}'))`)
  await waitFor(
    `Math.abs(document.getElementById('rule-${anchoredRule.id}').getBoundingClientRect().top) < 120`,
  )
  assert.equal(
    await evaluate(`document.querySelector('#rule-${anchoredRule.id} h4').textContent`),
    anchoredRule.title,
  )
  const marginalia = checksReport.results["melpa/marginalia"]
  const marginaliaRules = checksReport.rules.filter(
    (rule) => rule.level === "required" && !(marginalia.skipped ?? []).includes(rule.id),
  )
  const marginaliaPerfect = marginaliaRules.every((rule) => !marginalia.failed.includes(rule.id))
  await openSearch("?q=" + encodeURIComponent("repo:minad/marginalia"))
  await waitFor(`Boolean(document.querySelector('.check-score'))`)
  assert.equal(
    await evaluate(
      `document.querySelector('.check-score').classList.contains('check-score-perfect')`,
    ),
    marginaliaPerfect,
  )
  if (marginaliaPerfect)
    assert.equal(
      await evaluate(`document.querySelector('.check-score').getAttribute('aria-label')`),
      `All ${marginaliaRules.length} required package checks pass`,
    )
  await click(".repo-trigger")
  await waitFor(`Boolean(document.querySelector('.package-checks'))`)
  assert.equal(
    await evaluate(`Boolean(document.querySelector('.checks-perfect[role=status]'))`),
    marginaliaPerfect &&
      ["gnu-elpa/marginalia", "nongnu-elpa/marginalia"].every((pkgKey) => {
        const result = checksReport.results[pkgKey]
        return (
          !result ||
          result.error !== undefined ||
          checksReport.rules.every(
            (rule) =>
              rule.level !== "required" ||
              (result.skipped ?? []).includes(rule.id) ||
              !result.failed.includes(rule.id),
          )
        )
      }),
  )
  await open(site + "about/")
  await waitFor(`Boolean(document.querySelector('#why-elispore'))`)
  const aboutHead = await evaluate(`({
    title: document.title,
    canonical: Array.from(document.head.querySelectorAll('link[rel="canonical"]'), link => link.href),
    description: document.head.querySelector('meta[name="description"]').content,
    ogDescription: document.head.querySelector('meta[property="og:description"]').content,
    type: document.head.querySelector('meta[property="og:type"]').content,
    image: document.head.querySelector('meta[property="og:image"]').content,
    graph: Array.from(document.head.querySelectorAll('script[type="application/ld+json"]'), script =>
      JSON.parse(script.textContent)["@graph"].map(node => node["@type"]))
  })`)
  const aboutDescription =
    "How Elispore collects Emacs packages from MELPA, GNU ELPA, NonGNU ELPA, and GitHub, and which package checks it runs."
  assert.deepEqual(aboutHead, {
    title: "About | Elispore",
    canonical: ["https://s.conao3.com/tools/elispore/about/"],
    description: aboutDescription,
    ogDescription: aboutDescription,
    type: "article",
    image: "https://s.conao3.com/tools/elispore/og/about.png",
    graph: [["WebPage", "BreadcrumbList"]],
  })
  await load(() => click(".back-link"), mounted)
  await setViewport(1440, 1200)
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "light" }],
  })
  await settle()
  await screenshot("elispore-header-desktop")
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "dark" }],
  })
  await settle()
  await screenshot("elispore-header-dark")
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "light" }],
  })
  await settle()
  await evaluate("document.querySelector('.about-link').focus()")
  await key("Enter", "Enter", 13)
  await waitFor(`Boolean(document.querySelector('#why-elispore'))`)
  await screenshot("elispore-about-light")
  await open(site + "about/")
  await waitFor(`Boolean(document.querySelector('#why-elispore'))`)
  assert.equal(
    await evaluate(`document.querySelector('.about-link').getAttribute('aria-current')`),
    "page",
  )
  assert.equal(
    await evaluate(
      `document.querySelector('a[href="https://github.com/melpa/melpa/blob/master/CONTRIBUTING.org#using-ai"]').textContent`,
    ),
    "MELPA’s AI guidelines",
  )
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "dark" }],
  })
  await settle()
  await screenshot("elispore-about-dark")
  const report = JSON.parse(await readFile(path.join(dist, "checks.json"), "utf8"))
  const failedEntry = catalog.entries.find(
    (entry) =>
      entry.sources?.length === 1 &&
      entry.sources[0] === "github" &&
      report.results[`github/${entry.name}`]?.error,
  )
  assert.ok(failedEntry)
  await openSearch("?q=" + encodeURIComponent(`repo:${failedEntry.name}`))
  await waitFor(`Boolean(document.querySelector('.repo-trigger'))`)
  await click(".repo-trigger")
  await waitFor(`Boolean(document.querySelector('.check-error'))`)
  assert.match(
    await evaluate(`document.querySelector('.check-error').textContent`),
    /Could not run checks:/,
  )
  assert.equal(await evaluate(`document.querySelector('.check-score')`), null)
  assertNoErrors("search and about pages")
  console.log(
    "Package checks passed: required score, all-pass celebration, required rules, advice disclosure by pointer and keyboard, versions, about rule lists, and error results.",
  )
  console.log(
    "Browser checks passed: production chrome, repository copy, avatars, owner/topic query sync, accordion stability, multiple expansion, errors, mobile filters, About pointer/keyboard navigation, direct about load, and light/dark screenshots.",
  )
  async function checkMobileHeaders() {
    for (const width of [375, 360, 320]) {
      await setViewport(width, 740, true)
      for (const page of ["", "about/", "packages/", "packages/magit/"]) {
        await open(site + page, page ? "true" : mounted)
        const layout = await evaluate(`(() => {
          const box = (element) => {
            const { left, right, top, bottom, width } = element.getBoundingClientRect()
            return { left, right, top, bottom, width }
          }
          return {
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            header: box(document.querySelector('header')),
            brand: document.querySelector('.brand').scrollWidth - document.querySelector('.brand').clientWidth,
            links: [...document.querySelectorAll('header a:not(.skip-link)')]
              .filter((link) => link.offsetParent)
              .map((link) => ({ name: link.ariaLabel ?? link.textContent.trim(), ...box(link) })),
            icon: box(document.querySelector('header .source-link svg')),
            skip: box(document.querySelector('header .skip-link')),
            letters: [...document.querySelectorAll('.letter-nav a')].map(box),
          }
        })()`)
        const place = `/${page} at ${width}px`
        assert.ok(layout.overflow <= 0, `${place} overflows by ${layout.overflow}px`)
        assert.ok(layout.brand <= 0, `${place} clips the brand`)
        assert.ok(layout.skip.width <= 1, `${place} hides the skip link`)
        assert.equal(layout.letters.length > 20, page === "packages/", place)
        for (const { left, right } of layout.letters)
          assert.ok(left >= 0 && right <= width, `a letter link is outside ${place}`)
        assert.deepEqual(
          layout.links.map(({ name }) => name),
          ["Elispore home", "Packages", "About & rules", "Source on GitHub"],
          place,
        )
        for (const { name, ...rect } of [
          ...layout.links,
          { name: "GitHub icon", ...layout.icon },
        ]) {
          assert.ok(rect.width > 0 && rect.left >= 0 && rect.right <= width, `${name} on ${place}`)
          assert.ok(
            rect.top >= layout.header.top && rect.bottom <= layout.header.bottom,
            `${name} is outside the header row on ${place}`,
          )
        }
        for (const [index, link] of layout.links.slice(1).entries())
          assert.ok(link.left >= layout.links[index].right, `${link.name} overlaps on ${place}`)
      }
      await openSearch()
      await screenshot(`elispore-header-${width}`)
    }
    await setViewport(1440, 1200)
    assertNoErrors("mobile headers")
    console.log("Mobile header checks passed at 375px, 360px and 320px on four pages.")
  }

  async function checkSkipLinks() {
    const active = `(() => {
      const element = document.activeElement
      const { left, right, top, bottom, width } = element.getBoundingClientRect()
      return { skip: element.matches('header > .skip-link'), text: element.textContent, left, right, top, bottom, width }
    })()`
    for (const width of [1440, 320]) {
      await setViewport(width, 900, width === 320)
      for (const page of ["", "about/", "packages/", "packages/magit/"]) {
        const place = `/${page} at ${width}px`
        await open(site + page, page ? "document.readyState === 'complete'" : mounted)
        await key("Tab", "Tab", 9)
        const link = await evaluate(active)
        assert.equal(link.skip, true, `the first Tab on ${place}`)
        assert.equal(link.text, page ? "Skip to content" : "Skip to search")
        assert.ok(link.width > 80 && link.left >= 0 && link.right <= width, place)
        assert.ok(link.top >= 0 && link.bottom <= 56, place)
        assert.ok(await evaluate("document.documentElement.scrollWidth <= window.innerWidth"))
        if (page === "") await screenshot(`elispore-skip-link-${width}`)
        await key("Enter", "Enter", 13)
        await waitFor(`document.activeElement.id==='${page ? "main" : "query"}'`)
        assert.equal(await evaluate("location.hash"), page ? "#main" : "")
        if (page) {
          await key("Tab", "Tab", 9)
          assert.ok(
            await evaluate(
              "document.activeElement.id !== 'main' && document.activeElement.closest('#main') !== null",
            ),
            `the Tab after the skip link on ${place}`,
          )
        }
      }
    }
    await setViewport(1440, 1200)
    assertNoErrors("skip links")
    console.log("Skip links passed: first Tab stop on four pages at 1440px and 320px.")
  }

  async function checkOpenRowsAmongMany() {
    const rows = () =>
      evaluate("[...document.querySelectorAll('.package')].map((row) => row.dataset.name)")
    const more = "document.querySelector('.more').textContent"
    const isOpen = (name) =>
      evaluate(
        `document.querySelector('.package[data-name="${name}"]').hasAttribute('data-expanded')`,
      )
    const byName = "document.querySelector('#sort')?.textContent==='Name A–Z'"
    const loaded = "document.querySelectorAll('.package').length >= 30"
    // The details arrive in their own chunk and move the button below them.
    const detailed = "Boolean(document.querySelector('.package[data-expanded] .installation'))"
    await openSearch("?sort=name")
    await waitFor(`${byName} && ${loaded}`)
    await click(".more")
    const sorted = await rows()
    assert.equal(sorted.length, 60)
    assert.ok(!sorted.includes("magit/magit"))

    async function checkMagit() {
      await waitFor(
        `${byName} && document.querySelector('.package')?.dataset.name==='${sorted[0]}'`,
      )
      await waitFor(detailed)
      await settle()
      assert.deepEqual(await rows(), [...sorted.slice(0, 30), "magit/magit"])
      assert.equal(await isOpen("magit/magit"), true)
      assert.match(await evaluate(more), /\(31 of [\d,]+\)/)
      await click(".more")
      assert.deepEqual(await rows(), [...sorted, "magit/magit"])
      assert.match(await evaluate(more), /\(61 of [\d,]+\)/)
    }
    await openSearch()
    await waitFor(`Boolean(document.querySelector('.package[data-name="magit/magit"]'))`)
    await click('.package[data-name="magit/magit"] .repo-trigger')
    assert.equal(await isOpen("magit/magit"), true)
    await click("#sort")
    await key("End", "End", 35)
    await key("Enter", "Enter", 13)
    await checkMagit()
    await openSearch("?sort=name&open=magit%2Fmagit")
    await checkMagit()

    // The next page includes this row.
    await openSearch(`?sort=name&open=${encodeURIComponent(sorted[45])}`)
    await waitFor(`${byName} && document.querySelectorAll('.package').length === 31`)
    await waitFor(detailed)
    await settle()
    assert.deepEqual(await rows(), [...sorted.slice(0, 30), sorted[45]])
    await click(".more")
    assert.deepEqual(await rows(), sorted)
    assert.equal(await isOpen(sorted[45]), true)

    await openSearch("?q=user:minad&sort=name&open=minad%2Fvertico")
    await waitFor(`${byName} && Boolean(document.querySelector('.package[data-expanded]'))`)
    const names = await rows()
    assert.equal(new Set(names).size, names.length)
    const total = await evaluate("parseInt(document.querySelector('#count').textContent, 10)")
    assert.equal(await evaluate("Boolean(document.querySelector('.more'))"), names.length < total)
    assertNoErrors("open rows among many results")
    console.log("Open rows passed: 31 rows after a sort or a direct load, and each row once.")
  }

  async function checkPackageCopy() {
    await open(site + "packages/magit/", "document.readyState === 'complete'")
    await evaluate(
      `Object.defineProperty(navigator, 'clipboard', {configurable:true,value:{writeText:async text=>{window.copiedSnippet=text}}})`,
    )
    const state = `[[...document.querySelectorAll('[data-copy]')].slice(0, 2).map((button) => button.textContent), document.querySelector('[data-copy-status]').textContent]`
    const [first, second] = [1, 2].map((n) => `.package-code:nth-of-type(${n}) [data-copy]`)
    assert.equal(
      await evaluate(
        `(()=>{const e=document.querySelector('[data-copy-status]');return e.getAttribute('aria-live')+' '+e.getAttribute('role')+' '+e.getBoundingClientRect().width})()`,
      ),
      "polite status 1",
    )
    assert.deepEqual(await evaluate(state), [["Copy", "Copy"], ""])
    await click(first)
    assert.equal(
      await evaluate("window.copiedSnippet"),
      await evaluate("document.querySelector('.package-code code').textContent"),
    )
    assert.deepEqual(await evaluate(state), [["Copied", "Copy"], "Copied to clipboard"])
    await click(second)
    assert.deepEqual(await evaluate(state), [["Copy", "Copied"], "Copied to clipboard"])
    // Another copy starts the time again.
    await new Promise((r) => setTimeout(r, 1200))
    await click(second)
    await new Promise((r) => setTimeout(r, 1200))
    assert.deepEqual(await evaluate(state), [["Copy", "Copied"], "Copied to clipboard"])
    await waitFor(`JSON.stringify(${state})==='[["Copy","Copy"],""]'`)
    assertNoErrors("package page copy")
    console.log("Package page copy passed: status text, one copied button, and reset.")
  }

  async function checkLetterLinks() {
    await open(site + "packages/", "document.readyState === 'complete'")
    await click('.letter-nav a[href="#letter-m"]')
    assert.equal(await evaluate("location.hash"), "#letter-m")
    const top = await evaluate("document.querySelector('#letter-m').getBoundingClientRect().top")
    assert.ok(top >= 56 && top < 120, `the heading is at ${top}px, below the header`)
    assert.equal(await evaluate("document.querySelector('#letter-m').textContent"), "M")
    await evaluate("scrollTo(0, 0)")
    await settle()
    await screenshot("elispore-packages-letters")
    assertNoErrors("letter links")
    console.log("Letter links passed: a jump to a heading below the sticky header.")
  }

  const get = (page) => fetch(site + page, { redirect: "manual" })
  async function checkServer() {
    const checks = await get("checks.json")
    assert.equal(
      checks.headers.get("cache-control"),
      "public, max-age=3600, stale-while-revalidate=86400",
    )
    for (const page of ["checks.json", "", "about/", "packages/", "packages/magit/"])
      assert.equal(
        (await get(page)).headers.get("content-security-policy"),
        "base-uri 'self'; object-src 'none'; frame-ancestors 'none'",
      )
    const html = await (await get("")).text()
    const payloads = [...html.matchAll(/"([^"]*\/assets\/[a-z-]+-[0-9a-f]{8}\.json)"/g)]
    assert.equal(payloads.length, 3)
    for (const [, url] of payloads) {
      const response = await fetch(origin + url, { method: "HEAD" })
      assert.equal(response.status, 200)
      assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable")
    }
    for (const [page, location] of [
      ["about", `${base}about/`],
      ["about/index.html", `${base}about/`],
      ["packages/magit", `${base}packages/magit/`],
    ]) {
      const response = await get(page)
      assert.equal(response.status, 307)
      assert.equal(response.headers.get("location"), location)
    }
    const missing = await get("packages/no-such-package/")
    assert.equal(missing.status, 404)
    assert.match(await missing.text(), /Page not found/)
  }

  /** The names of the prerendered rows, and how many of them have a check score. */
  async function prerendered() {
    const html = await readFile(path.join(dist, "index.html"), "utf8")
    return {
      names: [...html.matchAll(/data-name="([^"]*)" class="package"/g)].map(([, name]) => name),
      scores: [...html.matchAll(/class="check-score[ "]/g)].length,
    }
  }

  async function checkHeldData() {
    const { names, scores } = await prerendered()
    assert.equal(names.length, 30)
    assert.ok(scores >= 25 && scores <= 30, `${scores} prerendered rows have a check score`)
    // Watch every change of the document, and the numbers that the rows format when they render.
    const stop = await inject(`
      window.flashes = []
      window.formatted = []
      const format = Number.prototype.toLocaleString
      Number.prototype.toLocaleString = function (...args) {
        window.formatted.push(Number(this))
        return format.apply(this, args)
      }
      document.addEventListener('DOMContentLoaded', () => {
        const check = () => {
          const count = (selector) => document.querySelectorAll(selector).length
          const seen = [count('.package'), count('.check-score'), count('.skeleton-row')]
          if (seen.join() !== '30,${scores},0') window.flashes.push(seen.join())
        }
        check()
        new MutationObserver(check).observe(document, { childList: true, subtree: true })
      })
    `)
    hold("catalog-search.json", "checks-search.json")
    // Leave the previous page and its rows, so that the log has the requests of one page only.
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 })
    await open("about:blank")
    await new Promise((r) => setTimeout(r, 200))
    requests = []
    await openSearch()
    const visible = `[document.querySelectorAll('.package').length, document.querySelectorAll('.check-score').length, document.querySelectorAll('.skeleton-row').length]`
    assert.deepEqual(await evaluate(visible), [30, scores, 0])
    assert.deepEqual(
      await evaluate("[...document.querySelectorAll('.package')].map((row) => row.dataset.name)"),
      names,
    )
    // The idle preload of the details does not include the checked versions.
    const requested = (name) => requests.some((pathname) => pathname.includes(`/assets/${name}-`))
    for (let i = 0; i < 200 && !requested("package-row-details"); i++)
      await new Promise((r) => setTimeout(r, 25))
    assert.ok(requested("package-row-details"))
    assert.ok(requested("catalog-search") && requested("checks-search"))
    assert.equal(requested("checks-versions"), false)

    await evaluate(
      "document.querySelectorAll('.package').forEach((row) => (row.original = true)); window.formatted = []",
    )
    for (const name of ["checks-search", "catalog-search"]) {
      release(`${name}.json`)
      await waitFor(
        `performance.getEntriesByType('resource').some(({ name, responseEnd }) => name.includes('/assets/${name}-') && responseEnd > 0)`,
      )
      await new Promise((r) => setTimeout(r, 200))
      await settle()
    }
    assert.deepEqual(await evaluate(visible), [30, scores, 0])
    assert.deepEqual(await evaluate("window.flashes"), [])
    assert.equal(
      await evaluate(
        "[...document.querySelectorAll('.package')].every((row) => row.original === true)",
      ),
      true,
    )
    // A row formats its stars whenever it renders. The page formats only its own totals.
    const totals = await evaluate(
      `[...document.querySelectorAll('.catalog-meta span, #count, .more')].flatMap((element) => element.textContent.match(/[\\d,]+/g) ?? []).map((text) => Number(text.replaceAll(',', '')))`,
    )
    const formatted = await evaluate("window.formatted")
    assert.ok(formatted.length > 0, "the page rendered with the full data")
    const shown = names.map((name) => catalog.entries.find((entry) => entry.name === name).stars)
    assert.deepEqual(
      shown.filter((stars) => formatted.includes(stars) && !totals.includes(stars)),
      [],
      "no row renders again when the full data arrives",
    )
    await evaluate("window.formatted = []")
    await click(".package .repo-trigger")
    assert.ok(
      (await evaluate("window.formatted")).includes(shown[0]),
      "a row that opens renders again",
    )
    await stop()
    await openSearch()
    await edit("repo:minad/vertico")
    await waitFor(`document.querySelector('#count').textContent==='1 package'`)
    assertNoErrors("prerendered results")
    console.log("Prerendered results passed: no skeleton, no flash and no row rendered twice.")
  }

  async function checkEarlyInput() {
    const input = `(() => { const { value, selectionStart, selectionEnd } = document.querySelector('#query'); return [value, selectionStart, selectionEnd, document.activeElement?.id] })()`
    for (const [text, start, end] of [
      ["vertico", 2, 5],
      [null, 9, 9],
    ]) {
      hold("index.js")
      await open(site, "Boolean(document.querySelector('#query'))")
      await click("#query")
      if (text !== null) {
        await evaluate("document.querySelector('#query').select()")
        await send("Input.insertText", { text })
      }
      await evaluate(`document.querySelector('#query').setSelectionRange(${start}, ${end})`)
      assert.equal(await evaluate(mounted), false)
      const typed = await evaluate(input)
      assert.deepEqual(typed, [text ?? "archived:false fork:false", start, end, "query"])
      release("index.js")
      await waitFor(mounted)
      assert.deepEqual(await evaluate(input), typed)
      if (text !== null)
        await waitFor(
          `new URL(location.href).searchParams.get('q')==='${text}' && document.querySelector('.package')?.dataset.name==='minad/vertico'`,
        )
    }
    assertNoErrors("input before the JavaScript")
    console.log("Early input passed: text, focus and selection survive the first render.")
  }

  async function checkDelayedChecks() {
    const { names } = await prerendered()
    // A package outside the prerendered rows has no score before the checks arrive.
    assert.ok(!names.includes("minad/marginalia"))
    const search = "?q=repo:minad/marginalia"
    hold("checks-search.json")
    await openSearch(search)
    await waitFor(`document.querySelector('#count').textContent==='1 package'`)
    assert.equal(await evaluate(`document.querySelector('.check-score')`), null)
    const uncheckedRow = await measure()
    release("checks-search.json")
    await waitFor(`Boolean(document.querySelector('.check-score'))`)
    assert.deepEqual(await measure(), uncheckedRow)

    replaced.set("checks-search.json", '{"version":"invalid"}')
    await openSearch(search)
    await waitFor(`document.querySelector('#count').textContent==='1 package'`)
    await settle()
    assert.equal(await evaluate(`document.querySelector('.check-score')`), null)
    replaced.clear()
    assertNoErrors("delayed and invalid checks")
    console.log("Delayed checks passed: stable rows, and results without an invalid report.")
  }

  async function checkCheckedVersions() {
    const search = "?q=user:minad&open=minad%2Fvertico"
    const versions = `[...document.querySelectorAll('.package[data-name="minad/vertico"] .checked-version')].map((element) => element.textContent)`
    const keys = ["melpa/vertico", "gnu-elpa/vertico", "nongnu-elpa/vertico"]
    const expectedVersions = keys.flatMap((name) =>
      checksReport.results[name] ? [checksReport.results[name].version] : [],
    )
    hold("checks-versions.json")
    await openSearch(search)
    await waitFor(`${versions}.length > 0`)
    assert.deepEqual(
      await evaluate(versions),
      expectedVersions.map(() => "Loading version…"),
    )
    assert.match(
      await evaluate("document.querySelector('.checked-summary').textContent"),
      /required checks pass$/,
    )
    release("checks-versions.json")
    await waitFor(`${versions}[0]===${JSON.stringify(expectedVersions[0])}`)
    assert.deepEqual(await evaluate(versions), expectedVersions)

    replaced.set("checks-versions.json", "[]")
    await openSearch(search)
    await waitFor(`${versions}[0]==='Version not loaded'`)
    replaced.clear()
    await click('.package:not([data-name="minad/vertico"]) .repo-trigger')
    await waitFor(`${versions}[0]===${JSON.stringify(expectedVersions[0])}`)
    assertNoErrors("checked versions")
    console.log("Checked versions passed: on demand, while loading, after a failure and a retry.")
  }

  async function checkStaticPages() {
    /** The scripts and data that the current document requested from its own origin. */
    const scripts = () =>
      evaluate(
        `performance.getEntriesByType('resource').map(({ name }) => new URL(name)).filter(({ origin, pathname }) => origin === location.origin && /\\.(?:js|json)$/.test(pathname)).map(({ pathname }) => pathname)`,
      )
    await open(site + "about/", "document.readyState === 'complete'")
    assert.equal(
      await evaluate(
        "document.querySelectorAll('.about-rule').length + document.querySelectorAll('.advice-table tbody tr').length",
      ),
      checksReport.rules.length,
    )
    assert.deepEqual(await scripts(), [], "the about page requests no JavaScript or JSON")
    assertNoErrors("about page")

    for (const [page, title] of [
      ["packages/", "Emacs packages with commands and options"],
      ["packages/magit/", "magit"],
    ]) {
      await open(site + page, "document.readyState === 'complete'")
      assert.equal(await evaluate("document.querySelector('h1').textContent"), title)
      assert.equal(
        await evaluate("getComputedStyle(document.querySelector('header')).height"),
        "56px",
      )
      assert.deepEqual(
        (await scripts()).map((pathname) => /\/([a-z]+)-[^/]*\.js$/.exec(pathname)?.[1]),
        ["package"],
      )
      assert.equal(
        await evaluate("document.querySelector('.breadcrumb a').getAttribute('href')"),
        base,
      )
      await load(() => click(".breadcrumb a"), mounted)
      assert.equal(await evaluate("location.pathname"), base)
      assertNoErrors(page)
    }
    console.log("Static pages passed: all rules without scripts, and package pages back to search.")
  }

  async function checkFailures() {
    const allowHistory = await inject(
      "window.originalReplaceState = history.replaceState; history.replaceState = () => { throw new DOMException('Too many calls', 'SecurityError') }",
    )
    await openSearch()
    await edit("repo:minad/vertico")
    await waitFor(`document.querySelector('#count').textContent==='1 package'`)
    await click(".repo-trigger")
    await waitFor(`Boolean(document.querySelector('.package-checks'))`)
    assert.equal(await evaluate("location.search"), "")
    // The next change writes the whole state.
    await evaluate("history.replaceState = window.originalReplaceState")
    await edit("user:minad")
    await waitFor(`new URL(location.href).searchParams.get('q')==='user:minad'`)
    assert.equal(await evaluate("new URL(location.href).searchParams.get('open')"), "minad/vertico")
    await allowHistory()
    assertNoErrors("history failures")

    await evaluate("sessionStorage.setItem('fail', 'true')")
    const allowRender = await inject(`
      if (location.origin !== 'null' && sessionStorage.getItem('fail'))
        Object.defineProperty(Navigator.prototype, 'platform', {
          get() { throw new Error('Render failure for the test') },
        })
    `)
    await open(site, "Boolean(document.querySelector('.app-error[role=alert]'))")
    assert.match(
      await evaluate("document.querySelector('.app-error').textContent"),
      /could not show this page.*Reload/,
    )
    const background =
      "getComputedStyle(document.querySelector('.app-error button')).backgroundColor"
    assert.match(await evaluate(background), /^rgb\(\d+, \d+, \d+\)$/)
    await screenshot("elispore-error")
    const reported = errors.splice(0)
    assert.ok(reported.length > 0)
    for (const error of reported)
      assert.match(JSON.stringify(error), /Render failure for the test/, "only the test failed")
    await evaluate("sessionStorage.removeItem('fail')")
    await load(() => click(".app-error button"), mounted)
    assert.equal(await evaluate("document.querySelectorAll('.package').length"), 30)
    await allowRender()
    assertNoErrors("reload after a rendering error")
    console.log("Failure checks passed: refused history updates, and the error page with Reload.")
  }
  await checkMobileHeaders()
  await checkSkipLinks()
  await checkOpenRowsAmongMany()
  await checkPackageCopy()
  await checkLetterLinks()
  if (!process.argv[2]) {
    await checkServer()
    await checkHeldData()
    await checkEarlyInput()
    await checkDelayedChecks()
    await checkCheckedVersions()
    await checkStaticPages()
    await checkFailures()
  }
} finally {
  socket?.close()
  browser.kill("SIGTERM")
  await exited
  await new Promise((resolve) => server.close(resolve))
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
