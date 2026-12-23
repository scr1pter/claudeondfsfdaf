// Electron's main script for the browser-research specs: the desktop app's real browser bridge and agent browser
// (desktop-entry.ts, bundled), and one shown window standing in for the app's window, where a Preview attaches the
// agent's view. Chromium reaches only 127.0.0.1: every *.web.test name maps to the specs' fake web on this computer,
// every other name fails to resolve, and a request through a proxy finds a closed port.
//
// Printed once it is ready: {"ready":true,"bridge":{"url","token"},"control":"http://127.0.0.1:<port>"}. The control
// server takes the Preview's own commands (POST /preview, as the window's IPC sends them), returns the page events the
// window received since an index (GET /events?since=N), the agent browsers' activity it was told of (GET
// /activity?since=N), and quits (POST /quit).
import { app, BrowserWindow } from "electron"
import { createServer } from "node:http"
import path from "node:path"
import { pathToFileURL } from "node:url"

app.commandLine.appendSwitch(
  "host-resolver-rules",
  "MAP *.web.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
)
app.commandLine.appendSwitch("proxy-server", "http://127.0.0.1:9")
app.commandLine.appendSwitch("proxy-bypass-list", "127.0.0.1;localhost;*.web.test")
app.setPath("userData", path.join(process.env.HOME ?? process.cwd(), "user-data"))
// The agent's park window and the stand-in window close and open as the specs go: the process stays until /quit.
app.on("window-all-closed", () => undefined)

// Electron emits ready only once this module has finished evaluating, so a top-level `await app.whenReady()` would
// never return: everything after ready runs in its callback.
app.whenReady().then(async () => {
  const desktop = await import(pathToFileURL(process.env.BR_DESKTOP_BUNDLE ?? "").href)
  const bridge = await desktop.startBrowserBridge()
  const host = new BrowserWindow({
    show: true,
    width: 1400,
    height: 900,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  await host.loadURL("data:text/html,<title>Vector</title><body style='background:#222'></body>")
  const events = []
  const activity = []
  const send = host.webContents.send.bind(host.webContents)
  host.webContents.send = (channel, ...args) => {
    if (channel === "browser-agent-page-event") events.push(args[0])
    if (channel === "browser-agent-activity") activity.push(args[0])
    return send(channel, ...args)
  }
  // As the desktop's startup names its main windows: every agent browser's activity goes to them.
  desktop.setActivityTargets(() => [host])

  const control = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const url = new URL(request.url ?? "/", "http://control")
    response.setHeader("content-type", "application/json")
    if (request.method === "POST" && url.pathname === "/preview") {
      // As the desktop's IPC handler passes it: the window that sent it, and the input as the panel built it.
      const report = await desktop
        .runBrowserAgent({ sender: host.webContents }, JSON.parse(Buffer.concat(chunks).toString() || "{}"))
        .catch((error) => ({ ok: false, error: String(error?.message ?? error) }))
      response.end(JSON.stringify(report))
      return
    }
    if (request.method === "GET" && url.pathname === "/activity") {
      response.end(JSON.stringify(activity.slice(Number(url.searchParams.get("since") ?? 0))))
      return
    }
    if (request.method === "GET" && url.pathname === "/events") {
      response.end(JSON.stringify(events.slice(Number(url.searchParams.get("since") ?? 0))))
      return
    }
    if (request.method === "POST" && url.pathname === "/quit") {
      response.end("{}")
      setTimeout(() => app.exit(0), 50)
      return
    }
    response.statusCode = 404
    response.end("{}")
  })
  control.listen(0, "127.0.0.1", () => {
    const address = control.address()
    console.log(JSON.stringify({ ready: true, bridge, control: `http://127.0.0.1:${address.port}` }))
  })
})
  .catch((error) => {
    // Printed for startDesktop's log, which waits for the ready line and fails with the log's path otherwise.
    console.error(error)
    app.exit(1)
  })
