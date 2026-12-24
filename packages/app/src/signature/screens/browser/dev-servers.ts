// The project's own dev servers, read from package.json's scripts. Pure; the controller runs them in a terminal tab, so
// their output stays where the user can read it.
import { Option, Schema } from "effect"
import { ServerConnection, serverName } from "@/context/server"

export type DevServer = { name: string; script: string; port: number }

const Manifest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.optional(Schema.String),
    packageManager: Schema.optional(Schema.String),
    scripts: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  }),
)

const SCRIPT = /^(dev|start|serve)(:[\w-]+)?$/
const PORT = /(?:--port[= ]|(?:^|\s)-p[= ]?|\bPORT=)(\d{2,5})\b/
/** The port each framework's dev command listens on when the script names none. */
const FRAMEWORKS: [RegExp, number][] = [
  [/\bastro (dev|start)\b/, 4321],
  [/\bastro\s*$/, 4321],
  [/\bng serve\b/, 4200],
  [/\bgatsby develop\b/, 8000],
  [/\b(next dev|nuxt dev|nuxi dev|react-scripts start|docusaurus start|remix dev)\b/, 3000],
  [/\b(vitepress dev|vite dev|vite serve|react-router dev)\b/, 5173],
  [/\bvite(\s+--.*)?\s*$/, 5173],
  [/\b(webpack serve|webpack-dev-server|vue-cli-service serve)\b/, 8080],
]

/**
 * The computer a session runs on, when it is not this one: its servers start there, and their localhost is not the one
 * this browser opens. Windows hands on the localhost of its own Linux.
 */
export const elsewhereOf = (conn: ServerConnection.Any) =>
  conn.type === "sidecar" || ServerConnection.local(conn) ? undefined : serverName(conn)

/** Keeps what was started on another server apart from the same folder on this one: a Linux of Windows is another. */
export const startedOn = (conn: ServerConnection.Any) =>
  ServerConnection.local(conn) ? "" : `${ServerConnection.key(conn)}\n`

export function portOf(command: string) {
  const flag = Number(command.match(PORT)?.[1])
  if (flag > 0 && flag < 65_536) return flag
  return FRAMEWORKS.find(([pattern]) => pattern.test(command))?.[1]
}

/** The scripts that serve a page, one per port. A lone server goes by the project's name, several by their scripts. */
export function devServers(manifest: string): DevServer[] {
  const parsed = Option.getOrUndefined(Schema.decodeUnknownOption(Manifest)(manifest))
  const found = Object.entries(parsed?.scripts ?? {})
    .filter(([script]) => SCRIPT.test(script))
    .flatMap(([script, command]) => {
      const port = portOf(command)
      return port ? [{ name: script, script, port }] : []
    })
    .filter((server, index, all) => all.findIndex((item) => item.port === server.port) === index)
  const only = found.length === 1 ? found[0] : undefined
  const name = parsed?.name?.split("/").at(-1)
  return only && name ? [{ ...only, name }] : found
}

/** What runs the project's scripts: the manifest's own word, else the lock file that is there, else npm. */
export function packageManager(manifest: string, files: readonly string[]) {
  const parsed = Option.getOrUndefined(Schema.decodeUnknownOption(Manifest)(manifest))
  const named = parsed?.packageManager?.split("@")[0]
  if (named && ["npm", "pnpm", "yarn", "bun"].includes(named)) return named
  if (files.includes("pnpm-lock.yaml")) return "pnpm"
  if (files.includes("yarn.lock")) return "yarn"
  if (files.includes("bun.lock") || files.includes("bun.lockb")) return "bun"
  return "npm"
}
