import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createServer } from "node:http"
import { readFile, readdir, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { once } from "node:events"
import path from "node:path"
const scratch = path.resolve(".claude-dev/scratch")
const applies = (result, rule) => !(result.skipped ?? []).includes(rule.id)
await mkdir(scratch, { recursive: true })
const dist = path.resolve("dist")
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
function matchesHeaderPattern(pattern, pathname) {
  if (pattern === "/*") return true
  if (pattern.endsWith("/*")) return pathname.startsWith(pattern.slice(0, -1))
  return pathname === pattern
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
let checksMode = "ready"
let releaseChecks
let catalogRequests = 0
const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname)
    for (const rule of headerRules) {
      if (matchesHeaderPattern(rule.pattern, pathname)) {
        for (const [name, value] of rule.headers) res.setHeader(name, value)
      }
    }
    if (/^\/(?:catalog|catalog-search|assets\/catalog-search-[^/]+)\.json$/.test(pathname))
      catalogRequests++
    if (/^\/(?:checks|assets\/checks-search-[^/]+)\.json$/.test(pathname)) {
      if (checksMode === "delayed")
        await new Promise((resolve) => {
          releaseChecks = resolve
        })
      if (checksMode === "invalid") {
        res.setHeader("Content-Type", "application/json; charset=utf-8")
        res.end('{"version":"invalid"}')
        return
      }
    }
    const file = path.resolve(
      dist,
      "." + (pathname.endsWith("/") ? pathname + "index.html" : pathname),
    )
    if (!file.startsWith(dist + path.sep)) throw Error("Invalid path")
    const body = await readFile(file)
    res.setHeader("Content-Type", contentTypeFor(file))
    res.end(body)
  } catch {
    res.statusCode = 404
    res.end("Not found")
  }
}).listen(0, "127.0.0.1")
await once(server, "listening")
const origin = process.argv[2] ?? `http://127.0.0.1:${server.address().port}`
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
    if (m.method === "Log.entryAdded" && m.params.entry?.level === "error") {
      errors.push({ type: "log.error", entry: m.params.entry })
    }
  })
  async function send(method, params = {}) {
    const n = ++id
    const r = await new Promise((resolve) => {
      pending.set(n, resolve)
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
  async function settle() {
    try {
      await evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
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
    for (let i = 0; i < 100; i++) {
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
      await new Promise((r) => setTimeout(r, 100))
    }
    const location = await evaluate("location.href")
    const diagnostic = await evaluate(
      "document.querySelector('.result-error')?.textContent ?? document.title",
    )
    throw Error("Timed out: " + expression + " (" + location + ": " + diagnostic + ")")
  }
  async function edit(value) {
    await evaluate(
      `(()=>{const q=document.querySelector('#query');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(q,${JSON.stringify(value)});q.dispatchEvent(new Event('input',{bubbles:true}))})()`,
    )
    await settle()
  }
  // Provide deterministic avatars without visiting GitHub.
  const avatar = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#76504b"/></svg>',
  ).toString("base64")
  socket.addEventListener("message", async (event) => {
    const message = JSON.parse(event.data)
    if (message.method === "Fetch.requestPaused") {
      await send("Fetch.fulfillRequest", {
        requestId: message.params.requestId,
        responseCode: 200,
        responseHeaders: [{ name: "Content-Type", value: "image/svg+xml" }],
        body: avatar,
      })
    }
  })
  await send("Fetch.enable", { patterns: [{ urlPattern: "https://github.com/*.png?size=80" }] })
  await send("Runtime.enable")
  await send("Log.enable")
  await send("Emulation.setFocusEmulationEnabled", { enabled: true })
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await send("Page.navigate", { url: origin + "/" })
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
  await edit("archived:false fork:false")
  await waitFor(`location.search===''`)
  await send("Page.navigate", { url: origin + "/?q=license:mit" })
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
  assert.equal(
    await evaluate("document.querySelector('#count').textContent"),
    `${expected.toLocaleString()} packages`,
  )
  const licenseScreenshot = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  })
  await writeFile(
    path.join(scratch, "license-multiselect.png"),
    Buffer.from(licenseScreenshot.data, "base64"),
  )
  await send("Page.enable")
  const reloaded = new Promise((resolve) => {
    const listener = (event) => {
      if (JSON.parse(event.data).method === "Page.loadEventFired") {
        socket.removeEventListener("message", listener)
        resolve()
      }
    }
    socket.addEventListener("message", listener)
  })
  await send("Page.reload")
  await reloaded
  await waitFor(`document.querySelectorAll('${licenseSelector}:checked').length===2`)
  await evaluate(`document.querySelector('${mitLicense}').focus()`)
  await settle()
  assert.equal(await evaluate(`document.activeElement.matches('${mitLicense}')`), true)
  await key(" ", "Space", 32)
  assert.equal(await evaluate(`document.querySelector('${mitLicense}').checked`), false)
  await click(`.license-group label:has(input[value="${otherLicense}"])`)
  assert.equal(await evaluate("new URL(location.href).searchParams.get('q')"), "")
  assert.equal(
    await evaluate("document.querySelector('#count').textContent"),
    `${catalog.entries.length.toLocaleString()} packages`,
  )
  const emptyReloaded = new Promise((resolve) => {
    const listener = (event) => {
      if (JSON.parse(event.data).method === "Page.loadEventFired") {
        socket.removeEventListener("message", listener)
        resolve()
      }
    }
    socket.addEventListener("message", listener)
  })
  await send("Page.reload")
  await emptyReloaded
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
  await send("Page.navigate", { url: origin + "/?q=archived:false&sort=name&ref=sample" })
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
    "history.pushState({sample:true}, '', '/?q=other&sort=name'); dispatchEvent(new PopStateEvent('popstate'))",
  )
  await waitFor(
    `document.querySelector('#query')?.value==='other' && document.querySelector('#sort')?.textContent==='Name A–Z'`,
  )
  await evaluate("history.back()")
  await waitFor(
    `document.querySelector('#query')?.value.startsWith('archived:false') && document.querySelector('#sort')?.textContent==='Recently updated'`,
  )
  await send("Page.navigate", { url: origin + "/?open=minad%2Fvertico" })
  await waitFor(
    `Boolean(document.querySelector('.package[data-name="minad/vertico"][data-expanded]'))`,
  )
  assert.equal(await evaluate("location.search"), "?open=minad%2Fvertico")
  await click('.package[data-name="minad/vertico"] .repo-trigger')
  await waitFor(`!document.querySelector('.package[data-name="minad/vertico"][data-expanded]')`)
  assert.equal(await evaluate("location.search"), "")
  await evaluate(
    "history.pushState({sample:true}, '', '/?q=user:minad&open=minad%2Fvertico'); dispatchEvent(new PopStateEvent('popstate'))",
  )
  await waitFor(
    `Boolean(document.querySelector('.package[data-name="minad/vertico"][data-expanded]'))`,
  )

  console.log(
    "Shareable search checks passed: URL sort, open rows, keyboard selection, Back, and preserved query filters.",
  )
  await send("Page.navigate", { url: origin + "/?q=package:annotation" })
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
  await send("Page.navigate", { url: origin + "/?q=2048-game" })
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
  await send("Page.navigate", { url: origin + "/?q=repo:minad/vertico" })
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
    failingRequired.length ? `/about/#rule-${failingRequired[0].id}` : null,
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
  assert.equal(
    await evaluate(`document.querySelector('.checked-version').textContent`),
    vertico.version,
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
  await send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  })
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
  await waitFor(`document.querySelector('#why-elispore') && location.pathname==='/about/'`)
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
  await send("Page.navigate", { url: origin + `/about/#rule-${anchoredRule.id}` })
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
  await send("Page.navigate", {
    url: origin + "/?q=" + encodeURIComponent("repo:minad/marginalia"),
  })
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
  await send("Page.navigate", { url: origin + "/about/" })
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
    "How Elispore collects Emacs packages from MELPA, GNU ELPA, NonGNU ELPA, and GitHub, and runs Lean-defined package checks based on MELPA and Emacs Lisp conventions."
  assert.deepEqual(aboutHead, {
    title: "About | Elispore",
    canonical: ["https://elispore.conao3.com/about/"],
    description: aboutDescription,
    ogDescription: aboutDescription,
    type: "article",
    image: "https://elispore.conao3.com/og/about.png",
    graph: [["WebPage", "BreadcrumbList"]],
  })
  await click(".back-link")
  await waitFor(`Boolean(document.querySelector('#query'))`)
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1200,
    deviceScaleFactor: 1,
    mobile: false,
  })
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
  await send("Page.navigate", { url: origin + "/about/" })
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
  await send("Page.navigate", {
    url: origin + "/?q=" + encodeURIComponent(`repo:${failedEntry.name}`),
  })
  await waitFor(`Boolean(document.querySelector('.repo-trigger'))`)
  await click(".repo-trigger")
  await waitFor(`Boolean(document.querySelector('.check-error'))`)
  assert.match(
    await evaluate(`document.querySelector('.check-error').textContent`),
    /Could not run checks:/,
  )
  assert.equal(await evaluate(`document.querySelector('.check-score')`), null)
  if (!process.argv[2]) {
    const checksHeaderResponse = await fetch(origin + "/checks.json", { method: "HEAD" })
    assert.equal(
      checksHeaderResponse.headers.get("cache-control"),
      "public, max-age=3600, stale-while-revalidate=86400",
    )
    assert.match(
      checksHeaderResponse.headers.get("content-security-policy") ?? "",
      /connect-src 'self' https:\/\/cloudflareinsights\.com/,
    )
    const payloads = (await readdir(path.join(dist, "assets"))).filter((name) =>
      /^(?:catalog|checks)-search-[0-9a-f]{8}\.json$/.test(name),
    )
    assert.equal(payloads.length, 2)
    for (const name of payloads) {
      const response = await fetch(`${origin}/assets/${name}`, { method: "HEAD" })
      assert.equal(response.status, 200)
      assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable")
    }
    await send("Network.enable")
    await send("Network.setCacheDisabled", { cacheDisabled: true })
    checksMode = "delayed"
    await send("Page.navigate", { url: origin + "/?q=repo:minad/vertico" })
    await waitFor(`Boolean(document.querySelector('.repo-trigger'))`)
    assert.equal(await evaluate(`document.querySelector('.check-score') === null`), true)
    const uncheckedRow = await measure()
    assert.ok(releaseChecks)
    releaseChecks()
    await waitFor(`Boolean(document.querySelector('.check-score'))`)
    assert.deepEqual(await measure(), uncheckedRow)
    checksMode = "invalid"
    await send("Page.navigate", { url: origin + "/?q=repo:minad/vertico" })
    await waitFor(`Boolean(document.querySelector('.repo-trigger'))`)
    await settle()
    assert.equal(await evaluate(`document.querySelector('.check-score') === null`), true)

    const beforeAboutCatalog = catalogRequests
    checksMode = "delayed"
    await send("Page.navigate", { url: origin + "/about/" })
    await waitFor(`Boolean(document.querySelector('.about-checks-status[role=status]'))`)
    assert.equal(catalogRequests, beforeAboutCatalog)
    assert.ok(releaseChecks)
    releaseChecks()
    await waitFor(`document.querySelectorAll('.about-rule').length > 0`)

    checksMode = "invalid"
    await send("Page.navigate", { url: origin + "/about/" })
    await waitFor(`Boolean(document.querySelector('.about-checks-error[role=alert]'))`)
    assert.equal(catalogRequests, beforeAboutCatalog)
    checksMode = "ready"
    await click(".about-checks-error button")
    await waitFor(`document.querySelectorAll('.about-rule').length > 0`)
  }
  assert.deepEqual(errors, [])
  console.log(
    "Package checks passed: required score, all-pass celebration, required rules, advice disclosure by pointer and keyboard, versions, about rule lists, error results, nonblocking delayed load with stable rows, and invalid report fallback.",
  )
  console.log(
    "Browser checks passed: production chrome, repository copy, avatars, owner/topic query sync, accordion stability, multiple expansion, errors, mobile filters, About pointer/keyboard navigation, direct about load, and light/dark screenshots.",
  )
} finally {
  socket?.close()
  browser.kill("SIGTERM")
  await exited
  await new Promise((resolve) => server.close(resolve))
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
