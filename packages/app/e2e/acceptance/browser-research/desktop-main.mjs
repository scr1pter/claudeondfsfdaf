// Electron's main script for the browser-research specs: the desktop app's real browser bridge and agent browser
// (desktop-entry.ts, bundled), and one shown window standing in for the app's window, where a Preview attaches the
// agent's view. Chromium reaches only 127.0.0.1: every *.web.test name maps to the specs' fake web on this computer,
// every other name fails to resolve, and a request through a proxy finds a closed port.
//
// Printed once it is ready: {"ready":true,"bridge":{"url","token"},"control":"http://127.0.0.1:<port>"}. The control
// server takes the Preview's own commands (POST /preview, as the window's IPC sends them), returns the page events the
// window received since an index (GET /events?since=N), the agent browsers' activity it was told of (GET
// /activity?since=N), and quits (POST /quit). For Preview's own tools it takes their commands (POST /inspect) and
// returns what the window was told (GET /inspected?since=N), and it reads the logs Inspect shows (POST /logs). POST
// /input gives the page in the Preview pointer and key input as the user's own, POST /page runs a script in it and
// returns the value, POST /devtools opens or closes developer tools on it, POST /crash ends its process, POST /dark gives the app a dark or a light look, and GET /view says
// where its view is and gives a picture of it as it is drawn.
import { app, BrowserWindow, nativeTheme } from "electron"
import { createServer } from "node:http"
import path from "node:path"
import { pathToFileURL } from "node:url"

app.commandLine.appendSwitch(
  "host-resolver-rules",
  "MAP *.web.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
)
app.commandLine.appendSwitch("proxy-server", "http://127.0.0.1:9")
app.commandLine.appendSwitch("proxy-bypass-list", "127.0.0.1;localhost;*.web.test")
// A page that asks for a camera finds one, as on a person's computer: without one it is told so before Vector is asked.
app.commandLine.appendSwitch("use-fake-device-for-media-stream")
app.setPath("userData", path.join(process.env.HOME ?? process.cwd(), "user-data"))
// The agent's park window and the stand-in window close and open as the specs go: the process stays until /quit.
app.on("window-all-closed", () => undefined)

// Electron emits ready only once this module has finished evaluating, so a top-level `await app.whenReady()` would
// never return: everything after ready runs in its callback.
app
  .whenReady()
  .then(async () => {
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
    const inspected = []
    const send = host.webContents.send.bind(host.webContents)
    host.webContents.send = (channel, ...args) => {
      if (channel === "browser-agent-page-event") events.push(args[0])
      if (channel === "browser-agent-activity") activity.push(args[0])
      if (channel === "preview-inspect-event") inspected.push(args[0])
      return send(channel, ...args)
    }
    // As the desktop's startup names its main windows: every agent browser's activity goes to them.
    desktop.setActivityTargets(() => [host])

    const POINTER = { mouseMove: "mouseMoved", mouseDown: "mousePressed", mouseUp: "mouseReleased" }
    // The page the Preview shows: the agent browser's view in the stand-in window.
    const shown = () => host.contentView.children.at(-1).webContents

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
      if (request.method === "POST" && url.pathname === "/inspect") {
        const result = await desktop
          .runPreviewInspect({ sender: host.webContents }, JSON.parse(Buffer.concat(chunks).toString()))
          .catch((error) => ({ ok: false, reason: String(error?.message ?? error) }))
        response.end(JSON.stringify(result))
        return
      }
      if (request.method === "POST" && url.pathname === "/logs") {
        const input = JSON.parse(Buffer.concat(chunks).toString())
        response.end(JSON.stringify(desktop.readBrowserAgentLogs(input.contextId, input.tabId)))
        return
      }
      if (request.method === "POST" && url.pathname === "/devtools") {
        if (JSON.parse(Buffer.concat(chunks).toString()).open) shown().openDevTools({ mode: "detach" })
        else shown().closeDevTools()
        response.end("{}")
        return
      }
      if (request.method === "POST" && url.pathname === "/crash") {
        shown().forcefullyCrashRenderer()
        response.end("{}")
        return
      }
      if (request.method === "POST" && url.pathname === "/dark") {
        nativeTheme.themeSource = JSON.parse(Buffer.concat(chunks).toString()).on ? "dark" : "light"
        response.end("{}")
        return
      }
      if (request.method === "GET" && url.pathname === "/view") {
        const view = host.contentView.children.at(-1)
        // A page a menu or a picture of itself covers is hidden, and has no picture.
        const picture = await view?.webContents.capturePage().catch(() => undefined)
        response.end(JSON.stringify({ bounds: view?.getBounds(), picture: picture?.toDataURL() }))
        return
      }
      if (request.method === "GET" && url.pathname === "/inspected") {
        response.end(JSON.stringify(inspected.slice(Number(url.searchParams.get("since") ?? 0))))
        return
      }
      if (request.method === "POST" && url.pathname === "/input") {
        // The pointer goes through the browser, as a real one does, so it reaches the frame that is under it: Electron's
        // sendInputEvent gives it to the top page. The agent browser holds the debugger of every tab already.
        for (const event of JSON.parse(Buffer.concat(chunks).toString())) {
          if (!POINTER[event.type]) shown().sendInputEvent(event)
          else await shown().debugger.sendCommand("Input.dispatchMouseEvent", { ...event, type: POINTER[event.type] })
        }
        response.end("{}")
        return
      }
      if (request.method === "POST" && url.pathname === "/page") {
        const value = await shown().executeJavaScript(JSON.parse(Buffer.concat(chunks).toString()).script)
        response.end(JSON.stringify({ value }))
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
