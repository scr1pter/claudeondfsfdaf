import os from "os"
import path from "path"
import { Global } from "../global"

const home = os.homedir()

const DARWIN_HOME = [
  "Music",
  "Pictures",
  "Movies",
  "Downloads",
  "Desktop",
  "Documents",
  "Public",
  "Applications",
  "Library",
]

const DARWIN_LIBRARY = [
  "Application Support/AddressBook",
  "Calendars",
  "Mail",
  "Messages",
  "Safari",
  "Cookies",
  "Application Support/com.apple.TCC",
  "PersonalizationPortrait",
  "Metadata/CoreSpotlight",
  "Suggestions",
]

const DARWIN_ROOT = ["/.DocumentRevisions-V100", "/.Spotlight-V100", "/.Trashes", "/.fseventsd"]
const WIN32_HOME = ["AppData", "Downloads", "Desktop", "Documents", "Pictures", "Music", "Videos", "OneDrive"]
// Caches and what other programs keep there never rest; the rest is the media the other systems leave out too.
const LINUX_HOME = [
  ".cache",
  ".local",
  ".var",
  "snap",
  "Downloads",
  "Desktop",
  "Documents",
  "Pictures",
  "Music",
  "Videos",
]

/** Directory basenames to skip when scanning the home directory. */
export function names(): ReadonlySet<string> {
  if (process.platform === "darwin") return new Set(DARWIN_HOME)
  if (process.platform === "win32") return new Set(WIN32_HOME)
  return new Set()
}

/**
 * What Vector itself writes to all the time: its data, caches and state, and the desktop app's whole profile. Watched,
 * every event it sends would write there again.
 */
const own = () => [
  Global.Path.data,
  Global.Path.cache,
  Global.Path.state,
  ...(process.env.VECTOR_APP_PROFILE_DIR ? [process.env.VECTOR_APP_PROFILE_DIR] : []),
]

/** Absolute paths that should never be watched, stated, or scanned. */
export function paths(): string[] {
  return [...own(), ...system()]
}

function system(): string[] {
  if (process.platform === "darwin")
    return [
      ...DARWIN_HOME.map((name) => path.join(home, name)),
      ...DARWIN_LIBRARY.map((name) => path.join(home, "Library", name)),
      ...DARWIN_ROOT,
    ]
  if (process.platform === "win32") return WIN32_HOME.map((name) => path.join(home, name))
  if (process.platform === "linux") return LINUX_HOME.map((name) => path.join(home, name))
  return []
}

export * as Protected from "./protected"
