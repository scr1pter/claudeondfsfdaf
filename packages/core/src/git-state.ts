export * as GitState from "./git-state"

import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { WorkTree } from "./util/work-tree"

/*
 * What Vector keeps in its state folder, where no command in Vector Local's sandbox may write, for the git it starts
 * outside that sandbox (git-guard.ts): which repository, or none, a folder held before a command ran there, the projects
 * commands could write, and the hooks folder that gives the owner's hooks back the environment git alone would give
 * them.
 */

const folder: { state?: string } = {}

/** Says where the state folder is. core global.ts does, and the desktop's main process, which cannot load that. */
export function setGlobal(input: { state: string }) {
  folder.state = input.state
}

/** The state folder, where it is set. */
export function place() {
  return folder.state
}

const state = () => {
  if (!folder.state) throw new Error("Vector's state folder is not set")
  return folder.state
}

const named = (place: string) => createHash("sha256").update(place).digest("hex")

const noteFile = (place: string) => path.join(state(), "repositories", `${named(place)}.json`)

const noteText = (place: string, settings: string | undefined) =>
  `${JSON.stringify({ folder: place, settings: settings ?? null }, null, 2)}\n`

/**
 * Notes the folder with the settings that git reads at `place`, a real path, or that no repository is there. The first
 * note stands: what is there later may be a command's. Throws where it cannot be kept.
 */
export function note(place: string, settings: string | undefined) {
  const file = noteFile(place)
  if (!fs.existsSync(file)) write(file, noteText(place, settings))
}

function write(file: string, text: string) {
  const draft = `${file}.${randomUUID()}`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(draft, text)
  fs.renameSync(draft, file)
}

// Read again only once the folder that holds the notes has changed: every program Vector starts by name asks.
const known: { folder?: string; changed?: number; written: readonly string[] } = { written: [] }

/** Notes that a command may write in `place`, a real path, which is all the file says. Throws where it cannot be kept. */
export function noteWritten(place: string) {
  const file = path.join(state(), "written", named(place))
  if (fs.existsSync(file)) return
  write(file, place)
  known.folder = undefined
}

/** The projects a command could write, by real path, also before Vector was last started (outside-repository.ts). */
export function written(): readonly string[] {
  if (!folder.state) return []
  const place = path.join(folder.state, "written")
  const changed = WorkTree.stat(place)?.mtimeMs
  if (changed === undefined) return []
  if (known.folder === place && known.changed === changed) return known.written
  known.written = fs
    .readdirSync(place)
    .filter((name) => !name.includes("."))
    .map((name) => fs.readFileSync(path.join(place, name), "utf8"))
  known.folder = place
  known.changed = changed
  return known.written
}

/** The note about `place`, a real path, where it says something else than `settings`: the file that holds it. */
export function changed(place: string, settings: string | undefined) {
  if (!folder.state) return undefined
  const file = noteFile(place)
  return fs.existsSync(file) && fs.readFileSync(file, "utf8") !== noteText(place, settings) ? file : undefined
}

/**
 * The same for a path git reads settings or hooks from that leads elsewhere by a link: no sandbox on Linux can keep a
 * link as it is, so what is noted is where `file` led, `target`.
 */
export function noteLink(file: string, target: string) {
  note(link(file), target)
}

/** The note about the path `file`, where it led elsewhere than to `target`: the file that holds it. */
export function movedLink(file: string, target: string) {
  return changed(link(file), target)
}

const link = (file: string) => `link ${file}`

/** Drops the note about `place`, a real path, whose repository Vector makes or removes itself. */
export function forget(place: string) {
  if (folder.state) fs.rmSync(noteFile(place), { force: true })
}

/** The hooks git runs on this computer. Those a push runs in the repository it reaches get an environment of their own. */
export const HOOKS = [
  "applypatch-msg",
  "commit-msg",
  "post-applypatch",
  "post-checkout",
  "post-commit",
  "post-index-change",
  "post-merge",
  "post-rewrite",
  "pre-applypatch",
  "pre-auto-gc",
  "pre-commit",
  "pre-merge-commit",
  "pre-push",
  "pre-rebase",
  "prepare-commit-msg",
  "reference-transaction",
]

const quoted = (text: string) => `'${text.replace(/['!]/g, (mark) => `'\\${mark}'`)}'`

/**
 * What git, told by name which settings to read (GIT_COMMON_DIR), gets besides, so that the owner's hooks do not: a hook
 * may work in another repository, where that name would make git write to this one. Each of `names`, the hooks the owner
 * may have, is a script of Vector's there, which takes all of it out of the environment and becomes the owner's hook.
 * git finds no other, as it runs one for each ref it changes (reference-transaction). `env` is the environment git was
 * to get, and `cwd` the folder it runs in, where it looks for a hooks folder with a relative path, also for the one hook
 * it starts in another: post-checkout, in a checkout it just made. A caller's own core.hooksPath still counts, and
 * undefined where the scripts cannot run.
 */
export function hooks(env: NodeJS.ProcessEnv, names: readonly string[], cwd: string | undefined) {
  if (!folder.state) return undefined
  const id = createHash("sha256").update(names.join(" ")).digest("hex").slice(0, 16)
  const place = path.join(folder.state, "git-hooks", id)
  const setting = quoted(`core.hooksPath=${place}`)
  if (!ready(place, setting, names)) return undefined
  return {
    GIT_CONFIG_PARAMETERS: [setting, env.GIT_CONFIG_PARAMETERS].filter(Boolean).join(" "),
    ...(cwd === undefined ? {} : { VECTOR_GIT_CWD: cwd }),
  }
}

function ready(place: string, setting: string, names: readonly string[]) {
  const script = `#!/bin/sh
# Vector starts git here with the folder whose settings it reads in GIT_COMMON_DIR. Your hook runs without it.
setting='${setting.replaceAll("'", `'\\''`)}'
case "$GIT_CONFIG_PARAMETERS" in
*"$setting"*)
  after=\${GIT_CONFIG_PARAMETERS#*"$setting"}
  GIT_CONFIG_PARAMETERS=\${GIT_CONFIG_PARAMETERS%%"$setting"*}\${after# }
  export GIT_CONFIG_PARAMETERS
  [ -n "$GIT_CONFIG_PARAMETERS" ] || unset GIT_CONFIG_PARAMETERS
  ;;
esac
from=
[ "\${0##*/}" != post-checkout ] || from=$VECTOR_GIT_CWD
unset VECTOR_GIT_CWD
hook=$(cd "\${from:-.}" && git rev-parse --git-path "hooks/\${0##*/}" </dev/null) || exit 1
unset GIT_COMMON_DIR
case "$hook" in
/*) ;;
*) [ -z "$from" ] || [ "$from" = "$(pwd -P)" ] || hook=$from/$hook ;;
esac
[ -x "$hook" ] || exit 0
exec "$hook" "$@"
`
  try {
    fs.mkdirSync(place, { recursive: true })
    names
      .map((name) => path.join(place, name))
      .forEach((file) => {
        if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === script) return
        const draft = `${file}.${randomUUID()}`
        fs.writeFileSync(draft, script)
        fs.chmodSync(draft, 0o755)
        fs.renameSync(draft, file)
      })
    names.forEach((name) => fs.accessSync(path.join(place, name), fs.constants.X_OK))
    return true
  } catch {
    return false
  }
}
