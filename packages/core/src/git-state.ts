export * as GitState from "./git-state"

import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

/*
 * What Vector keeps in its state folder, where no command in Vector Local's sandbox may write, for the git it starts
 * outside that sandbox (git-guard.ts): which repository, or none, a folder held before a command ran there, and the
 * hooks folder that gives the owner's hooks back the environment git alone would give them.
 */

const folder: { state?: string } = {}

/** Says where the state folder is. core global.ts does, and the desktop's main process, which cannot load that. */
export function setGlobal(input: { state: string }) {
  folder.state = input.state
}

const state = () => {
  if (!folder.state) throw new Error("Vector's state folder is not set")
  return folder.state
}

const noteFile = (place: string) =>
  path.join(state(), "repositories", `${createHash("sha256").update(place).digest("hex")}.json`)

const noteText = (place: string, settings: string | undefined) =>
  `${JSON.stringify({ folder: place, settings: settings ?? null }, null, 2)}\n`

/**
 * Notes the folder with the settings that git reads at `place`, a real path, or that no repository is there. The first
 * note stands: what is there later may be a command's. Throws where it cannot be kept.
 */
export function note(place: string, settings: string | undefined) {
  const file = noteFile(place)
  if (fs.existsSync(file)) return
  const draft = `${file}.${randomUUID()}`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(draft, noteText(place, settings))
  fs.renameSync(draft, file)
}

/** The note about `place`, a real path, where it says something else than `settings`: the file that holds it. */
export function changed(place: string, settings: string | undefined) {
  if (!folder.state) return undefined
  const file = noteFile(place)
  return fs.existsSync(file) && fs.readFileSync(file, "utf8") !== noteText(place, settings) ? file : undefined
}

/** Drops the note about `place`, a real path, whose repository Vector makes or removes itself. */
export function forget(place: string) {
  if (folder.state) fs.rmSync(noteFile(place), { force: true })
}

// The hooks git runs on this computer. Those a push runs in the repository it reaches get an environment of their own.
const HOOKS = [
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
 * may work in another repository, where that name would make git write to this one. Each hook git looks for is a script
 * of Vector's, which takes both out of the environment and becomes the owner's hook, where there is one. `env` is the
 * environment git was to get. A caller's own core.hooksPath still counts, and undefined where the scripts cannot run.
 */
export function hooks(env: NodeJS.ProcessEnv) {
  if (!folder.state) return undefined
  const place = path.join(folder.state, "git-hooks")
  const setting = quoted(`core.hooksPath=${place}`)
  if (!ready(place, setting)) return undefined
  return { GIT_CONFIG_PARAMETERS: [setting, env.GIT_CONFIG_PARAMETERS].filter(Boolean).join(" ") }
}

function ready(place: string, setting: string) {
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
hook=$(git rev-parse --git-path "hooks/\${0##*/}" </dev/null) || exit 1
unset GIT_COMMON_DIR
[ -x "$hook" ] || exit 0
exec "$hook" "$@"
`
  try {
    fs.mkdirSync(place, { recursive: true })
    HOOKS.map((name) => path.join(place, name)).forEach((file) => {
      if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === script) return
      const draft = `${file}.${randomUUID()}`
      fs.writeFileSync(draft, script)
      fs.chmodSync(draft, 0o755)
      fs.renameSync(draft, file)
    })
    HOOKS.forEach((name) => fs.accessSync(path.join(place, name), fs.constants.X_OK))
    return true
  } catch {
    return false
  }
}
