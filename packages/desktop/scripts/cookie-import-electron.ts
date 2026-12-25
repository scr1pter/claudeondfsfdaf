// Run inside Electron by cookie-encryption.test.ts, with a made-up Chrome folder, password and engine: imports into the
// real session of Vector's browser, then removes it again, and prints what each step replied and left behind.
import { app, BrowserWindow, session, webContents, type IpcMainInvokeEvent } from "electron"
import { once } from "node:events"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import http from "node:http"
import https from "node:https"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { runBrowserAgent } from "../src/main/browser-agent"
import { reloadSites } from "../src/main/browser-data"
import { clearWithImported, electronSigninImport } from "../src/main/cookie-import/electron"
import { SPLIT_CACHE } from "../src/main/cookie-import/own-pages"

const [userData, root, password, certificate] = process.argv.slice(-4)
if (!userData || !root || !password || !certificate)
  throw new Error("Expected a user data folder, a Chrome folder, its password and a folder with a certificate")
app.setPath("userData", userData)
// The imported site is a server of this script's own. Nothing here reaches the real one.
app.commandLine.appendSwitch("host-resolver-rules", "MAP * 127.0.0.1")
app.commandLine.appendSwitch("no-proxy-server")
app.commandLine.appendSwitch("enable-features", SPLIT_CACHE)

// Not awaited: Electron is ready only once this module has loaded.
app
  .whenReady()
  .then(async () => {
    const scratch = path.join(userData, "import-signins")
    const open = process.getBuiltinModule("node:sqlite").DatabaseSync
    const asked: string[] = []
    const keychain = { answers: Promise.resolve() }
    const signins = electronSigninImport(
      { scratch, engine: () => Promise.reject(new Error("There is no engine here")) },
      {
        platform: "darwin",
        chrome: { root, scratch, open: (file) => new open(file) },
        password: async () => {
          await keychain.answers
          return password
        },
        ask: async (sites) => {
          asked.push(...sites)
          return { undo: async () => undefined }
        },
      },
    )
    const browser = session.fromPartition("persist:vector-browser")
    const jar = async () =>
      (await browser.cookies.get({}))
        .map((item) => ({ ...item, expirationDate: item.expirationDate && Math.round(item.expirationDate) }))
        .toSorted((a, b) => a.name.localeCompare(b.name))
    const site = await madeUpSite(certificate)
    browser.setCertificateVerifyProc((_request, trust) => trust(0))
    const page = new BrowserWindow({ show: false, webPreferences: { session: browser, sandbox: true } })
    await browser.cookies.set({ url: "https://github.com/", name: "before", value: "made-up-before", secure: true })
    await page.loadURL(site.own)
    const listed = await signins.listSites("Default")
    const imported = await signins.importSites({ profile: "Default", sites: ["github.com", "unknown.test"] })
    const cookies = await jar()
    // Every byte Vector's own folder holds, to look for a value in the clear.
    const bytes = readdirSync(userData, { recursive: true, withFileTypes: true })
      .filter((item) => item.isFile())
      .map((item) => readFileSync(path.join(item.parentPath, item.name), "latin1"))
      .join("\n")
    const names = await signins.imported()
    // The open page loads again by itself, with the new sign-in. Then another site's page asks for the same things.
    const until = async (count: number) => {
      const late = Date.now() + 3_000
      while (site.seen.length < count && Date.now() < late) await new Promise((next) => setTimeout(next, 20))
      return site.seen.splice(0)
    }
    const before = await until(imported.ok ? 4 : 2)
    await page.loadURL(site.other)
    const elsewhere = await until(2)
    const kept = (await jar()).find((item) => item.name === "a")?.value
    // The browser keeps the web files of the site's own pages. Another site's page may not show them.
    await page.loadURL(`${site.own}stored`)
    const stored = [await until(3)]
    await page.loadURL(`${site.other}stored`)
    stored.push(await until(2))
    const removed = await signins.removeImported()
    const left = await jar()
    await page.loadURL(`${site.own}stored`)
    stored.push(await until(3))
    await page.loadURL(site.other)
    const signedOut = await until(2)
    const ask = [...asked]
    // An import that begins while the browsing data is cleared. One that is done by then keeps its name with its cookies,
    // and one that still waits for macOS writes nothing.
    const again = () => signins.importSites({ profile: "Default", sites: ["github.com"] })
    const done = await clearWithImported(again)
    const named = await signins.imported()
    const answer = Promise.withResolvers<void>()
    keychain.answers = answer.promise
    const waiting = await clearWithImported(async () => {
      await browser.clearStorageData()
      return { reply: again() }
    })
    answer.resolve()
    const late = await waiting.reply
    const race = { done, named, late, names: await signins.imported(), left: (await jar()).length }
    // A page that answered a form, such as a sign-in that failed: Electron's own reload does nothing there.
    await page.loadURL(site.own)
    await until(2)
    const form = `Object.assign(document.createElement("form"), { method: "post", action: "/form" })`
    const answered = once(page.webContents, "did-navigate")
    await page.webContents.executeJavaScript(`document.body.appendChild(${form}).submit()`)
    await answered
    const sent = await until(1)
    reloadSites(["github.com"])
    const posted = [...sent, ...(await until(1))]
    // The site has seen the request by now, but the page may still load, and leaving it would end this run.
    if (page.webContents.isLoading()) await once(page.webContents, "did-stop-loading")
    // The agent is on a page of the site when its sign-in is imported. An address it opens then may not lead there
    // unasked, and the page itself may still go on within its site.
    await page.loadURL("about:blank")
    const agent = { contextId: "made-up", command: "openUrl" } as const
    const opened = await runBrowserAgent(undefined, { ...agent, url: `${site.own}plain`, allowExternal: true })
    await again()
    const pages = await until(2)
    const led = await runBrowserAgent(undefined, { ...agent, url: `${site.other}out` })
    const own = webContents.getAllWebContents().find((item) => item.getURL() === `${site.own}plain`)!
    const moved = once(own, "did-navigate")
    await own.executeJavaScript(`location.href = "/plain?own"`)
    await moved
    const moves = { opened: opened.ok, pages, led: led.ok, error: led.error, own: await until(1) }
    // Nor may it step back to that page from one on this computer, or a page the panel opened by itself lead there.
    await runBrowserAgent(undefined, { ...agent, url: site.other })
    const local = await until(2)
    const back = await runBrowserAgent(undefined, { ...agent, command: "goBack" })
    const panel = { sender: page.webContents } as unknown as IpcMainInvokeEvent
    const found = { contextId: "found", command: "openUrl", url: `${site.other}out` } as const
    const auto = await runBrowserAgent(panel, { ...found, auto: true })
    const steps = { local, back: back.ok, error: back.error, auto: auto.ok, seen: site.seen.splice(0) }
    // Chromium's own Back passes over the pages one added without a click, and would land on the site's.
    const users = await runBrowserAgent(panel, { ...agent, command: "goBack" })
    // An address the agent opens leaves the user's page as it is, so the agent loads the page again and makes it its own.
    await runBrowserAgent(undefined, { ...agent, command: "reload" })
    await runBrowserAgent(undefined, { ...agent, url: `${site.other}added` })
    site.seen.splice(0)
    const passed = await runBrowserAgent(undefined, { ...agent, command: "goBack" })
    const added = { from: users.url, ok: passed.ok, url: passed.url, seen: site.seen.splice(0) }
    // The same address, entered by the user.
    const entered = { ok: (await runBrowserAgent(panel, found)).ok, seen: await until(1) }
    // With two browsers open, Electron does not exit. The user opened this page, so they close it.
    await runBrowserAgent(panel, { contextId: "found", command: "closeBrowser" })
    console.log(
      `import ${JSON.stringify({ listed, imported, asked: ask, cookies, clear: bytes.includes("made-up-secret"), names, before, elsewhere, kept, removed, left, signedOut, race, posted, stored, moves, steps, added, entered, scratch: existsSync(scratch) })}`,
    )
    app.exit(0)
  })
  .catch((error: unknown) => {
    console.error(error)
    app.exit(1)
  })

// A server for the imported site and one for a page on this computer. Each page shows the site in a frame, or asks it
// for something in a script; `seen` holds the names of the cookies that reached the site. Its answers try to replace one,
// but for those a browser may store.
async function madeUpSite(certificate: string) {
  const seen: string[] = []
  const shows = (from: string) => `<iframe src="${from}/inbox"></iframe><img src="${from}/picture">`
  const site = https.createServer(
    {
      key: readFileSync(path.join(certificate, "key.pem")),
      cert: readFileSync(path.join(certificate, "certificate.pem")),
    },
    (request, answer) => {
      const at = new URL(request.url ?? "/", "https://github.com")
      if (at.pathname === "/favicon.ico") return answer.writeHead(404).end()
      const names = (request.headers.cookie ?? "").split("; ").map((item) => item.split("=")[0])
      seen.push(`${request.method === "POST" ? "sent to " : ""}${at.pathname}: ${names.toSorted().join(" ")}`)
      answer.setHeader("content-type", at.pathname === "/picture" ? "image/svg+xml" : "text/html")
      if (at.pathname === "/picture") {
        answer.setHeader("cache-control", "max-age=600")
        return answer.end(`<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"/>`)
      }
      if (at.pathname === "/inbox" || at.pathname === "/stored") {
        answer.setHeader("cache-control", "max-age=600")
        return answer.end(at.pathname === "/stored" ? shows("") : "")
      }
      if (!at.search && at.pathname !== "/")
        answer.setHeader("set-cookie", "a=made-up-signed-out; Domain=github.com; Secure; SameSite=None")
      answer.end(at.pathname === "/" ? `<script>fetch("/script?own")</script>` : "")
    },
  )
  await once(site.listen(0, "127.0.0.1"), "listening")
  const own = `https://github.com:${(site.address() as AddressInfo).port}`
  const local = http.createServer((request, answer) => {
    if (request.url === "/out") return answer.writeHead(302, { location: `${own}/plain` }).end()
    answer.setHeader("content-type", "text/html")
    if (request.url === "/stored") return answer.end(shows(own))
    if (request.url === "/added")
      return answer.end(`<script>history.pushState({}, "", "/added-2"); location.href = "/two"</script>`)
    answer.end(
      `<iframe src="${own}/frame"></iframe><script>fetch("${own}/script", { credentials: "include", mode: "no-cors" })</script>`,
    )
  })
  await once(local.listen(0, "127.0.0.1"), "listening")
  return { seen, own: `${own}/`, other: `http://localhost:${(local.address() as AddressInfo).port}/` }
}
