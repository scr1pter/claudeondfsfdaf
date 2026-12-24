// The agent browser's own module in a bare Electron, beside a message box that has the keyboard. Started by
// browser-keyboard.e2e.ts, which reads what it prints.
import { app, BrowserWindow, webContents, type IpcMainInvokeEvent } from "electron"
import { runBrowserAgent } from "../../src/main/browser-agent"

const input = JSON.parse(process.env.VECTOR_KEYBOARD_CASE ?? "{}") as { userData: string; url: string; away?: boolean }
app.setPath("userData", input.userData)

void app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 1000, height: 700 })
  await window.loadURL(`${input.url}chat`)
  const run = async (
    command: Omit<NonNullable<Parameters<typeof runBrowserAgent>[1]>, "contextId">,
    event?: IpcMainInvokeEvent,
  ) => {
    const report = await runBrowserAgent(event, { contextId: "ses_a", ...command })
    if (!report.ok) throw new Error(`${command.command}: ${report.error}`)
    return report
  }
  const panel = { sender: window.webContents } as unknown as IpcMainInvokeEvent
  await run({ command: "attach", bounds: { x: 500, y: 0, width: 500, height: 700 } }, panel)
  await run({ command: "openUrl", url: `${input.url}form` })
  window.focus()
  window.webContents.focus()
  await window.webContents.executeJavaScript("document.querySelector('textarea').focus()")
  if (input.away) window.blur()
  await new Promise((resolve) => setTimeout(resolve, 300))

  const lost = { count: 0 }
  window.webContents.on("blur", () => void lost.count++)
  window.on("focus", () => void lost.count++)
  const before = [window.isFocused(), window.webContents.isFocused()]
  await run({ command: "click", selector: "#name" })
  await run({ command: "type", selector: "#name", text: "Ada" })
  await run({ command: "press", key: "Tab" })
  await run({ command: "press", key: "x" })
  await run({ command: "press", key: "Enter" })
  await new Promise((resolve) => setTimeout(resolve, 300))
  const page = webContents.getAllWebContents().find((contents) => contents !== window.webContents)!
  console.log(
    "KEYBOARD",
    JSON.stringify({
      page: await page.executeJavaScript("said"),
      moved: lost.count,
      kept: String([window.isFocused(), window.webContents.isFocused()]) === String(before),
    }),
  )
  app.exit(0)
})
