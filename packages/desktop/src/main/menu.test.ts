import { afterAll, expect, mock, test } from "bun:test"
import type { MenuItemConstructorOptions } from "electron"

// The Mac's menu as it is handed to Electron. Its keys must be the ones Settings › Keyboard shortcuts lists
// (packages/app/src/desktop-menu.test.ts compares the two).
const built: MenuItemConstructorOptions[][] = []
mock.module("electron", () => ({
  app: { isPackaged: false },
  BrowserWindow: {},
  Menu: { buildFromTemplate: (menu: MenuItemConstructorOptions[]) => built.push(menu), setApplicationMenu() {} },
  shell: {},
}))
mock.module("./desktop-menu-actions", () => ({ runDesktopMenuAction() {} }))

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
  expect(keys(true)).toEqual(new Map([...today, ["New Session", "Cmd+N"]]))
})
