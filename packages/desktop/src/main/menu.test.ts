import { afterAll, expect, mock, test } from "bun:test"
import type { MenuItemConstructorOptions } from "electron"

// The Mac's menu as it is handed to Electron. Its keys must be the ones Settings › Keyboard shortcuts lists
// (packages/app/src/desktop-menu.test.ts compares the two).
const built: MenuItemConstructorOptions[][] = []
mock.module("electron", () => ({
  app: { isPackaged: false },
  BrowserWindow: { getFocusedWindow: () => null },
  Menu: { buildFromTemplate: (menu: MenuItemConstructorOptions[]) => built.push(menu), setApplicationMenu() {} },
  shell: {},
}))
const ran: string[] = []
mock.module("./desktop-menu-actions", () => ({
  runDesktopMenuAction: (_: unknown, action: string) => ran.push(action),
}))

const platform = process.platform
Object.defineProperty(process, "platform", { value: "darwin" })
const { createMenu } = await import("./menu")
afterAll(() => {
  Object.defineProperty(process, "platform", { value: platform })
  mock.restore()
})

const keys = (signature: boolean) => {
  createMenu({ signature, trigger() {}, checkForUpdates() {}, relaunch() {} })
  const items = built.at(-1)!.flatMap((menu) => (menu.submenu ?? []) as MenuItemConstructorOptions[])
  return new Map(items.filter((item) => item.accelerator).map((item) => [item.label, item.accelerator]))
}

test("New Session has the keys of the design the windows are in, and every other item keeps its own", () => {
  const today = keys(false)
  expect(today.get("New Session")).toBe("Shift+Cmd+S")
  expect(keys(true)).toEqual(
    new Map([...today, ["New Session", "Cmd+N"], ["Actual Size", "Cmd+0"]]),
  )
})

test("Actual Size is the Mac's own in today's design, and Vector's in the new one, whose normal size is a zoom", () => {
  const item = (signature: boolean) => {
    keys(signature)
    return built
      .at(-1)!
      .flatMap((menu) => (menu.submenu ?? []) as MenuItemConstructorOptions[])
      .find((entry) => entry.role === "resetZoom" || entry.label === "Actual Size")
  }
  expect(item(false)).toEqual({ role: "resetZoom" })
  expect(item(true)?.role).toBeUndefined()
  item(true)!.click!({} as never, undefined, {} as never)
  expect(ran).toEqual(["view.resetZoom"])
})
