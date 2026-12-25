export * as SharedFolders from "./shared-folders"

import os from "node:os"
import path from "node:path"
import { WorkTree } from "./work-tree"

// Package managers write into a shared per-user cache rather than the workspace,
// so a sandbox that forbids these turns every first build into a failure. This is
// the deliberate soft spot of the policy: what a cache holds stays writable, so the
// sandbox bounds blast radius rather than promising containment against an agent
// that is actively trying to escape. A PATH folder inside one (~/.bun/bin,
// ~/.cargo/bin) is read-only all the same (engine sandbox.ts, programFolders), so
// no command can put a program there that runs by name outside the sandbox later.
export const CACHES = [
  ".cache",
  ".npm",
  ".bun",
  ".yarn",
  ".pnpm-store",
  ".deno",
  ".cargo",
  ".rustup",
  ".gradle",
  ".m2",
  ".gem",
  ".nuget",
  ".dotnet",
  ".pub-cache",
  ".cocoapods",
  ".node-gyp",
  ".electron",
  ".local/share/pnpm",
  ".local/state",
  "go/pkg/mod",
  "Library/Caches",
  "Library/pnpm",
  "Library/Developer/Xcode/DerivedData",
]

/** The folders a command in Vector's sandbox may write whatever it works in, by real path: temporary ones and `CACHES`. */
export function all(home = process.env.VECTOR_TEST_HOME ?? os.homedir()) {
  // Every program Vector starts by name asks, and most of the caches are never there: one look at the home folder tells,
  // and what is not there is its own real path. Windows and macOS take a name in either case.
  const held = WorkTree.names(home)?.map((name) => name.toLowerCase())
  const caches = CACHES.map((folder) => {
    const place = path.join(home, folder)
    return held && !held.includes(folder.split("/")[0]!.toLowerCase()) ? path.resolve(place) : WorkTree.real(place)
  })
  return [
    os.tmpdir(),
    // The sandbox on macOS keeps this one open too, though programs are given another.
    ...(process.platform === "darwin" ? ["/tmp"] : []),
  ]
    .map(WorkTree.real)
    .concat(caches)
    .filter((folder) => folder !== path.parse(folder).root)
}
