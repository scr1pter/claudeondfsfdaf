export const OPEN_PATH_APPLICATIONS = [
  "vscode",
  "cursor",
  "zed",
  "textmate",
  "antigravity",
  "terminal",
  "iterm2",
  "ghostty",
  "warp",
  "xcode",
  "android-studio",
  "powershell",
  "sublime-text",
] as const

export type OpenPathApplication = (typeof OPEN_PATH_APPLICATIONS)[number]

const commands: Record<OpenPathApplication, Partial<Record<NodeJS.Platform, string>>> = {
  vscode: { darwin: "Visual Studio Code", win32: "code", linux: "code" },
  cursor: { darwin: "Cursor", win32: "cursor", linux: "cursor" },
  zed: { darwin: "Zed", win32: "zed", linux: "zed" },
  textmate: { darwin: "TextMate" },
  antigravity: { darwin: "Antigravity" },
  terminal: { darwin: "Terminal" },
  iterm2: { darwin: "iTerm" },
  ghostty: { darwin: "Ghostty" },
  warp: { darwin: "Warp" },
  xcode: { darwin: "Xcode" },
  "android-studio": { darwin: "Android Studio" },
  powershell: { win32: "powershell" },
  // macOS opens the app bundle by name; elsewhere Sublime Text's command is subl (subl.exe on Windows).
  "sublime-text": { darwin: "Sublime Text", win32: "subl", linux: "subl" },
}

export function requireOpenPathApplication(value: unknown) {
  if (value === undefined) return
  if (typeof value === "string" && OPEN_PATH_APPLICATIONS.some((application) => application === value)) {
    return value as OpenPathApplication
  }
  throw new Error("Vector rejected an unsupported application.")
}

export function requireOpenPathDirectory(value: unknown, target: { directory: boolean; bundle?: boolean }) {
  if (typeof value !== "string" || value.length === 0 || !target.directory)
    throw new Error("Vector can only open an existing directory.")
  if (target.bundle) throw new Error("Vector opens folders, not applications or other bundles.")
  return value
}

// macOS launches a bundle that shell.openPath is given (an .app, a preference pane, an installer package) instead of
// showing it, and a bundle is just a folder with Contents/Info.plist. Only a plain folder is opened.
export function isLaunchableBundle(path: string, hasInfoPlist: boolean) {
  if (hasInfoPlist) return true
  return /\.(?:app|appex|action|bundle|kext|mdimporter|mpkg|pkg|plugin|prefpane|qlgenerator|saver|service|workflow)[\\/]?$/i.test(
    path,
  )
}

export function openPathCommand(
  application: OpenPathApplication,
  platform: NodeJS.Platform,
  resolvedWindowsPath?: string | null,
) {
  const configured = commands[application][platform]
  if (!configured) throw new Error(`Vector cannot open paths in ${application} on this platform.`)
  if (platform !== "win32") return configured
  if (!resolvedWindowsPath || !/\.exe$/i.test(resolvedWindowsPath)) {
    throw new Error(`Vector could not find a safe executable for ${application}.`)
  }
  return resolvedWindowsPath
}

export function openPathApplication(value: string | undefined): OpenPathApplication | undefined {
  if (!value) return
  return {
    "Visual Studio Code": "vscode",
    code: "vscode",
    Cursor: "cursor",
    cursor: "cursor",
    Zed: "zed",
    zed: "zed",
    TextMate: "textmate",
    Antigravity: "antigravity",
    Terminal: "terminal",
    iTerm: "iterm2",
    Ghostty: "ghostty",
    Warp: "warp",
    Xcode: "xcode",
    "Android Studio": "android-studio",
    powershell: "powershell",
    "Sublime Text": "sublime-text",
  }[value] as OpenPathApplication | undefined
}

export function openPathApplicationCommand(application: OpenPathApplication, platform: NodeJS.Platform) {
  return commands[application][platform]
}

export function openPathArguments(application: OpenPathApplication, platform: NodeJS.Platform, path: string) {
  if (application !== "powershell" || platform !== "win32") return [path]
  const script = `Set-Location -LiteralPath '${path.replaceAll("'", "''")}'`
  return ["-NoExit", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")]
}
