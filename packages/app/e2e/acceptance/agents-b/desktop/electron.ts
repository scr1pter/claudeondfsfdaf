// Preloaded into the desktop stand-in (sidecar.ts) by Bun. The desktop app's main-process modules import Electron,
// electron-store and electron-log, none of which load outside Electron. This puts in their place the few parts those
// modules touch, recording what they do to the tray and to notifications, so the real scheduler, tray menu and
// coding-agent detection run here unchanged. Everything lives in the folder AGENTS_B_DESKTOP_STATE names, inside the
// run's temporary folder.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

const state = process.env.AGENTS_B_DESKTOP_STATE
if (!state) throw new Error("AGENTS_B_DESKTOP_STATE is unset")
const userData = path.join(state, "userData")
mkdirSync(userData, { recursive: true })

type MenuItem = { label?: string; enabled?: boolean; type?: string; click?: () => void }

export class Tray {
  static created: Tray[] = []
  tooltip = ""
  menu: MenuItem[] = []
  destroyed = false
  handlers = new Map<string, () => void>()
  constructor() {
    Tray.created.push(this)
  }
  setToolTip(text: string) {
    this.tooltip = text
  }
  setContextMenu(menu: { template: MenuItem[] }) {
    this.menu = menu.template
  }
  on(event: string, handler: () => void) {
    this.handlers.set(event, handler)
  }
  setIgnoreDoubleClickEvents() {}
  destroy() {
    this.destroyed = true
  }
}

export class Notification {
  static shown: { title: string; body: string }[] = []
  static created: Notification[] = []
  static isSupported() {
    return true
  }
  options: { title: string; body: string }
  handlers = new Map<string, () => void>()
  constructor(options: { title: string; body: string }) {
    this.options = options
  }
  on(event: string, handler: () => void) {
    this.handlers.set(event, handler)
  }
  show() {
    Notification.shown.push(this.options)
    Notification.created.push(this)
  }
}

const image = () => ({
  addRepresentation() {},
  setTemplateImage() {},
  isEmpty: () => false,
  resize: () => image(),
})

export const app = {
  quitCalls: 0,
  isPackaged: false,
  getPath: () => userData,
  setPath() {},
  getVersion: () => "0.0.0-acceptance",
  quit() {
    app.quitCalls += 1
  },
  on() {},
  once() {},
}

const electron = {
  app,
  Tray,
  Notification,
  Menu: { buildFromTemplate: (template: MenuItem[]) => ({ template }) },
  nativeImage: { createEmpty: image, createFromPath: image, createFromDataURL: image },
  shell: { openExternal: async () => {}, openPath: async () => "" },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  },
}

// electron-store, as a JSON file per store name under userData: what the desktop app keeps survives a restart of the
// stand-in as it survives a restart of the app.
class Store {
  file: string
  constructor(options: { name: string; cwd: string }) {
    this.file = path.join(options.cwd, `${options.name}.json`)
  }
  read(): Record<string, unknown> {
    return existsSync(this.file) ? JSON.parse(readFileSync(this.file, "utf8")) : {}
  }
  get(key: string) {
    return this.read()[key]
  }
  set(key: string, value: unknown) {
    writeFileSync(this.file, JSON.stringify({ ...this.read(), [key]: value }))
  }
  delete(key: string) {
    const next = this.read()
    delete next[key]
    writeFileSync(this.file, JSON.stringify(next))
  }
}

Bun.plugin({
  name: "agents-b-electron",
  setup(build) {
    build.module("electron", () => ({ exports: { default: electron, ...electron }, loader: "object" }))
    build.module("electron-store", () => ({ exports: { default: Store }, loader: "object" }))
    // The desktop log writer reaches electron-log and Electron's crash reporter. The modules loaded here only write
    // through it, so its exports do nothing.
    build.onLoad({ filter: /desktop[\\/]src[\\/]main[\\/]logging\.ts$/ }, () => ({
      contents: [
        "const logger = { info() {}, warn() {}, error() {}, debug() {}, verbose() {}, log() {} }",
        "export const getLogger = () => logger",
        "export function write() {}",
        "export function initLogging() {}",
        "export function initCrashReporter() {}",
        "export async function startNetLog() {}",
        "export async function exportDebugLogs() { return undefined }",
        "export function tail() { return '' }",
      ].join("\n"),
      loader: "ts",
    }))
  },
})
