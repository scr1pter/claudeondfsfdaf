// The agent browser's own module in a bare Electron, quit the way index.ts quits: the first before-quit is held back
// until the local server has stopped, then app.quit() again. Started by browser-quit.e2e.ts.
import { app, BrowserWindow } from "electron"
import { runBrowserAgent, setLeaving } from "../../src/main/browser-agent"

const input = JSON.parse(process.env.VECTOR_QUIT_CASE ?? "{}") as {
  userData: string
  url: string
  tabs: string[]
  closes?: boolean
}
app.setPath("userData", input.userData)

const quit = { leaving: false, opened: 0, finished: false }
setLeaving(() => quit.leaving)
app.on("browser-window-created", () => {
  if (quit.leaving) quit.opened++
  // A window opened on the way out opens the next one: said once, or the test would drown in it.
  if (quit.opened === 1) console.log("QUIT opened a window")
})
app.on("before-quit", (event) => {
  quit.leaving = true
  if (quit.finished) return
  event.preventDefault()
  // The agent goes on while the local server stops.
  void runBrowserAgent(undefined, { contextId: "ses_late", command: "openTab", url: input.url }).catch(() => undefined)
  setTimeout(() => {
    quit.finished = true
    app.quit()
  }, 200)
})
app.on("window-all-closed", () => app.quit())

void app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 900, height: 700 })
  await window.loadURL(input.url)
  for (const contextId of input.tabs)
    await runBrowserAgent(undefined, { contextId, command: "openTab", url: input.url })
  if (input.closes) {
    await runBrowserAgent(undefined, { contextId: "ses_a", command: "openTab", url: `${input.url}closes` })
    const tabs = async () => (await runBrowserAgent(undefined, { contextId: "ses_a", command: "listTabs" })).tabs ?? []
    while ((await tabs()).length > input.tabs.length) await new Promise((resolve) => setTimeout(resolve, 50))
    console.log("QUIT page closed itself")
  }
  console.log("QUIT windows", BrowserWindow.getAllWindows().length)
  app.quit()
})
